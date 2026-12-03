/* global require */
/* eslint-disable @typescript-eslint/no-require-imports -- Load Electron's main entry before app readiness. */
const { app, BrowserWindow, ipcMain, session } = require('electron')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { createRequire } = require('node:module')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { URL } = require('node:url')

const repo = join(__dirname, '..', '..')
const node = process.env.SONGLOFT_TEST_NODE ?? 'node'
const fromRepo = createRequire(join(repo, 'package.json'))
const { Client } = fromRepo('@modelcontextprotocol/client')
const { StdioClientTransport } = fromRepo('@modelcontextprotocol/client/stdio')
const profile = mkdtempSync(join(tmpdir(), 'songloft-mcp-'))
const port = 39272
const origin = 'http://127.0.0.1:' + port
const fixtureConfig = JSON.parse(
  readFileSync(join(repo, 'scripts/e2e/fixtures/config.json'), 'utf8').replaceAll(
    '127.0.0.1:58091',
    '127.0.0.1:' + port
  )
)
fixtureConfig.credentials[origin].savedAt = Date.now()
fixtureConfig.credentials[origin].username = 'fixture'
Object.assign(fixtureConfig.settings, { volume: 0, updateMode: 'off' })
writeFileSync(join(profile, 'config.json'), JSON.stringify(fixtureConfig))
process.env.SONGLOFT_USER_DATA = profile
app.commandLine.appendSwitch('mute-audio')
app.disableHardwareAcceleration()
app.setAppPath(repo)
BrowserWindow.prototype.show = function () {}
BrowserWindow.prototype.showInactive = function () {}
app.once('ready', () => {
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*'] },
    (request, done) => {
      const url = new URL(request.url)
      done({
        cancel: url.port !== String(port) || !['localhost', '127.0.0.1'].includes(url.hostname)
      })
    }
  )
})
app.once('browser-window-created', (_event, win) => {
  win.webContents.setAudioMuted(true)
  win.webContents.setBackgroundThrottling(false)
  ipcMain.removeHandler('cast:devices')
  ipcMain.handle('cast:devices', () => [])
  win.webContents.once('did-finish-load', async () => {
    const mcp = new Client({ name: 'songloft-smoke', version: '1.0.0' })
    let exitCode = 0
    try {
      await mcp.connect(
        new StdioClientTransport({
          command: node,
          args: [join(repo, 'out/mcp/songloft-mcp.cjs')],
          env: { SONGLOFT_MCP_DATA_DIR: profile }
        })
      )
      const tools = (await mcp.listTools()).tools
      assert.equal(tools.length, 11)
      assert(tools.every((tool) => tool.inputSchema.type === 'object'))
      console.log('Listed all ' + tools.length + ' MCP tools via legacy stdio transport.')
      const call = (name, args = {}) => mcp.callTool({ name, arguments: args })
      const invoke = async (name, args = {}) => {
        const reply = await call(name, args)
        assert(!reply.isError, name + ': ' + JSON.stringify(reply.content))
        return JSON.parse(reply.content[0].text)
      }
      let status
      for (let attempt = 0; attempt < 30; attempt++) {
        const reply = await call('get_status')
        if (!reply.isError) status = JSON.parse(reply.content[0].text)
        if (status?.connected) break
        await delay(150)
      }
      assert(status?.connected, 'MCP did not get the authenticated fixture status')
      const descriptor = JSON.parse(readFileSync(join(profile, 'mcp-connection.json'), 'utf8'))
      const endpoint = 'http://127.0.0.1:' + descriptor.port + '/command'
      assert.equal((await globalThis.fetch(endpoint, { method: 'POST' })).status, 403)
      const spoof = await globalThis.fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + descriptor.token, Origin: 'https://example.org' },
        body: JSON.stringify({ tool: 'get_status', input: {} })
      })
      assert.equal(spoof.status, 403)
      const songs = await invoke('search_tracks', { query: '午夜电台', scope: 'library' })
      assert(songs.library.length > 0)
      const track = songs.library[0]
      assert.match(track.track_id, /^song:[1-9]/)
      const first = await invoke('add_to_remote_queue', { track_id: track.track_id })
      assert.equal(first.added, true)
      const repeated = await invoke('add_to_remote_queue', { track_id: track.track_id })
      assert.deepEqual(repeated, { added: false, total: first.total })
      assert.equal((await invoke('get_status')).remote, null)
      const queue = await invoke('get_remote_queue')
      assert.equal(queue.tracks[0].title, track.title)
      const { playlists } = await invoke('list_playlists')
      assert(playlists.length > 0)
      await invoke('push_playlist', { playlist_id: playlists[0].id })
      assert(
        (await invoke('get_remote_queue')).playlists.some((list) => list.id === playlists[0].id)
      )
      assert.equal((await invoke('get_status')).remote, null)
      const { devices } = await invoke('list_output_devices')
      const device = devices.find((device) => device.protocol === 'miot')
      assert(device)
      const played = await invoke('play_remote_queue', { device_id: device.device_id })
      assert.equal(played.title, track.title)
      assert.equal((await invoke('get_status')).remote.device, device.name)
      await invoke('control_remote_playback', { action: 'stop' })
      assert.equal((await invoke('get_status')).remote, null)
      const local = await invoke('play_track', { track_id: track.track_id })
      assert.equal(local.track.title, track.title)
      assert(local.playing)
      await invoke('control_playback', { action: 'pause' })
      assert.equal((await invoke('get_status')).playing, false)
      assert(!win.isVisible() && win.webContents.isAudioMuted())
      console.log(
        'Authentication, search, playlist push, remote queue and mock speaker, and local play/pause verified.'
      )
    } catch (error) {
      console.error(error)
      exitCode = 1
    } finally {
      await mcp.close()
      app.exit(exitCode)
    }
  })
})

const mock = spawn(node, [join(repo, 'scripts/e2e/server.mjs')], {
  windowsHide: true,
  env: { ...process.env, MOCK_PORT: String(port), MOCK_REMOTE_PLAYBACK: '1' },
  stdio: ['ignore', 'ignore', 'inherit']
})
process.on('exit', () => mock.kill())
mock.once('error', (error) => {
  console.error(error)
  app.exit(1)
})
require(join(repo, 'out/main/index.js'))

import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { ipcMain, type BrowserWindow } from 'electron'
import { IPC } from '@shared/ipc'
import {
  MCP_CONNECTION_FILE,
  MCP_REQUEST_TIMEOUT_MS,
  parseMcpCommand,
  type McpReply
} from '@shared/mcp'

const HOST = '127.0.0.1'

async function readCommand(request: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += bytes.length
    if (size > 8192) throw new Error('Request too large')
    chunks.push(bytes)
  }
  return parseMcpCommand(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

function send(response: ServerResponse, status: number, value: object) {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  response.end(JSON.stringify(value))
}

export function installMcpBridge(dataDir: string, mainWindow: () => BrowserWindow | null) {
  const token = randomBytes(32).toString('hex')
  const authorization = Buffer.from('Bearer ' + token)
  const connectionPath = join(dataDir, MCP_CONNECTION_FILE)
  const temporaryPath = connectionPath + '.' + process.pid
  const pending = new Map<string, (reply: McpReply) => void>()
  let port = 0
  let published = false
  let disposed = false

  const receive = (event: Electron.IpcMainEvent, reply: McpReply) => {
    const contents = mainWindow()?.webContents
    if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) return
    pending.get(reply.id)?.(reply)
  }
  ipcMain.on(IPC.mcpReply, receive)

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const header = Buffer.from(request.headers.authorization ?? '')
    if (
      request.headers.host !== HOST + ':' + port ||
      request.headers.origin ||
      header.length !== authorization.length ||
      !timingSafeEqual(header, authorization)
    ) {
      send(response, 403, { ok: false, error: '连接凭证无效，请重新调用' })
      return
    }
    if (request.method !== 'POST' || request.url !== '/command') {
      send(response, 404, { ok: false, error: '找不到 Songloft 命令入口' })
      return
    }
    let command: ReturnType<typeof parseMcpCommand>
    try {
      command = await readCommand(request)
    } catch {
      send(response, 400, { ok: false, error: '命令参数无效' })
      return
    }
    const window = mainWindow()
    if (!window || window.isDestroyed() || window.webContents.isLoadingMainFrame()) {
      send(response, 503, { ok: false, error: '请打开 Songloft 主窗口，等它加载完成后再试' })
      return
    }
    if (pending.size >= 8) {
      send(response, 429, { ok: false, error: 'Songloft 正在处理其他调用' })
      return
    }
    const id = randomUUID()
    const timeout = setTimeout(() => {
      finish({ id, ok: false, error: '等待客户端超时，请先查看实际播放状态' })
    }, MCP_REQUEST_TIMEOUT_MS)
    const cleanup = () => {
      clearTimeout(timeout)
      pending.delete(id)
    }
    const finish = (reply: McpReply) => {
      cleanup()
      if (!response.destroyed) send(response, 200, reply)
    }
    pending.set(id, finish)
    response.once('close', cleanup)
    try {
      window.webContents.send(IPC.mcpRequest, { id, command })
    } catch {
      finish({ id, ok: false, error: 'Songloft 窗口已关闭' })
    }
  }

  const server = createServer({ requestTimeout: 10_000 }, (request, response) => {
    void handle(request, response).catch(() => {
      if (!response.headersSent && !response.destroyed)
        send(response, 500, { ok: false, error: 'Songloft 无法处理请求' })
    })
  })
  server.on('error', (error) => console.warn('[songloft-mcp]', error.message))
  server.listen(0, HOST, () => {
    const address = server.address()
    if (disposed || !address || typeof address === 'string') return
    port = address.port
    try {
      mkdirSync(dataDir, { recursive: true })
      writeFileSync(temporaryPath, JSON.stringify({ port, token }), { mode: 0o600 })
      renameSync(temporaryPath, connectionPath)
      published = true
    } catch (error) {
      console.warn(
        '[songloft-mcp]',
        error instanceof Error ? error.message : 'Cannot write connection'
      )
      server.close()
    }
  })

  return () => {
    disposed = true
    ipcMain.removeListener(IPC.mcpReply, receive)
    for (const [id, finish] of pending) finish({ id, ok: false, error: 'Songloft 已退出' })
    server.close()
    server.closeAllConnections()
    try {
      if (published) rmSync(connectionPath, { force: true })
      rmSync(temporaryPath, { force: true })
    } catch {
      // 下一次启动会写入新的连接和令牌。
    }
  }
}

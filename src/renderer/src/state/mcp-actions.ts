import type { McpCommand, McpReply, McpRequest } from '@shared/mcp'
import type { Song } from '@shared/types'
import type { ApiClient } from '@/api/client'
import { getPlaylist, getPlaylists, getSong, getSongs } from '@/api/endpoints'
import { prepareMusicSourceTrack, searchMusicSource, type OnlineTrackRef } from '@/api/music-source'
import type { MusicSourceChoice } from '@/lib/use-music-sources'
import { useDlna } from './dlna'
import {
  enqueueRemote,
  getManagedSpeakers,
  loadRemotePlaylist,
  remoteDlnaTarget,
  useRemotePlayback
} from './remotePlayback'
import { useAuth } from './useAuth'
import { usePlayer } from './usePlayer'

class McpActionError extends Error {}

function client(): ApiClient {
  const auth = useAuth.getState()
  if (!auth.client || auth.status !== 'authenticated')
    throw new McpActionError('请先在 Songloft 连接曲库服务器')
  return auth.client
}

function requireSameClient(original: ApiClient) {
  if (client() !== original) throw new McpActionError('服务器会话已切换，请重新搜索或选择设备')
}

function remoteAccount() {
  useRemotePlayback.getState().selectAccount()
  const remote = useRemotePlayback.getState()
  if (!remote.account) throw new McpActionError('请重新登录服务器后再操作远程队列')
  return remote
}

function summarizeSong(song: Song) {
  return {
    track_id: song.id > 0 ? 'song:' + song.id : null,
    title: song.title,
    artist: song.artist,
    album: song.album,
    source: song.plugin_entry_path || (song.id > 0 ? 'library' : 'local'),
    duration_seconds: song.duration,
    format: song.format || null,
    bitrate: song.bit_rate || null
  }
}

function playbackStatus() {
  const player = usePlayer.getState()
  const current = player.currentSong()
  const output = useDlna.getState()
  const remote = useRemotePlayback.getState()
  const session = remote.session
  const remoteTrack = session
    ? 'queue' in session
      ? session.queue[session.index]
      : [...session.tracks.values()].find(
          (item) => item.key === (session.playingKey ?? session.initialKey)
        )
    : null
  return {
    connected: useAuth.getState().status === 'authenticated',
    track: current ? summarizeSong(current) : null,
    playing: player.playing,
    buffering: player.buffering,
    playback_error: Boolean(player.error),
    position_seconds: Math.round(player.currentTime),
    volume_percent: Math.round(player.volume * 100),
    muted: player.muted,
    output: output.casting ? (output.activeDevice?.name ?? 'DLNA') : 'local',
    remote: session
      ? {
          device: session.target.name,
          protocol: session.target.protocol,
          track: remoteTrack ? { title: remoteTrack.title, artist: remoteTrack.artist } : null,
          playing: 'queue' in session ? (session.status?.playing ?? null) : null
        }
      : null
  }
}

export function createMcpActions(musicSources: () => MusicSourceChoice) {
  const onlineTracks = new Map<string, OnlineTrackRef>()
  let searchClient: ApiClient | undefined

  function onlineTrack(id: string, current: ApiClient): OnlineTrackRef | undefined {
    if (!id.startsWith('online:')) return undefined
    const track = current === searchClient ? onlineTracks.get(id) : undefined
    if (!track || !musicSources().sources.some((item) => item.entryPath === track.source.entryPath))
      throw new McpActionError('这个在线曲目已失效，请重新搜索')
    return track
  }

  async function libraryTrack(id: string, current: ApiClient) {
    const match = /^song:([1-9]\d*)$/.exec(id)
    const number = Number(match?.[1])
    if (!Number.isSafeInteger(number)) throw new McpActionError('请使用搜索返回的 track_id')
    return getSong(current, number)
  }

  async function outputDevices(refresh: boolean) {
    const current = useAuth.getState().client
    const [speakers] = await Promise.all([
      current ? getManagedSpeakers(current).catch(() => []) : Promise.resolve([]),
      useDlna.getState().loadDevices(refresh)
    ])
    if (useAuth.getState().client !== current)
      throw new McpActionError('服务器会话已切换，请重新读取设备')
    return [...speakers, ...useDlna.getState().devices.map(remoteDlnaTarget)]
  }

  async function run(command: McpCommand) {
    switch (command.tool) {
      case 'get_status':
        return playbackStatus()
      case 'search_tracks': {
        const { query, scope, source, limit } = command.input
        const current = client()
        const available = musicSources()
        const selected = source
          ? available.sources.find((item) => item.entryPath === source && item.search)
          : available.source
        if (scope !== 'library' && source && !selected)
          throw new McpActionError('指定音源没有启用搜索功能')
        const sources =
          scope === 'library'
            ? []
            : selected?.search
              ? [selected]
              : available.sources.filter((item) => item.search).slice(0, 8)
        const [library, ...online] = await Promise.allSettled([
          scope === 'online'
            ? Promise.resolve([])
            : getSongs(current, { keyword: query, limit }).then((page) => page.songs),
          ...sources.map((source) =>
            searchMusicSource(current, source, query, AbortSignal.timeout(12_000)).then((list) =>
              list.slice(0, limit).map((track) => ({ source, track }))
            )
          )
        ] as const)
        requireSameClient(current)
        if (searchClient !== current) {
          onlineTracks.clear()
          searchClient = current
        }
        if (scope === 'online' && !sources.length)
          throw new McpActionError('没有可搜索的在线音源，请先启用相应插件')
        const matches = online.flatMap((result) =>
          result.status === 'fulfilled'
            ? result.value.map((entry) => {
                const id = 'online:' + crypto.randomUUID()
                onlineTracks.set(id, entry)
                return {
                  track_id: id,
                  title: entry.track.title,
                  artist: entry.track.artist,
                  album: entry.track.album,
                  duration_seconds: entry.track.duration,
                  format: entry.track.format ?? null,
                  bitrate: entry.track.bitrate ?? null,
                  source: entry.source.entryPath,
                  source_name: entry.source.name
                }
              })
            : []
        )
        while (onlineTracks.size > 500) {
          const oldest = onlineTracks.keys().next().value
          if (oldest) onlineTracks.delete(oldest)
        }
        const tracks = library.status === 'fulfilled' ? library.value.map(summarizeSong) : []
        const failed_sources = online.flatMap((result, i) =>
          result.status === 'rejected' ? [sources[i].name] : []
        )
        if (library.status === 'rejected') failed_sources.unshift('服务器曲库')
        return { library: tracks, online: matches, failed_sources }
      }
      case 'list_playlists': {
        const current = client()
        const { query: keyword, limit, offset } = command.input
        const result = await getPlaylists(current, { keyword, limit, offset })
        requireSameClient(current)
        return {
          playlists: result.playlists.map((playlist) => ({
            id: playlist.id,
            name: playlist.name,
            song_count: playlist.song_count
          }))
        }
      }
      case 'play_track': {
        const current = client()
        const id = command.input.track_id
        const match = onlineTrack(id, current)
        const song = match
          ? await prepareMusicSourceTrack(current, match, AbortSignal.timeout(20_000))
          : await libraryTrack(id, current)
        requireSameClient(current)
        await usePlayer.getState().playSong(song)
        return playbackStatus()
      }
      case 'control_playback': {
        const { action, seconds, percent } = command.input
        const player = usePlayer.getState()
        if (action !== 'volume' && !player.currentSong())
          throw new McpActionError('当前没有选中的曲目')
        if (action === 'pause') player.pause()
        else if (action === 'resume' && !player.playing) await player.toggle()
        else if (action === 'next') await player.next()
        else if (action === 'previous') await player.previous()
        else if (action === 'seek') {
          if (seconds === undefined) throw new McpActionError('请提供跳转位置 seconds')
          player.seek(seconds)
        } else if (action === 'volume') {
          if (percent === undefined) throw new McpActionError('请提供音量 percent')
          player.setVolume(percent / 100)
          player.flushVolume()
        }
        return playbackStatus()
      }
      case 'get_remote_queue': {
        useRemotePlayback.getState().selectAccount()
        const { queue, recent, playlists, busy } = useRemotePlayback.getState()
        const { list, offset, limit } = command.input
        const entries = list === 'recent' ? recent : queue
        return {
          total: entries.length,
          busy,
          tracks: entries.slice(offset, offset + limit).map((item, i) => ({
            index: offset + i,
            title: item.title,
            artist: item.artist,
            track_id: item.online ? null : 'song:' + item.id,
            played_at: item.playedAt ?? null
          })),
          playlists
        }
      }
      case 'add_to_remote_queue': {
        const current = client()
        const id = command.input.track_id
        const track = id
          ? (onlineTrack(id, current) ?? (await libraryTrack(id, current)))
          : usePlayer.getState().currentSong()
        requireSameClient(current)
        if (!track) throw new McpActionError('当前没有选中的曲目')
        if ('id' in track && track.id <= 0)
          throw new McpActionError('本机文件需要先导入服务器曲库，才能加入远程队列')
        const before = remoteAccount().queue.length
        enqueueRemote(track)
        const total = useRemotePlayback.getState().queue.length
        return { added: total > before, total }
      }
      case 'push_playlist': {
        const current = client()
        const playlist = await getPlaylist(current, command.input.playlist_id)
        requireSameClient(current)
        const entry = { id: playlist.id, name: playlist.name, songCount: playlist.song_count }
        if (!remoteAccount().pushPlaylist(entry)) throw new McpActionError('歌单没有推送成功')
        return entry
      }
      case 'list_output_devices':
        return {
          devices: (await outputDevices(command.input.refresh)).map((target) => ({
            device_id: target.key,
            name: target.name,
            protocol: target.protocol
          }))
        }
      case 'play_remote_queue': {
        const { device_id, index, playlist_id } = command.input
        const current = client()
        const remote = remoteAccount()
        if (playlist_id !== undefined && !remote.playlists.some((item) => item.id === playlist_id))
          throw new McpActionError('请先将这个歌单推送到远程播放')
        const target = (await outputDevices(false)).find((entry) => entry.key === device_id)
        if (!target) throw new McpActionError('设备不可用，请重新列出可投送设备')
        const queue =
          playlist_id === undefined
            ? useRemotePlayback.getState().queue
            : await loadRemotePlaylist(current, playlist_id)
        requireSameClient(current)
        if (!queue[index]) throw new McpActionError('队列里没有这个位置的歌曲')
        if (!(await remote.start(target, index, queue, playlist_id)))
          throw new McpActionError('远程播放未启动，请检查目标设备和客户端提示')
        remote.choose(target.key)
        return { device: target.name, protocol: target.protocol, title: queue[index].title, index }
      }
      case 'control_remote_playback':
        if (!(await useRemotePlayback.getState().control(command.input.action)))
          throw new McpActionError('远程设备没有执行这条指令，请检查远程播放状态')
        return playbackStatus()
    }
  }

  return async ({ id, command }: McpRequest): Promise<McpReply> => {
    try {
      return { id, ok: true, data: await run(command) }
    } catch (error) {
      return {
        id,
        ok: false,
        error:
          error instanceof McpActionError ? error.message : '操作失败，请检查 Songloft 客户端和连接'
      }
    }
  }
}

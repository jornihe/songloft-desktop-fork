import { create } from 'zustand'
import type { Song } from '@shared/types'
import { isMiotReceiver, prefetchUrl, type DlnaDevice, type DlnaStatus } from '@shared/dlna'
import type { ApiClient } from '@/api/client'
import {
  addSongsToPlaylist,
  createPlaylist,
  getPlaylist,
  getPlaylistSongIds,
  getPlaylistSongs,
  getSong,
  removeSongFromPlaylist,
  reorderPlaylistSongs,
  setPlaylistVisibility
} from '@/api/endpoints'
import type { NeteaseTrack } from '@/api/netease'
import {
  LEGACY_NETEASE_SOURCE,
  onlineTrackKey,
  prepareMusicSourceTrack,
  type OnlineTrackRef,
  type TrackQuality
} from '@/api/music-source'
import { gradOf } from '@/lib/grad-of'
import { rowAddedAt, rowDuration, rowFormat, songToRow, type LibraryRow } from '@/lib/song-row'
import { buildSongUrl } from '@/lib/url'
import { useDlna } from './dlna'
import { playerCore } from './player-core'
import { recordPlaylistListen } from './playlist-listens'
import { useAuth } from './useAuth'
import { toast } from './useToasts'

const MIOT = '/jsplugin/miot'
const QUEUE_DESCRIPTION = 'SongLoft Desktop · 远程播放队列'
type QueueItem = {
  key: string
  title: string
  artist: string
  id: number
  online?: OnlineTrackRef
  row?: LibraryRow
  libraryId?: number
  playedAt?: number
}

type QueueSource = Song | (OnlineTrackRef & { stored?: Song; quality?: TrackQuality })
export type RemotePlaylist = { id: number; name: string; songCount: number }

export function remoteQueueRow(item: QueueItem, song?: Song): LibraryRow {
  const row: LibraryRow = song
    ? { ...songToRow(song), id: item.key }
    : (item.row ?? {
        id: item.key,
        t: item.title,
        r: item.artist,
        b: item.online?.track.album ?? '',
        cv: gradOf(item.title),
        cvUrl: item.online?.track.cover,
        src: item.online ? 'net' : undefined,
        sourceLabel: item.online?.source.name ?? '—',
        f: '',
        d: rowDuration(item.online?.track.duration ?? 0)
      })
  return item.playedAt ? { ...row, pt: rowAddedAt(new Date(item.playedAt).toISOString()) } : row
}
type Speaker = {
  protocol: 'miot'
  key: string
  name: string
  account_id: string
  device_id: string
}
type Target = Speaker | { protocol: 'dlna'; key: string; name: string; device: DlnaDevice }

export function remoteDlnaTarget(device: DlnaDevice): Target {
  return {
    protocol: 'dlna',
    key: 'dlna:' + device.id,
    name: isMiotReceiver(device)
      ? device.name.replace(/^Songloft 小爱音箱\s*·\s*(?=\S)/iu, '')
      : device.name,
    device
  }
}
type Session =
  | {
      target: Target & { protocol: 'dlna' }
      queue: QueueItem[]
      index: number
      songId: number
      sourcePlaylistId?: number
      status?: DlnaStatus
    }
  | {
      target: Speaker
      client: ApiClient
      playlistId: number
      sourcePlaylistId?: number
      initialKey: string
      tracks: Map<number, QueueItem>
      playingKey?: string | null
    }

export async function getManagedSpeakers(client: ApiClient): Promise<Speaker[]> {
  const result = await client.request<{
    success: boolean
    data?: { account_id: string; devices: { deviceID: string; name: string; managed: boolean }[] }[]
  }>(MIOT + '/mina/devices', { timeoutMs: 6_000 })
  if (!result.success) throw new Error('无法读取智能音箱')
  return (result.data ?? []).flatMap(({ account_id, devices }) =>
    devices
      .filter((device) => device.managed && device.deviceID)
      .map((device) => ({
        protocol: 'miot',
        key: 'miot:' + account_id + ':' + device.deviceID,
        name: device.name,
        account_id,
        device_id: device.deviceID
      }))
  )
}

function accountKey(): string {
  const { baseUrl, username } = useAuth.getState()
  return baseUrl && username ? 'songloft.remote.' + JSON.stringify([baseUrl, username]) : ''
}

function readList<T>(key: string): T[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

function readQueue(key: string): QueueItem[] {
  return readList<QueueItem & { netease?: NeteaseTrack }>(key).map(({ netease, ...item }) => {
    if (!netease || item.online) return item
    const online = {
      source: LEGACY_NETEASE_SOURCE,
      track: { ...netease, id: String(netease.id) }
    }
    const key = onlineTrackKey(online)
    return { ...item, key, online, row: item.row ? { ...item.row, id: key } : undefined }
  })
}

export async function loadRemotePlaylist(client: ApiClient, id: number): Promise<QueueItem[]> {
  const queue: QueueItem[] = []
  for (let offset = 0; ;) {
    const page = await getPlaylistSongs(client, id, {
      limit: 500,
      offset,
      sort: 'position',
      order: 'asc'
    })
    const songs = page.songs ?? []
    queue.push(...songs.map((song) => makeQueueItem(song)))
    offset += songs.length
    if (offset >= page.total) return queue
    if (!songs.length) throw new Error('歌单曲目没有加载完整，请重试')
  }
}

function resolveTrack(client: ApiClient, item: QueueItem): Promise<Song> {
  return item.online
    ? prepareMusicSourceTrack(client, item.online, AbortSignal.timeout(15_000))
    : getSong(client, item.id)
}

async function speakerControl(
  client: ApiClient,
  target: Speaker,
  action: string,
  data: Record<string, unknown> = {}
) {
  const result = await client.request<{ success: boolean; error?: string }>(
    MIOT + '/player/' + action,
    {
      method: 'POST',
      body: { account_id: target.account_id, device_id: target.device_id, ...data },
      timeoutMs: 20_000
    }
  )
  if (!result.success) throw new Error(result.error || '智能音箱未接受指令')
}

async function prepareSpeakerQueue(
  client: ApiClient,
  account: string,
  songs: Song[]
): Promise<number> {
  const key = account + '.speakerPlaylist'
  const existing = Number(localStorage.getItem(key))
  let playlist = existing > 0 ? await getPlaylist(client, existing).catch(() => null) : null
  if (playlist?.description !== QUEUE_DESCRIPTION) {
    playlist = await createPlaylist(client, {
      type: 'normal',
      name: '远程播放队列',
      description: QUEUE_DESCRIPTION
    })
    localStorage.setItem(key, String(playlist.id))
  }
  if (!playlist.labels.includes('hidden')) await setPlaylistVisibility(client, playlist.id, true)
  const ids = [...new Set(songs.map((song) => song.id))]
  const previous = await getPlaylistSongIds(client, playlist.id, { sort: 'position', order: 'asc' })
  if (ids.length === previous.length && ids.every((id, index) => id === previous[index]))
    return playlist.id
  const wanted = new Set(ids)
  const current = new Set(previous)
  const additions = ids.filter((id) => !current.has(id))
  if (additions.length) await addSongsToPlaylist(client, playlist.id, additions)
  for (const id of previous)
    if (!wanted.has(id)) await removeSongFromPlaylist(client, playlist.id, id)
  await reorderPlaylistSongs(client, playlist.id, ids)
  return playlist.id
}

function castMedia(song: Song, device: DlnaDevice) {
  const { baseUrl, accessToken } = useAuth.getState()
  const mp3 = isMiotReceiver(device)
  const url = baseUrl
    ? buildSongUrl(
        song,
        { baseUrl, accessToken },
        mp3 ? { forceMp3: true, quality: '320', radioTranscode: song.type === 'radio' } : undefined
      )
    : ''
  if (!/^https?:\/\//i.test(url)) throw new Error('这首歌没有可投送的地址')
  return { url, format: mp3 ? 'mp3' : song.format }
}

interface RemoteState {
  account: string
  queue: QueueItem[]
  recent: QueueItem[]
  playlists: RemotePlaylist[]
  selectedList: number | 'recent' | null
  targetKey: string
  session: Session | null
  busy: boolean
  selectAccount: () => void
  selectList: (list: RemoteState['selectedList']) => void
  pushPlaylist: (playlist: RemotePlaylist) => boolean
  removePlaylist: (id: number) => void
  saveQueue: (queue: QueueItem[]) => void
  choose: (key: string) => void
  start: (
    target: Target,
    index: number,
    queue?: QueueItem[],
    playlistId?: number
  ) => Promise<boolean>
  control: (action: 'toggle' | 'stop' | 'next' | 'previous') => Promise<boolean>
}

async function stopSession(session: Session) {
  if (session.target.protocol === 'dlna') {
    const status = await window.songloft.cast.status()
    if (status.active && status.owner === 'remote-queue') await window.songloft.cast.stop()
  } else if ('client' in session) await speakerControl(session.client, session.target, 'stop')
}

export const useRemotePlayback = create<RemoteState>((set, get) => ({
  account: '',
  queue: [],
  recent: [],
  playlists: [],
  selectedList: null,
  targetKey: '',
  session: null,
  busy: false,
  selectAccount: () => {
    const account = accountKey()
    if (get().account !== account) {
      const previous = get().session
      if (previous) void stopSession(previous).catch(() => {})
      const targetKey = account ? (localStorage.getItem(account + '.target') ?? '') : ''
      set({
        account,
        queue: account ? readQueue(account) : [],
        recent: account ? readQueue(account + '.recent') : [],
        playlists: account ? readList(account + '.playlists') : [],
        selectedList: null,
        targetKey,
        session: null
      })
    }
  },
  selectList: (selectedList) => set({ selectedList }),
  pushPlaylist: (playlist) => {
    get().selectAccount()
    const { account, playlists } = get()
    if (!account) return false
    const next = [playlist, ...playlists.filter((item) => item.id !== playlist.id)]
    localStorage.setItem(account + '.playlists', JSON.stringify(next))
    set({ playlists: next, selectedList: playlist.id })
    return true
  },
  removePlaylist: (id) => {
    const { account, playlists, selectedList } = get()
    if (!account) return
    const next = playlists.filter((item) => item.id !== id)
    localStorage.setItem(account + '.playlists', JSON.stringify(next))
    set({
      playlists: next,
      selectedList: selectedList === id ? null : selectedList
    })
  },
  saveQueue: (queue) => {
    if (!get().account) return
    localStorage.setItem(get().account, JSON.stringify(queue))
    set({ queue })
  },
  choose: (targetKey) => {
    if (get().account) localStorage.setItem(get().account + '.target', targetKey)
    set({ targetKey })
  },
  start: async (target, index, queue = get().queue, sourcePlaylistId) => {
    const { client } = useAuth.getState()
    const { account, busy, session } = get()
    if (busy || !client || !account || !queue[index]) return false
    set({ busy: true })
    let startingDlna = false
    try {
      if (target.protocol === 'miot') {
        let playlistId = sourcePlaylistId
        let songIds = queue.map((item) => item.id)
        if (playlistId === undefined) {
          const songs: Song[] = []
          for (let offset = 0; offset < queue.length; offset += 4) {
            songs.push(
              ...(await Promise.all(
                queue.slice(offset, offset + 4).map((item) => resolveTrack(client, item))
              ))
            )
          }
          if (accountKey() !== account) return false
          playlistId = await prepareSpeakerQueue(client, account, songs)
          songIds = songs.map((song) => song.id)
        }
        if (accountKey() !== account) return false
        const dlna = useDlna.getState()
        if (dlna.casting) await dlna.disconnect()
        if (session && session.target.key !== target.key) await stopSession(session)
        set({ session: null })
        await speakerControl(client, target, 'play', {
          playlist_id: playlistId,
          song_id: songIds[index],
          start_position: 'first',
          play_mode: 'order'
        })
        if (accountKey() === account) {
          const tracks = new Map(songIds.map((id, offset) => [id, queue[offset]]))
          set({
            session: {
              target,
              client,
              playlistId,
              sourcePlaylistId,
              initialKey: queue[index].key,
              tracks
            }
          })
        }
      } else {
        const requested = await resolveTrack(client, queue[index])
        if (accountKey() !== account) return false
        const dlna = useDlna.getState()
        if (dlna.casting) await dlna.disconnect()
        if (session?.target.protocol === 'miot') await stopSession(session)
        if (accountKey() !== account) return false
        const media = castMedia(requested, target.device)
        const nextSession = { target, queue, index, songId: requested.id, sourcePlaylistId }
        startingDlna = true
        set({ session: nextSession })
        const status = await window.songloft.cast.start({
          ...media,
          owner: 'remote-queue',
          deviceId: target.device.id,
          songId: requested.id,
          title: requested.title,
          autoplay: true,
          live: requested.type === 'radio'
        })
        if (accountKey() !== account) {
          if (status.owner === 'remote-queue') await window.songloft.cast.stop()
          return false
        }
        if (status.owner !== 'remote-queue') throw new Error('设备已切换，请重新投送')
        set({ session: { ...nextSession, status } })
        const upcoming = queue[index + 1]
        if (upcoming)
          void resolveTrack(client, upcoming)
            .then((song) => {
              if (accountKey() !== account || song.type === 'radio') return
              const { url } = castMedia(song, target.device)
              if (new URL(url).origin !== new URL(useAuth.getState().baseUrl ?? '').origin) return
              void fetch(prefetchUrl(url))
                .then((response) => response.body?.cancel())
                .catch(() => {})
            })
            .catch(() => {})
      }
      return accountKey() === account
    } catch (error) {
      if (accountKey() === account) {
        if (startingDlna) set({ session: null })
        toast(error instanceof Error ? error.message : '远程播放失败', 'error')
      }
      return false
    } finally {
      set({ busy: false })
    }
  },
  control: async (action) => {
    const { session, busy } = get()
    if (!session || busy) return false
    if ('queue' in session && (action === 'next' || action === 'previous')) {
      return get().start(
        session.target,
        session.index + (action === 'next' ? 1 : -1),
        session.queue,
        session.sourcePlaylistId
      )
    }
    set({ busy: true })
    try {
      if (action === 'stop') {
        await stopSession(session)
        set({ session: null })
      } else if ('client' in session) {
        await speakerControl(session.client, session.target, action)
      } else if (action === 'toggle' && session.status?.active) {
        const status = await window.songloft.cast.control(session.status.playing ? 'pause' : 'play')
        if (get().session === session) set({ session: { ...session, status } })
      } else return false
      return true
    } catch (error) {
      toast(error instanceof Error ? error.message : '设备没有响应', 'error')
      return false
    } finally {
      set({ busy: false })
    }
  }
}))

function recordRemoteTrack(item: QueueItem, sourcePlaylistId?: number): void {
  const { account, recent } = useRemotePlayback.getState()
  if (!account || account !== accountKey()) return
  if (sourcePlaylistId !== undefined) {
    recordPlaylistListen(sourcePlaylistId, item.libraryId ?? item.id)
  }
  const next = [
    { ...item, playedAt: Date.now() },
    ...recent.filter((entry) => entry.key !== item.key)
  ]
  useRemotePlayback.setState({ recent: next })
  try {
    localStorage.setItem(account + '.recent', JSON.stringify(next))
  } catch {
    toast('远程播放历史保存失败，本次打开仍可查看', 'error')
  }
}

export function subscribeRemotePlayback(): () => void {
  let lastDlnaTrack: string | null = null
  let lastSpeakerTrack: string | null = null
  let pending: Map<number, QueueItem> | null = null
  let closed = false
  const refreshSpeaker = async () => {
    const { session } = useRemotePlayback.getState()
    if (!session || !('tracks' in session) || pending === session.tracks) return
    pending = session.tracks
    try {
      const result = await session.client.request<{
        success: boolean
        data?: { playlist_id: number; current_song?: { id: number }; state?: string }
      }>(MIOT + '/player/status', {
        query: { account_id: session.target.account_id, device_id: session.target.device_id },
        timeoutMs: 4_000
      })
      const latest = useRemotePlayback.getState().session
      if (closed || !latest || !('tracks' in latest) || latest.tracks !== session.tracks) return
      if (!result.success || !result.data) return
      const data = result.data
      const item =
        data.playlist_id === session.playlistId && data.state !== 'stopped'
          ? session.tracks.get(data.current_song?.id ?? 0)
          : undefined
      const key = item?.key ?? null
      if (key !== latest.playingKey) {
        useRemotePlayback.setState({ session: { ...latest, playingKey: key } })
      }
      if (item && data.state === 'playing' && key !== lastSpeakerTrack) {
        lastSpeakerTrack = key
        recordRemoteTrack(item, session.sourcePlaylistId)
      }
    } catch {
      // 短时离线时，保留已确认的历史并等待下一次状态。
    } finally {
      if (pending === session.tracks) pending = null
    }
  }
  const offSpeaker = useRemotePlayback.subscribe(({ session }, before) => {
    const active = session && 'tracks' in session ? session.tracks : null
    const previous = before.session && 'tracks' in before.session ? before.session.tracks : null
    if (active === previous) return
    lastSpeakerTrack = null
    if (active) void refreshSpeaker()
  })
  const timer = window.setInterval(() => void refreshSpeaker(), 2_000)
  const offCast = window.songloft.cast.onState((status) => {
    const { session, busy, start } = useRemotePlayback.getState()
    if (!status.active) lastDlnaTrack = null
    if (status.active && status.playing && !status.preparing) {
      const item =
        status.owner === 'remote-queue' &&
        session &&
        'queue' in session &&
        session.target.device.id === status.deviceId &&
        session.songId === status.songId
          ? session.queue[session.index]
          : undefined
      const current = status.owner !== 'remote-queue' ? playerCore.getState().currentSong() : null
      const track =
        item ?? (current && current.id === status.songId ? makeQueueItem(current) : null)
      const key = track ? JSON.stringify([status.deviceId, status.owner, track.key]) : null
      if (track && key !== lastDlnaTrack) {
        lastDlnaTrack = key
        recordRemoteTrack(track, item && session ? session.sourcePlaylistId : undefined)
      }
    }
    if (!session || !('queue' in session)) return
    if ((status.active && status.owner !== 'remote-queue') || (!status.active && !busy)) {
      useRemotePlayback.setState({ session: null })
      return
    }
    if (status.owner !== 'remote-queue' || status.deviceId !== session.target.device.id) return
    useRemotePlayback.setState({ session: { ...session, status } })
    if (status.completed && session.index + 1 < session.queue.length)
      void start(session.target, session.index + 1, session.queue, session.sourcePlaylistId)
  })
  return () => {
    closed = true
    window.clearInterval(timer)
    offCast()
    offSpeaker()
  }
}

function makeQueueItem(source: QueueSource): QueueItem {
  const online = 'track' in source ? { source: source.source, track: source.track } : undefined
  const song = 'track' in source ? undefined : source
  const track = 'track' in source ? source.track : source
  const key = online ? onlineTrackKey(online) : 'song:' + track.id
  const item: QueueItem = {
    key,
    id: song?.id ?? 0,
    title: track.title,
    artist: track.artist ?? '',
    online,
    libraryId: 'track' in source ? source.stored?.id : undefined
  }
  const row = remoteQueueRow(item, song)
  const { t, r, b, cv, cvUrl, src, sourceLabel, d, f } = row
  item.row = {
    id: key,
    t,
    r,
    b,
    cv,
    cvUrl,
    src,
    sourceLabel: sourceLabel ?? (src === 'loc' ? '服务器' : undefined),
    d,
    f:
      'track' in source
        ? rowFormat({
            format: source.quality?.format ?? source.track.format ?? '',
            bit_rate: source.quality?.bitrate ?? source.track.bitrate ?? 0,
            is_live: false
          })
        : f
  }
  return item
}

export function enqueueRemote(source: QueueSource): void {
  useRemotePlayback.getState().selectAccount()
  const { account, queue, saveQueue } = useRemotePlayback.getState()
  if (!account) {
    toast('连接服务器后可以加入远程队列', 'info')
    return
  }
  if (!('track' in source) && source.id <= 0) {
    toast('请先将本机文件导入服务器曲库，再加入远程队列', 'info')
    return
  }
  const item = makeQueueItem(source)
  if (queue.some((queued) => queued.key === item.key)) {
    toast('已在远程队列中', 'info')
    return
  }
  saveQueue([...queue, item])
  toast('已加入远程队列', 'success')
}

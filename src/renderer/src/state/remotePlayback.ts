import { create } from 'zustand'
import type { Song } from '@shared/types'
import { isMiotReceiver, prefetchUrl, type DlnaDevice, type DlnaStatus } from '@shared/dlna'
import type { ApiClient } from '@/api/client'
import {
  addSongsToPlaylist,
  createPlaylist,
  getPlaylist,
  getPlaylistSongIds,
  getSong,
  removeSongFromPlaylist,
  reorderPlaylistSongs,
  setPlaylistVisibility
} from '@/api/endpoints'
import { prepareNeteaseTrack, type NeteaseTrack } from '@/api/netease'
import { gradOf } from '@/lib/grad-of'
import { rowDuration, rowFormat, songToRow, type LibraryRow } from '@/lib/song-row'
import { buildSongUrl } from '@/lib/url'
import { useDlna } from './dlna'
import { useAuth } from './useAuth'
import { toast } from './useToasts'

const MIOT = '/jsplugin/miot'
const QUEUE_DESCRIPTION = 'SongLoft Desktop · 远程播放队列'
type QueueItem = {
  key: string
  title: string
  artist: string
  id: number
  netease?: NeteaseTrack
  row?: LibraryRow
  libraryId?: number
}

type QueueTrackInfo = { format?: string; bitrate?: number; libraryId?: number }

export function remoteQueueRow(item: QueueItem, song?: Song): LibraryRow {
  if (song) return { ...songToRow(song), id: item.key }
  if (item.row) return item.row
  return {
    id: item.key,
    t: item.title,
    r: item.artist,
    b: item.netease?.album ?? '',
    cv: gradOf(item.title),
    cvUrl: item.netease?.cover,
    src: item.netease ? 'net' : undefined,
    sourceLabel: item.netease ? '网易云' : '—',
    f: '',
    d: rowDuration(item.netease?.duration ?? 0)
  }
}
type Speaker = {
  protocol: 'miot'
  key: string
  name: string
  account_id: string
  device_id: string
}
type Target = Speaker | { protocol: 'dlna'; key: string; name: string; device: DlnaDevice }
type Session =
  | {
      target: Target & { protocol: 'dlna' }
      queue: QueueItem[]
      index: number
      status?: DlnaStatus
    }
  | {
      target: Speaker
      client: ApiClient
      playlistId: number
      initialKey: string
      songKeys: Map<number, string>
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

function readQueue(account: string): QueueItem[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(account) ?? '[]')
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

function resolveTrack(client: ApiClient, item: QueueItem): Promise<Song> {
  return item.netease
    ? prepareNeteaseTrack(client, item.netease, AbortSignal.timeout(15_000))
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
  targetKey: string
  session: Session | null
  busy: boolean
  selectAccount: () => void
  saveQueue: (queue: QueueItem[]) => void
  choose: (key: string) => void
  start: (target: Target, index: number, queue?: QueueItem[]) => Promise<void>
  control: (action: 'toggle' | 'stop' | 'next' | 'previous') => Promise<void>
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
  targetKey: '',
  session: null,
  busy: false,
  selectAccount: () => {
    const account = accountKey()
    if (get().account !== account) {
      const previous = get().session
      if (previous) void stopSession(previous).catch(() => {})
      const targetKey = account ? (localStorage.getItem(account + '.target') ?? '') : ''
      set({ account, queue: readQueue(account), targetKey, session: null })
    }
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
  start: async (target, index, queue = get().queue) => {
    const { client } = useAuth.getState()
    const { account, busy, session } = get()
    if (busy || !client || !account || !queue[index]) return
    set({ busy: true })
    let startingDlna = false
    try {
      const requested = await resolveTrack(client, queue[index])
      if (accountKey() !== account) return
      if (target.protocol === 'miot') {
        const songs: Song[] = []
        for (let offset = 0; offset < queue.length; offset += 4) {
          songs.push(
            ...(await Promise.all(
              queue
                .slice(offset, offset + 4)
                .map((item) => (item === queue[index] ? requested : resolveTrack(client, item)))
            ))
          )
        }
        if (accountKey() !== account) return
        const playlistId = await prepareSpeakerQueue(client, account, songs)
        if (accountKey() !== account) return
        const dlna = useDlna.getState()
        if (dlna.casting) await dlna.disconnect()
        if (session && session.target.key !== target.key) await stopSession(session)
        set({ session: null })
        await speakerControl(client, target, 'play', {
          playlist_id: playlistId,
          song_id: requested.id,
          start_position: 'first',
          play_mode: 'order'
        })
        if (accountKey() === account) {
          const songKeys = new Map(songs.map((song, offset) => [song.id, queue[offset].key]))
          set({ session: { target, client, playlistId, initialKey: queue[index].key, songKeys } })
        }
      } else {
        const dlna = useDlna.getState()
        if (dlna.casting) await dlna.disconnect()
        if (session?.target.protocol === 'miot') await stopSession(session)
        if (accountKey() !== account) return
        const media = castMedia(requested, target.device)
        const nextSession = { target, queue, index }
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
          return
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
    } catch (error) {
      if (accountKey() === account) {
        if (startingDlna) set({ session: null })
        toast(error instanceof Error ? error.message : '远程播放失败', 'error')
      }
    } finally {
      set({ busy: false })
    }
  },
  control: async (action) => {
    const { session, busy } = get()
    if (!session || busy) return
    if ('queue' in session && (action === 'next' || action === 'previous')) {
      await get().start(session.target, session.index + (action === 'next' ? 1 : -1), session.queue)
      return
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
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : '设备没有响应', 'error')
    } finally {
      set({ busy: false })
    }
  }
}))

export function subscribeRemoteCast(): () => void {
  return window.songloft.cast.onState((status) => {
    const { session, busy, start } = useRemotePlayback.getState()
    if (!session || !('queue' in session)) return
    if ((status.active && status.owner !== 'remote-queue') || (!status.active && !busy)) {
      useRemotePlayback.setState({ session: null })
      return
    }
    if (status.owner !== 'remote-queue' || status.deviceId !== session.target.device.id) return
    useRemotePlayback.setState({ session: { ...session, status } })
    if (status.completed && session.index + 1 < session.queue.length)
      void start(session.target, session.index + 1, session.queue)
  })
}

export function enqueueRemote(song: Song | NeteaseTrack, neteaseInfo?: QueueTrackInfo): void {
  const { selectAccount } = useRemotePlayback.getState()
  selectAccount()
  const { account, queue, saveQueue } = useRemotePlayback.getState()
  if (!account) {
    toast('连接服务器后可以加入远程队列', 'info')
    return
  }
  if (song.id <= 0) {
    toast('请先将本机文件导入服务器曲库，再加入远程队列', 'info')
    return
  }
  const netease = 'cover' in song ? song : undefined
  const key = (netease ? 'netease:' : 'song:') + song.id
  if (queue.some((item) => item.key === key)) {
    toast('已在远程队列中', 'info')
    return
  }
  const item: QueueItem = {
    key,
    id: song.id,
    title: song.title,
    artist: song.artist ?? '',
    ...(netease ? { netease, libraryId: neteaseInfo?.libraryId } : {})
  }
  const row = remoteQueueRow(item, 'type' in song ? song : undefined)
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
    f: neteaseInfo
      ? rowFormat({
          format: neteaseInfo.format ?? '',
          bit_rate: neteaseInfo.bitrate ?? 0,
          is_live: false
        })
      : f
  }
  saveQueue([...queue, item])
  toast('已加入远程队列', 'success')
}

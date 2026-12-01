import { ApiError, type ApiClient } from './client'
import { getSong } from './endpoints'
import type { Song } from '@shared/types'

export const NETEASE_PLUGIN = 'daily-recommendation'
const ROUTE = '/jsplugin/' + NETEASE_PLUGIN + '/netease'
const LOGIN_REQUIRED = 'login_required'

export type NeteasePlaybackTarget = 'player' | 'speaker'

export interface NeteaseTrack {
  id: number
  title: string
  artist: string
  album: string
  cover: string
  duration: number
}

export function neteaseSongId(song: Song): number | undefined {
  if (song.plugin_entry_path !== NETEASE_PLUGIN || !song.source_data) return undefined
  try {
    const source = JSON.parse(song.source_data) as { id?: unknown } | null
    const id = source?.id
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) return id
  } catch {
    // 旧曲库记录可能缺少完整音源数据。
  }
  return undefined
}

export async function getNeteaseQuality(client: ApiClient, ids: number[], signal: AbortSignal) {
  const { tracks } = await client.request<{
    tracks: { id: number; format: string; bitrate?: number }[]
  }>(ROUTE + '/quality', {
    method: 'POST',
    body: { ids },
    signal: AbortSignal.any([signal, AbortSignal.timeout(7_000)]),
    serviceLoginError: LOGIN_REQUIRED
  })
  return new Map(tracks.map((track) => [track.id, track]))
}

export async function searchNetease(client: ApiClient, keyword: string, signal: AbortSignal) {
  const { songs } = await client.request<{ songs: NeteaseTrack[] }>(ROUTE + '/search', {
    method: 'POST',
    body: { keyword },
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    serviceLoginError: LOGIN_REQUIRED
  })
  return songs
}

export async function prepareNeteaseTrack(
  client: ApiClient,
  track: NeteaseTrack,
  signal: AbortSignal
) {
  const { songId } = await requestNeteasePlayback<{ songId: number }>(
    client,
    track,
    'player',
    signal
  )
  signal.throwIfAborted()
  if (!Number.isSafeInteger(songId) || songId <= 0) throw new Error('网易云歌曲暂时无法播放')
  return getSong(client, songId)
}

export async function playNeteaseOnSpeaker(
  client: ApiClient,
  track: NeteaseTrack,
  signal: AbortSignal
) {
  const result = await requestNeteasePlayback<{
    accepted: boolean
    speaker?: string
    currentSong?: { title: string }
  }>(client, track, 'speaker', signal)
  if (!result.accepted) throw new Error('音箱播放失败')
  return result
}

function requestNeteasePlayback<T>(
  client: ApiClient,
  track: NeteaseTrack,
  target: NeteasePlaybackTarget,
  signal: AbortSignal
) {
  return client.request<T>(ROUTE + '/play', {
    method: 'POST',
    body: { id: track.id, target, track },
    signal: AbortSignal.any([signal, AbortSignal.timeout(target === 'speaker' ? 25_000 : 15_000)]),
    serviceLoginError: LOGIN_REQUIRED
  })
}

export function neteaseErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiError) {
    if (error.message === LOGIN_REQUIRED) return '请在「扩展 → 网易云音乐」中扫码登录'
    if (error.message === 'full_stream_unavailable') return '当前账号无法完整播放这首歌'
    if (error.message === 'speaker_missing') return '请先在智能音箱插件中接管音箱'
    if (error.message === 'speaker_ambiguous')
      return '有多台已接管的音箱，请在智能音箱插件中选定设备'
    if (error.message === 'speaker_track_mismatch') return '音箱未切到这首歌，请重试'
  }
  return fallback
}

import type { JSPlugin } from '@shared/plugin'
import { isNeteaseDailyPlaylist } from '@shared/playlist'
import type { Playlist, Song } from '@shared/types'
import { ApiError, type ApiClient } from './client'
import { getSong } from './endpoints'
import {
  getNeteaseQuality,
  listNeteaseRadio,
  NETEASE_PLUGIN,
  prepareNeteaseTrack,
  searchNetease
} from './netease'

export type MusicSource = {
  entryPath: string
  name: string
  protocol: 'music-source' | 'netease-legacy'
  search: boolean
  daily: boolean
  roam?: boolean
  artistPortraits?: boolean
}

export type OnlineTrack = {
  id: string
  title: string
  artist: string
  album: string
  cover: string
  duration: number
  format?: string
  bitrate?: number
}

export type OnlineTrackRef = { source: MusicSource; track: OnlineTrack }
export type TrackQuality = { format: string; bitrate?: number }

export const LEGACY_NETEASE_SOURCE: MusicSource = {
  entryPath: NETEASE_PLUGIN,
  name: '网易云音乐',
  protocol: 'netease-legacy',
  search: true,
  daily: true,
  roam: true,
  artistPortraits: true
}

function route(source: Pick<MusicSource, 'entryPath'>): string {
  return '/jsplugin/' + encodeURIComponent(source.entryPath) + '/music-source'
}

export function canAdvertiseMusicSource(plugin: JSPlugin): boolean {
  return (
    plugin.status === 'active' &&
    !!plugin.entryPath &&
    (plugin.entryPath === NETEASE_PLUGIN ||
      plugin.permissions.some((permission) =>
        ['songs.write', 'playlists.read', 'playlists.write'].includes(permission)
      ))
  )
}

export async function discoverMusicSource(
  client: ApiClient,
  plugin: JSPlugin,
  signal: AbortSignal
): Promise<MusicSource | null> {
  const identity = { entryPath: plugin.entryPath, name: plugin.name || plugin.entryPath }
  try {
    const capabilities = await client.request<{
      version?: number
      search?: boolean
      daily?: boolean
      roam?: boolean
      artistPortraits?: boolean
    }>(route(identity), { signal, timeoutMs: 2500, serviceLoginError: 'login_required' })
    if (
      capabilities?.version === 1 &&
      (capabilities.search === true || capabilities.daily === true || capabilities.roam === true)
    )
      return {
        ...identity,
        protocol: 'music-source',
        search: capabilities.search === true,
        daily: capabilities.daily === true,
        ...(capabilities.roam === true ? { roam: true } : {}),
        ...(capabilities.artistPortraits === true ? { artistPortraits: true } : {})
      }
  } catch {
    signal.throwIfAborted()
  }
  return plugin.entryPath === NETEASE_PLUGIN ? { ...LEGACY_NETEASE_SOURCE, ...identity } : null
}

export async function getArtistPortraits(client: ApiClient, source: MusicSource, names: string[]) {
  const response = await client.request<{ portraits?: { name: string; url: string }[] }>(
    route(source) + '/artist-portraits',
    { method: 'POST', body: { names }, timeoutMs: 6500, serviceLoginError: 'login_required' }
  )
  return new Map(
    (Array.isArray(response?.portraits) ? response.portraits : [])
      .filter(
        ({ name, url }) =>
          names.includes(name) && typeof url === 'string' && /^https:\/\//i.test(url)
      )
      .map(({ name, url }) => [name, url] as const)
  )
}

export function onlineTrackKey({ source, track }: OnlineTrackRef): string {
  return 'source:' + encodeURIComponent(source.entryPath) + ':' + encodeURIComponent(track.id)
}

export function sourceTrackId(source: MusicSource, song: Song): string | undefined {
  if (song.plugin_entry_path !== source.entryPath || !song.source_data) return undefined
  try {
    const id: unknown = (JSON.parse(song.source_data) as { id?: unknown } | null)?.id
    if (typeof id === 'string' && id.trim()) return id
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) return String(id)
  } catch {
    // Older records can lack source metadata.
  }
  return undefined
}

export async function searchMusicSource(
  client: ApiClient,
  source: MusicSource,
  keyword: string,
  signal: AbortSignal
): Promise<OnlineTrack[]> {
  if (source.protocol === 'netease-legacy')
    return (await searchNetease(client, keyword, signal)).map((track) => ({
      ...track,
      id: String(track.id)
    }))
  const result = await client.request<{ songs?: unknown[] }>(route(source) + '/search', {
    method: 'POST',
    body: { keyword },
    signal,
    timeoutMs: 10_000,
    serviceLoginError: 'login_required'
  })
  const tracks = new Map<string, OnlineTrack>()
  for (const item of Array.isArray(result?.songs) ? result.songs : []) {
    const track = item as Partial<OnlineTrack> | null
    if (typeof track?.id !== 'string' || !track.id.trim() || typeof track.title !== 'string')
      continue
    tracks.set(track.id, {
      id: track.id,
      title: track.title,
      artist: typeof track.artist === 'string' ? track.artist : '',
      album: typeof track.album === 'string' ? track.album : '',
      cover: typeof track.cover === 'string' ? track.cover : '',
      duration: typeof track.duration === 'number' && track.duration > 0 ? track.duration : 0,
      format: typeof track.format === 'string' ? track.format : undefined,
      bitrate: typeof track.bitrate === 'number' && track.bitrate > 0 ? track.bitrate : undefined
    })
  }
  return [...tracks.values()]
}

export async function loadSourceQuality(
  client: ApiClient,
  source: MusicSource,
  ids: string[],
  signal: AbortSignal
): Promise<Map<string, TrackQuality>> {
  if (source.protocol !== 'netease-legacy' || !ids.length) return new Map()
  const tracks = await getNeteaseQuality(client, ids.map(Number), signal)
  return new Map([...tracks].map(([id, quality]) => [String(id), quality]))
}

export async function prepareMusicSourceTrack(
  client: ApiClient,
  { source, track }: OnlineTrackRef,
  signal: AbortSignal
): Promise<Song> {
  if (source.protocol === 'netease-legacy' && source.entryPath === NETEASE_PLUGIN)
    return prepareNeteaseTrack(client, { ...track, id: Number(track.id) }, signal)
  const { songId } = await client.request<{ songId: number }>(route(source) + '/prepare', {
    method: 'POST',
    body: { id: track.id },
    signal,
    timeoutMs: 15_000,
    serviceLoginError: 'login_required'
  })
  signal.throwIfAborted()
  if (!Number.isSafeInteger(songId) || songId <= 0) throw new Error('音源没有返回可播放歌曲')
  const song = await getSong(client, songId)
  signal.throwIfAborted()
  if (song.type !== 'remote' || song.plugin_entry_path !== source.entryPath)
    throw new Error('音源返回了不匹配的歌曲')
  return song
}

export async function getSourceDailyPlaylist(
  client: ApiClient,
  source: MusicSource,
  signal: AbortSignal
): Promise<number | undefined> {
  const options = { signal, timeoutMs: 5000, serviceLoginError: 'login_required' }
  const id =
    source.protocol === 'netease-legacy'
      ? (
          await client.request<{ netease?: { playlistId?: number } }>(
            '/jsplugin/' + NETEASE_PLUGIN + '/status',
            options
          )
        )?.netease?.playlistId
      : (await client.request<{ playlistId?: number }>(route(source) + '/daily', options))
          ?.playlistId
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : undefined
}

export async function getSourceRoamSongs(
  client: ApiClient,
  source: MusicSource,
  previous: Song[],
  signal: AbortSignal
): Promise<Song[]> {
  const excludeSongIds = previous.slice(-50).map((song) => song.id)
  const used = new Set(excludeSongIds)
  let response: { songIds?: number[] }
  try {
    response = await client.request(route(source) + '/roam', {
      method: 'POST',
      body: { excludeSongIds },
      signal,
      timeoutMs: 18_000,
      serviceLoginError: 'login_required'
    })
  } catch (error) {
    if (
      source.protocol !== 'netease-legacy' ||
      !(error instanceof ApiError) ||
      error.status !== 404
    )
      throw error
    const sourceIds = new Set(previous.map((song) => sourceTrackId(source, song)))
    const tracks = await listNeteaseRadio(client, signal)
    const prepared = await Promise.allSettled(
      tracks
        .filter((track) => !sourceIds.has(String(track.id)))
        .slice(0, 6)
        .map((track) => prepareNeteaseTrack(client, track, signal))
    )
    signal.throwIfAborted()
    const songs = prepared.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : []
    )
    const failure = prepared.find((result) => result.status === 'rejected')
    if (!songs.length && failure) throw failure.reason
    return songs
  }
  const ids = Array.isArray(response?.songIds) ? response.songIds : []
  const distinct = [...new Set(ids)]
    .filter((id) => Number.isSafeInteger(id) && id > 0 && !used.has(id))
    .slice(0, 10)
  const songs = await Promise.all(distinct.map((id) => getSong(client, id)))
  signal.throwIfAborted()
  return songs.filter(
    (song) => song.type === 'remote' && song.plugin_entry_path === source.entryPath
  )
}

export function isLegacyDailyPlaylist(
  source: MusicSource | undefined,
  playlist: Pick<Playlist, 'description'>
): boolean {
  return source?.protocol === 'netease-legacy' && isNeteaseDailyPlaylist(playlist)
}

export function musicSourceError(error: unknown, source: MusicSource, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.message === 'login_required') return `请在「扩展 → ${source.name}」中登录`
    if (error.message === 'full_stream_unavailable') return '当前账号无法完整播放这首歌'
  }
  return fallback
}

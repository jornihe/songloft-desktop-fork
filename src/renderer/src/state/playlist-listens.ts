import { create } from 'zustand'
import { useAuth } from './useAuth'

export const PLAYLIST_HISTORY_WINDOW = 30 * 24 * 60 * 60 * 1_000

export interface PlaylistListen {
  playlistId: number
  songId: number
  time: number
}

export function playlistListenKey(baseUrl: string | null, username: string | null): string {
  return baseUrl && username
    ? 'songloft.playlist-listens.' + JSON.stringify([baseUrl, username])
    : ''
}

export const usePlaylistListens = create<{ key: string; entries: PlaylistListen[] }>(() => ({
  key: '',
  entries: []
}))

export function loadPlaylistListens(key: string): void {
  if (usePlaylistListens.getState().key === key) return
  let entries: PlaylistListen[] = []
  if (key) {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
      if (Array.isArray(saved)) {
        entries = saved.filter(
          (item) =>
            item &&
            Number.isSafeInteger(item.playlistId) &&
            Number.isSafeInteger(item.songId) &&
            Number.isSafeInteger(item.time)
        )
      }
    } catch {
      // 缓存不可用时，当前会话仍能记录。
    }
  }
  usePlaylistListens.setState({ key, entries })
}

export function recordPlaylistListen(playlistId: number, songId: number): void {
  if (!Number.isSafeInteger(playlistId) || playlistId <= 0 || songId <= 0) return
  const { baseUrl, username } = useAuth.getState()
  const key = playlistListenKey(baseUrl, username)
  if (!key) return
  loadPlaylistListens(key)
  const time = Date.now()
  const cutoff = time - PLAYLIST_HISTORY_WINDOW
  const entries = [
    { playlistId, songId, time },
    ...usePlaylistListens
      .getState()
      .entries.filter(
        (item) => item.time >= cutoff && (item.playlistId !== playlistId || item.songId !== songId)
      )
  ]
  usePlaylistListens.setState({ key, entries })
  try {
    localStorage.setItem(key, JSON.stringify(entries))
  } catch {
    // 当前会话保留排名。
  }
}

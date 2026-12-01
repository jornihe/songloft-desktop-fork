import { useEffect, useMemo, useState } from 'react'
import { getPlaylistPlayHistory } from '@/api/endpoints'
import {
  loadPlaylistListens,
  PLAYLIST_HISTORY_WINDOW,
  playlistListenKey,
  usePlaylistListens,
  type PlaylistListen
} from '@/state/playlist-listens'
import { useAuth } from '@/state/useAuth'
import { regularPlaylists, usePlaylists } from '@/state/usePlaylists'

export function useFrequentPlaylists() {
  const playlists = usePlaylists((s) => s.playlists)
  const client = useAuth((s) => (s.status === 'authenticated' ? s.client : null))
  const account = useAuth((s) =>
    s.status === 'authenticated' ? playlistListenKey(s.baseUrl, s.username) : ''
  )
  const local = usePlaylistListens()
  const eligible = useMemo(() => regularPlaylists(playlists), [playlists])
  const playlistKey = useMemo(
    () =>
      eligible
        .map((playlist) => playlist.id)
        .sort((a, b) => a - b)
        .join(','),
    [eligible]
  )
  const [server, setServer] = useState<{ client: typeof client; entries: PlaylistListen[] }>()

  useEffect(() => loadPlaylistListens(account), [account])

  useEffect(() => {
    if (!client || !playlistKey) return
    const controller = new AbortController()
    const ids = playlistKey.split(',').map(Number)
    let refreshing = false

    const refresh = async (): Promise<void> => {
      if (refreshing) return
      refreshing = true
      const cutoff = Date.now() - PLAYLIST_HISTORY_WINDOW
      const entries: PlaylistListen[] = []
      // NAS 历史按曲目汇总，采用时间窗内的曲目数，避免把累计 play_count 当成月内次数。
      for (let index = 0; index < ids.length && !controller.signal.aborted; index += 4) {
        const batch = await Promise.allSettled(
          ids.slice(index, index + 4).map(async (id) => {
            const { items } = await getPlaylistPlayHistory(client, id, controller.signal)
            return items
              .map((entry) => ({
                playlistId: id,
                songId: entry.song_id,
                time: Date.parse(entry.played_at)
              }))
              .filter((entry) => entry.time >= cutoff)
          })
        )
        for (const result of batch) {
          if (result.status === 'fulfilled') entries.push(...result.value)
        }
      }
      if (controller.signal.aborted) return
      setServer({ client, entries })
      refreshing = false
    }

    void refresh()
    const timer = window.setInterval(() => void refresh(), 10 * 60 * 1000)
    return () => {
      window.clearInterval(timer)
      controller.abort()
    }
  }, [client, playlistKey])

  return useMemo(() => {
    const cutoff = Date.now() - PLAYLIST_HISTORY_WINDOW
    const byPlaylist = new Map<number, { tracks: Set<number>; latest: number }>()
    const entries = [
      ...(server?.client === client ? server.entries : []),
      ...(local.key === account ? local.entries : [])
    ]
    for (const { playlistId, songId, time } of entries) {
      if (time < cutoff) continue
      const rank = byPlaylist.get(playlistId) ?? { tracks: new Set<number>(), latest: 0 }
      rank.tracks.add(songId)
      rank.latest = Math.max(rank.latest, time)
      byPlaylist.set(playlistId, rank)
    }
    return eligible
      .flatMap((playlist) => {
        const rank = byPlaylist.get(playlist.id)
        return rank ? [{ playlist, count: rank.tracks.size, latest: rank.latest }] : []
      })
      .sort((a, b) => b.count - a.count || b.latest - a.latest || a.playlist.id - b.playlist.id)
      .slice(0, 6)
      .map(({ playlist }) => playlist)
  }, [account, client, eligible, local, server])
}

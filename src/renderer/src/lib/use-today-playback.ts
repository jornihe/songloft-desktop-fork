import { useEffect, useMemo, useState } from 'react'
import type { Song } from '@shared/types'
import { getSong } from '@/api/endpoints'
import { useAuth } from '@/state/useAuth'
import { useLocalFiles } from '@/state/useLocalFiles'
import { useSettings } from '@/state/useSettings'
import { nextLocalDay, useLocalDay, withinPeriod } from './local-calendar'
import { resolveRecentSongs } from './recent'

export interface TimedSong {
  song: Song
  time: number
}

export function useTodayPlayback(active: boolean) {
  const client = useAuth((s) => (s.status === 'authenticated' ? s.client : null))
  const ids = useSettings((s) => s.settings.recentSongIds)
  const paths = useSettings((s) => s.settings.recentLocalPaths)
  const songTimes = useSettings((s) => s.settings.recentSongPlayedAt)
  const fileTimes = useSettings((s) => s.settings.recentLocalPlayedAt)
  const files = useLocalFiles((s) => s.songs)
  const start = useLocalDay()
  const end = nextLocalDay(start)
  const todayIds = useMemo(
    () => ids.filter((id) => withinPeriod(songTimes[id], start, end)),
    [ids, songTimes, start, end]
  )
  const todayPaths = useMemo(
    () => paths.filter((path) => withinPeriod(fileTimes[path], start, end)),
    [paths, fileTimes, start, end]
  )

  const [catalog, setCatalog] = useState<{
    client: typeof client
    ids: number[]
    songs: Song[]
  } | null>(null)
  useEffect(() => {
    if (!active || !client || todayIds.length === 0) return
    let cancelled = false
    void resolveRecentSongs(todayIds, (id) => getSong(client, id)).then(({ songs }) => {
      if (!cancelled) setCatalog({ client, ids: todayIds, songs })
    })
    return () => {
      cancelled = true
    }
  }, [active, client, todayIds])
  useEffect(() => {
    if (active && todayPaths.length > 0) useLocalFiles.getState().add(todayPaths)
  }, [active, todayPaths])

  const tracks = useMemo(() => {
    const result: TimedSong[] = []
    const idSet = new Set(todayIds)
    const pathSet = new Set(todayPaths)
    if (client && catalog?.client === client) {
      for (const song of catalog.songs) {
        if (idSet.has(song.id)) result.push({ song, time: songTimes[song.id] })
      }
    }
    for (const song of files) {
      if (song.file_path && pathSet.has(song.file_path)) {
        result.push({ song, time: fileTimes[song.file_path] })
      }
    }
    return result.sort((a, b) => b.time - a.time)
  }, [catalog, client, files, todayIds, todayPaths, songTimes, fileTimes])
  return {
    tracks,
    loading: Boolean(
      client && todayIds.length && (catalog?.client !== client || catalog.ids !== todayIds)
    )
  }
}

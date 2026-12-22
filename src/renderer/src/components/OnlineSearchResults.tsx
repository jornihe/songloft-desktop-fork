import { useEffect, useMemo, useRef, useState } from 'react'
import type { Song } from '@shared/types'
import type { ApiClient } from '@/api/client'
import { getAllPlaylistSongs } from '@/api/endpoints'
import {
  loadSourceQuality,
  musicSourceError,
  onlineTrackKey,
  prepareMusicSourceTrack,
  searchMusicSource,
  sourceTrackId,
  type MusicSource,
  type OnlineTrack,
  type TrackQuality
} from '@/api/music-source'
import { NETEASE_PLUGIN } from '@/api/netease'
import { artistSearchNames } from '@/lib/artist-names'
import { gradOf } from '@/lib/grad-of'
import { rowAddedAt, rowDuration, rowFormat } from '@/lib/song-row'
import { useAuth } from '@/state/useAuth'
import { usePlayer } from '@/state/usePlayer'
import { FAVORITE_PLAYLIST_ID, usePlaylists } from '@/state/usePlaylists'
import { toast } from '@/state/useToasts'
import { LibraryList } from './LibraryCore'

export function OnlineSearchResults({
  client,
  source,
  query,
  librarySongs
}: {
  client: ApiClient
  source: MusicSource
  query: string
  librarySongs: Song[]
}) {
  const [tracks, setTracks] = useState<OnlineTrack[] | null>(null)
  const [error, setError] = useState('')
  const [current, setCurrent] = useState<string | null>(null)
  const [qualities, setQualities] = useState<Map<string, TrackQuality>>(() => new Map())
  const [storedFavorites, setStoredFavorites] = useState<Song[]>([])
  const [prepared, setPrepared] = useState<Map<string, Song>>(() => new Map())
  const favoriteIds = usePlaylists((state) => state.favoriteIds)
  const lifetime = useRef<AbortController | null>(null)
  const playback = useRef<AbortController | null>(null)
  const pendingFavorites = useRef(new Set<string>())

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    setTracks(null)
    setError('')
    setCurrent(null)
    setQualities(new Map())
    setStoredFavorites([])
    setPrepared(new Map())
    if (query.length > 100) {
      setError('在线搜索关键词最多 100 字')
    } else {
      const [primary, alternate] = artistSearchNames(query)
      const search = searchMusicSource(client, source, primary, controller.signal)
      const additional = alternate
        ? searchMusicSource(client, source, alternate, controller.signal).catch(() => [])
        : Promise.resolve([])
      void Promise.all([search, additional])
        .then(async ([matches, aliases]) => {
          if (controller.signal.aborted) return
          const seen = new Set(matches.map((track) => track.id))
          const results = [...matches, ...aliases.filter((track) => !seen.has(track.id))]
          setTracks(results)
          if (!results.length) return
          const formats = await loadSourceQuality(
            client,
            source,
            results.map((track) => track.id),
            controller.signal
          ).catch(() => null)
          if (formats && !controller.signal.aborted) setQualities(formats)
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted)
            setError(musicSourceError(cause, source, '搜索失败，请重试'))
        })
      void getAllPlaylistSongs(client, FAVORITE_PLAYLIST_ID, {
        keyword: query,
        signal: controller.signal
      })
        .then((songs) => {
          if (!controller.signal.aborted) setStoredFavorites(songs)
        })
        .catch(() => undefined)
    }
    return () => {
      controller.abort()
      playback.current?.abort()
    }
  }, [client, source, query])

  const libraryBySource = useMemo(() => {
    const records = new Map(prepared)
    for (const song of [...librarySongs, ...storedFavorites]) {
      const id = sourceTrackId(source, song)
      if (id !== undefined && (!records.has(id) || favoriteIds.has(song.id))) records.set(id, song)
    }
    return records
  }, [favoriteIds, librarySongs, prepared, source, storedFavorites])

  const results = useMemo(() => {
    return (tracks ?? []).map((track) => {
      const quality = qualities.get(track.id)
      const stored = libraryBySource.get(track.id)
      const id = onlineTrackKey({ source, track })
      return {
        track,
        favorite: stored !== undefined && favoriteIds.has(stored.id),
        row: {
          id,
          t: track.title,
          r: track.artist,
          b: track.album,
          cv: gradOf(track.title || id),
          cvUrl: track.cover || undefined,
          src: 'net' as const,
          sourceLabel: source.entryPath === NETEASE_PLUGIN ? '网易云' : source.name,
          pt: stored ? rowAddedAt(stored.added_at) : undefined,
          f: rowFormat({
            format: quality?.format ?? track.format ?? '',
            bit_rate: quality?.bitrate ?? track.bitrate ?? 0,
            is_live: false
          }),
          d: rowDuration(track.duration)
        }
      }
    })
  }, [favoriteIds, libraryBySource, qualities, source, tracks])
  const rows = results.map(({ row }) => row)
  const favorites = new Set(results.filter(({ favorite }) => favorite).map(({ row }) => row.id))

  const prepare = async (track: OnlineTrack, signal: AbortSignal) => {
    const song = await prepareMusicSourceTrack(client, { source, track }, signal)
    signal.throwIfAborted()
    setPrepared((previous) => new Map(previous).set(track.id, song))
    return song
  }

  const play = async (id: string) => {
    const track = results.find((result) => result.row.id === id)?.track
    if (!track || lifetime.current?.signal.aborted) return
    playback.current?.abort()
    const controller = new AbortController()
    playback.current = controller
    setCurrent(id)
    try {
      const song = await prepare(track, controller.signal)
      controller.signal.throwIfAborted()
      await usePlayer.getState().playSongs([song], 0, { type: 'search', key: query })
    } catch (cause) {
      if (!controller.signal.aborted)
        toast(musicSourceError(cause, source, '歌曲暂时无法播放'), 'error')
    } finally {
      if (playback.current === controller) playback.current = null
    }
  }

  const toggleFavorite = async (id: string) => {
    const track = results.find((result) => result.row.id === id)?.track
    const signal = lifetime.current?.signal
    if (!track || !signal || signal.aborted || pendingFavorites.current.has(track.id)) return
    pendingFavorites.current.add(track.id)
    try {
      const song = libraryBySource.get(track.id) ?? (await prepare(track, signal))
      if (signal.aborted || useAuth.getState().client !== client) return
      const playlists = usePlaylists.getState()
      await playlists.setFavorite(song.id, !playlists.favoriteIds.has(song.id))
    } catch (cause) {
      if (!signal.aborted) toast(musicSourceError(cause, source, '收藏失败'), 'error')
    } finally {
      pendingFavorites.current.delete(track.id)
    }
  }

  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={source.name}>
      <h2 className="text-ink text-body font-semibold">
        {source.name}
        {rows.length ? ' · ' + rows.length : ''}
      </h2>
      {error || !rows.length ? (
        <p className="text-ink-3 text-label" aria-live="polite">
          {error || (tracks === null ? '正在搜索…' : '没有找到相关歌曲')}
        </p>
      ) : (
        <LibraryList
          flow
          songs={rows}
          view="list"
          current={current}
          selected={null}
          withSrc
          withTime
          withAct
          favs={favorites}
          onSelect={setCurrent}
          onPlay={(id) => void play(id)}
          onFav={(id) => void toggleFavorite(id)}
          addSource={(id) => {
            const track = results.find((entry) => entry.row.id === id)?.track
            return track
              ? {
                  source,
                  track,
                  stored: libraryBySource.get(track.id),
                  quality: qualities.get(track.id)
                }
              : undefined
          }}
        />
      )}
    </section>
  )
}

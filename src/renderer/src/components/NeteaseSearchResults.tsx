import { useEffect, useMemo, useRef, useState } from 'react'
import type { Song } from '@shared/types'
import type { ApiClient } from '@/api/client'
import { getPlaylistSongs } from '@/api/endpoints'
import {
  getNeteaseQuality,
  neteaseErrorMessage,
  neteaseSongId,
  prepareNeteaseTrack,
  searchNetease,
  type NeteaseTrack
} from '@/api/netease'
import { gradOf } from '@/lib/grad-of'
import { rowAddedAt, rowDuration, rowFormat } from '@/lib/song-row'
import { useAuth } from '@/state/useAuth'
import { usePlayer } from '@/state/usePlayer'
import { FAVORITE_PLAYLIST_ID, usePlaylists } from '@/state/usePlaylists'
import { toast } from '@/state/useToasts'
import { LibraryList } from './LibraryCore'

export function NeteaseSearchResults({
  client,
  query,
  librarySongs
}: {
  client: ApiClient
  query: string
  librarySongs: Song[]
}) {
  const [tracks, setTracks] = useState<NeteaseTrack[] | null>(null)
  const [error, setError] = useState('')
  const [current, setCurrent] = useState<string | null>(null)
  const [qualities, setQualities] = useState<Awaited<ReturnType<typeof getNeteaseQuality>>>(
    () => new Map()
  )
  const [storedFavorites, setStoredFavorites] = useState<Song[]>([])
  const [prepared, setPrepared] = useState<Map<number, Song>>(() => new Map())
  const favoriteIds = usePlaylists((state) => state.favoriteIds)
  const lifetime = useRef<AbortController | null>(null)
  const playback = useRef<AbortController | null>(null)
  const pendingFavorites = useRef(new Set<number>())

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
      setError('网易云搜索关键词最多 100 字')
    } else {
      void searchNetease(client, query, controller.signal)
        .then(async (results) => {
          if (controller.signal.aborted) return
          setTracks(results)
          if (!results.length) return
          const formats = await getNeteaseQuality(
            client,
            results.map((track) => track.id),
            controller.signal
          ).catch(() => null)
          if (formats && !controller.signal.aborted) setQualities(formats)
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted)
            setError(neteaseErrorMessage(cause, '网易云搜索失败，请重试'))
        })
      void getPlaylistSongs(client, FAVORITE_PLAYLIST_ID, { keyword: query, limit: 500 })
        .then(({ songs }) => {
          if (!controller.signal.aborted) setStoredFavorites(songs)
        })
        .catch(() => undefined)
    }
    return () => {
      controller.abort()
      playback.current?.abort()
    }
  }, [client, query])

  const libraryBySource = useMemo(() => {
    const records = new Map(prepared)
    for (const song of [...librarySongs, ...storedFavorites]) {
      const id = neteaseSongId(song)
      if (id !== undefined && (!records.has(id) || favoriteIds.has(song.id))) records.set(id, song)
    }
    return records
  }, [favoriteIds, librarySongs, prepared, storedFavorites])

  const results = useMemo(() => {
    return (tracks ?? []).map((track) => {
      const quality = qualities.get(track.id)
      const stored = libraryBySource.get(track.id)
      const id = 'netease:' + track.id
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
          sourceLabel: '网易云',
          pt: stored ? rowAddedAt(stored.added_at) : undefined,
          f: rowFormat({
            format: quality?.format ?? '',
            bit_rate: quality?.bitrate ?? 0,
            is_live: false
          }),
          d: rowDuration(track.duration)
        }
      }
    })
  }, [favoriteIds, libraryBySource, qualities, tracks])
  const rows = results.map(({ row }) => row)
  const favorites = new Set(results.filter(({ favorite }) => favorite).map(({ row }) => row.id))

  const prepare = async (track: NeteaseTrack, signal: AbortSignal) => {
    const song = await prepareNeteaseTrack(client, track, signal)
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
        toast(neteaseErrorMessage(cause, '网易云歌曲暂时无法播放'), 'error')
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
      if (!signal.aborted) toast(neteaseErrorMessage(cause, '收藏失败'), 'error')
    } finally {
      pendingFavorites.current.delete(track.id)
    }
  }

  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label="网易云音乐">
      <h2 className="text-ink text-body font-semibold">
        网易云音乐{rows.length ? ' · ' + rows.length : ''}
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
              ? { track, stored: libraryBySource.get(track.id), quality: qualities.get(track.id) }
              : undefined
          }}
        />
      )}
    </section>
  )
}

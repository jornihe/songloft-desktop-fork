import { useEffect, useMemo, useState } from 'react'
import { ApiError, type ApiClient } from '@/api/client'
import { getFacets, getSongs } from '@/api/endpoints'
import { InfiniteFoot, useInfiniteRemote } from '@/lib/infinite'
import type { Song, SongFacet, SongQuery } from '@shared/types'
import { ArtistAvatar } from './ui/ArtistAvatar'
import { artistNameKey, artistSearchNames, displayArtistName } from '@/lib/artist-names'
import { CoverImg } from './ui/CoverImg'
import { Icon } from './ui/Icon'

export const LIBRARY_CATEGORIES = [
  { id: 'all', label: '全部' },
  { id: 'tracks', label: '单曲' },
  { id: 'album', label: '专辑' },
  { id: 'artist', label: '艺术家' },
  { id: 'decade', label: '年代' },
  { id: 'genre', label: '曲风' },
  { id: 'region', label: '地区' }
] as const

export type LibraryCategory = (typeof LIBRARY_CATEGORIES)[number]['id']
export type LibraryFacet = Exclude<LibraryCategory, 'all' | 'tracks'>

export function localFacetValue(song: Song, field: LibraryFacet): string {
  if (field === 'decade') return song.year > 0 ? String(Math.floor(song.year / 10) * 10) : ''
  return song[field]?.trim() ?? ''
}

export function libraryFacetLabel(field: LibraryFacet, value: string): string {
  return field === 'decade' ? `${value} 年代` : value
}

function isSingleRelease(title: string): boolean {
  return /(?:[-–—]\s*(?:single|单曲)|[[(（]\s*(?:single|单曲)\s*[\])）])\s*$/iu.test(title)
}

type Props = {
  client: ApiClient | null
  field: LibraryFacet
  artist?: string
  localSongs: Song[]
  songType: SongQuery['type']
  excludeLabels?: string
  revision: string
  view: 'list' | 'grid'
  onEntry: (value: string) => void
}

export function LibraryFacetIndex({
  client,
  field,
  artist,
  localSongs,
  songType,
  excludeLabels,
  revision,
  view,
  onEntry
}: Props) {
  const [keyword, setKeyword] = useState('')
  const [artistAlbums, setArtistAlbums] = useState<{
    songs: Song[]
    loading: boolean
    error: boolean
  }>({
    songs: [],
    loading: false,
    error: false
  })
  const [retry, setRetry] = useState(0)
  const filter = keyword.trim()
  const fieldName = LIBRARY_CATEGORIES.find((category) => category.id === field)!.label
  const remote = useInfiniteRemote<SongFacet>({
    keyOf: (entry) => entry.value,
    resetKey: JSON.stringify([
      client?.getMediaBaseUrl(),
      field,
      filter,
      songType,
      excludeLabels,
      revision
    ]),
    fetch: async (offset, limit) => {
      if (!client || artist) return { items: [], total: 0 }
      try {
        const names = field === 'artist' ? artistSearchNames(filter) : [filter]
        if (names.length > 1) {
          const responses = await Promise.all(
            names.map((keyword) =>
              getFacets(client, field, {
                keyword,
                limit: 100,
                type: songType,
                exclude_playlist_labels: excludeLabels,
                sort: 'name'
              })
            )
          )
          const target = displayArtistName(filter)
          const unique = new Map<string, SongFacet>()
          for (const { facets } of responses) {
            for (const entry of facets) {
              if (displayArtistName(entry.value) === target) unique.set(entry.value, entry)
            }
          }
          const items = [...unique.values()]
          return { items: items.slice(offset, offset + limit), total: items.length }
        }
        const res = await getFacets(client, field, {
          offset,
          limit,
          keyword: filter,
          type: songType,
          exclude_playlist_labels: excludeLabels,
          sort: 'name',
          order: field === 'decade' ? 'desc' : 'asc'
        })
        return { items: res.facets ?? [], total: res.total }
      } catch (error) {
        if (
          field === 'region' &&
          error instanceof ApiError &&
          [400, 404, 422].includes(error.status)
        ) {
          return { items: [], total: 0 }
        }
        throw error
      }
    }
  })
  useEffect(() => {
    if (!client || !artist) return
    let alive = true
    setArtistAlbums({ songs: [], loading: true, error: false })
    const load = async (name: string) => {
      const songs: Song[] = []
      while (alive) {
        const page = await getSongs(client, {
          artist: name,
          type: songType,
          exclude_playlist_labels: excludeLabels,
          offset: songs.length,
          limit: 200
        })
        if (!alive) break
        songs.push(...(page.songs ?? []))
        if (!page.songs?.length || songs.length >= page.total) break
      }
      return songs
    }
    void Promise.all(artistSearchNames(artist).map(load))
      .then((groups) => {
        if (!alive) return
        const byId = new Map(groups.flat().map((song) => [song.id, song]))
        setArtistAlbums({ songs: [...byId.values()], loading: false, error: false })
      })
      .catch(() => {
        if (alive) setArtistAlbums({ songs: [], loading: false, error: true })
      })
    return () => {
      alive = false
    }
  }, [artist, client, songType, excludeLabels, revision, retry])

  const local = useMemo(() => {
    const groups = new Map<string, SongFacet>()
    const names = (field === 'artist' ? artistSearchNames(filter) : [filter]).map(artistNameKey)
    const catalogSongs = artist ? [...artistAlbums.songs, ...localSongs] : localSongs
    for (const song of catalogSongs) {
      const value = localFacetValue(song, field)
      if (!value || !names.some((name) => artistNameKey(value).includes(name))) continue
      const existing = groups.get(value)
      const cover = song.cover_url || song.source_cover_url || ''
      groups.set(value, {
        value,
        count: (existing?.count ?? 0) + 1,
        cover_url: existing?.cover_url || cover
      })
    }
    return [...groups.values()].sort((a, b) =>
      field === 'decade' ? Number(b.value) - Number(a.value) : a.value.localeCompare(b.value, 'zh')
    )
  }, [artist, artistAlbums.songs, localSongs, field, filter])
  const useRemote = Boolean(client && !artist)
  const entries = useMemo(() => {
    const groups = new Map<string, SongFacet>()
    for (const entry of useRemote ? [...remote.items, ...local] : local) {
      const value = field === 'artist' ? displayArtistName(entry.value) : entry.value
      const existing = groups.get(value)
      groups.set(
        value,
        existing
          ? {
              ...existing,
              count: existing.count + entry.count,
              cover_url: existing.cover_url || entry.cover_url
            }
          : { ...entry, value }
      )
    }
    return [...groups.values()]
  }, [field, local, remote.items, useRemote])
  const loading = artist ? artistAlbums.loading : remote.loading
  const error = artist ? artistAlbums.error : remote.error
  const grid = view === 'grid'
  const groups = artist
    ? [
        { title: '专辑', entries: entries.filter((entry) => !isSingleRelease(entry.value)) },
        { title: '单曲', entries: entries.filter((entry) => isSingleRelease(entry.value)) }
      ]
    : [{ title: '', entries }]

  return (
    <section className="flex flex-col gap-3" aria-label={fieldName}>
      <div className="field-search h-9 w-full min-w-0 max-w-72">
        <Icon name="i-search" />
        <input
          className="text-ui"
          type="search"
          aria-label={`查找${fieldName}`}
          placeholder={`查找${fieldName}`}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
      </div>
      {groups
        .filter((group) => group.entries.length)
        .map((group) => (
          <div key={group.title} aria-label={group.title || undefined}>
            {group.title ? (
              <h3 className="text-ink mb-2 text-ui font-semibold">{group.title}</h3>
            ) : null}
            <div
              className={
                grid
                  ? 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))] gap-3'
                  : 'flex flex-col gap-0.5'
              }
            >
              {group.entries.map((entry) => (
                <button
                  key={entry.value}
                  type="button"
                  data-dentry={entry.value}
                  className={`text-ink hover:bg-surface-2 flex min-w-0 rounded-md p-1.5 text-left ${grid ? 'flex-col gap-2' : 'items-center gap-3'}`}
                  onClick={() => onEntry(entry.value)}
                >
                  {field === 'artist' ? (
                    <ArtistAvatar
                      name={entry.value}
                      width={grid ? 320 : 96}
                      className={grid ? 'aspect-square w-full' : 'h-9 w-9'}
                    />
                  ) : (
                    <span
                      className={`relative grid shrink-0 place-items-center overflow-hidden rounded-md bg-surface-2 text-ink-3 ${grid ? 'aspect-square w-full' : 'h-9 w-9'}`}
                    >
                      <Icon name={field === 'album' ? 'i-disc' : 'i-library'} className="h-4 w-4" />
                      {entry.cover_url ? (
                        <CoverImg raw={entry.cover_url} width={grid ? 320 : 96} />
                      ) : null}
                    </span>
                  )}
                  <span
                    className={`flex min-w-0 flex-1 gap-2 ${grid ? 'flex-col gap-0.5' : 'items-center justify-between'}`}
                  >
                    <span
                      className="truncate text-ui"
                      title={libraryFacetLabel(field, entry.value)}
                    >
                      {libraryFacetLabel(field, entry.value)}
                    </span>
                    <span className="text-ink-3 shrink-0 text-label">{entry.count} 首</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        ))}
      {!entries.length && !loading && !error ? (
        <p className="text-ink-3 text-ui" role="status">
          {filter
            ? '没有匹配结果'
            : field === 'region'
              ? '暂无已标注地区的曲目'
              : `暂无${fieldName}数据`}
        </p>
      ) : null}
      {artist && artistAlbums.loading ? (
        <p className="text-ink-3 text-ui" role="status">
          正在读取专辑…
        </p>
      ) : null}
      {artist && artistAlbums.error ? (
        <button className="btn-soft self-start" onClick={() => setRetry((value) => value + 1)}>
          重新加载专辑
        </button>
      ) : null}
      {useRemote && (entries.length || remote.loading || remote.error) ? (
        <InfiniteFoot inf={remote} />
      ) : null}
    </section>
  )
}

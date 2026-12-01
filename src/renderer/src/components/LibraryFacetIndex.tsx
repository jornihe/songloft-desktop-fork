import { useMemo, useState } from 'react'
import { ApiError, type ApiClient } from '@/api/client'
import { getFacets } from '@/api/endpoints'
import { InfiniteFoot, useInfiniteRemote } from '@/lib/infinite'
import type { Song, SongFacet, SongQuery } from '@shared/types'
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

type Props = {
  client: ApiClient | null
  field: LibraryFacet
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
  localSongs,
  songType,
  excludeLabels,
  revision,
  view,
  onEntry
}: Props) {
  const [keyword, setKeyword] = useState('')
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
      if (!client) return { items: [], total: 0 }
      try {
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
  const local = useMemo(() => {
    const groups = new Map<string, SongFacet>()
    for (const song of localSongs) {
      const value = localFacetValue(song, field)
      if (!value || !value.toLocaleLowerCase().includes(filter.toLocaleLowerCase())) continue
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
  }, [localSongs, field, filter])
  const entries = client ? remote.items : local
  const grid = view === 'grid'

  return (
    <section className="flex flex-col gap-3" aria-label={fieldName}>
      <input
        className="bg-surface-2 text-ink border-line rounded-md border px-3 py-1.5 text-ui w-full max-w-72"
        type="search"
        aria-label={`查找${fieldName}`}
        placeholder={`查找${fieldName}`}
        value={keyword}
        onChange={(event) => setKeyword(event.target.value)}
      />
      <div
        className={
          grid
            ? 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))] gap-3'
            : 'flex flex-col gap-0.5'
        }
      >
        {entries.map((entry) => (
          <button
            key={entry.value}
            type="button"
            data-dentry={entry.value}
            className={`text-ink hover:bg-surface-2 flex min-w-0 rounded-md p-1.5 text-left ${grid ? 'flex-col gap-2' : 'items-center gap-3'}`}
            onClick={() => onEntry(entry.value)}
          >
            <span
              className={`relative grid shrink-0 place-items-center overflow-hidden rounded-md bg-surface-2 text-ink-3 ${grid ? 'aspect-square w-full' : 'h-9 w-9'}`}
            >
              <Icon name={field === 'album' ? 'i-disc' : 'i-library'} className="h-4 w-4" />
              {entry.cover_url ? <CoverImg raw={entry.cover_url} width={grid ? 320 : 96} /> : null}
            </span>
            <span
              className={`flex min-w-0 flex-1 gap-2 ${grid ? 'flex-col gap-0.5' : 'items-center justify-between'}`}
            >
              <span className="truncate text-ui" title={libraryFacetLabel(field, entry.value)}>
                {libraryFacetLabel(field, entry.value)}
              </span>
              <span className="text-ink-3 shrink-0 text-label">{entry.count} 首</span>
            </span>
          </button>
        ))}
      </div>
      {!entries.length && !remote.loading && !remote.error ? (
        <p className="text-ink-3 text-ui" role="status">
          {filter
            ? '没有匹配结果'
            : field === 'region'
              ? '暂无已标注地区的曲目'
              : `暂无${fieldName}数据`}
        </p>
      ) : null}
      {client && (entries.length || remote.loading || remote.error) ? (
        <InfiniteFoot inf={remote} />
      ) : null}
    </section>
  )
}

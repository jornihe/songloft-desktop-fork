import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ApiClient } from '@/api/client'
import { getPlaylistSongs } from '@/api/endpoints'
import { InfiniteFoot, useInfinite } from '@/lib/infinite'
import { localWeekStart, nextLocalDay, useLocalDay, withinPeriod } from '@/lib/local-calendar'
import { markFresh, useStaleReload } from '@/lib/stale'
import { useSelectAllShortcut } from '@/lib/use-select-all-shortcut'
import { useSongRows } from '@/lib/use-song-rows'
import { RMI } from '@/lib/wbui'
import { useAuth } from '@/state/useAuth'
import { setLocalFileFavorite, useLocalFiles } from '@/state/useLocalFiles'
import { usePaneView } from '@/state/usePaneView'
import { usePlayer } from '@/state/usePlayer'
import { FAVORITE_PLAYLIST_ID, usePlaylists } from '@/state/usePlaylists'
import { useSettings } from '@/state/useSettings'
import { toast } from '@/state/useToasts'
import { isLocalFileSong } from '@shared/local-file'
import type { Song } from '@shared/types'
import { LibraryList } from './LibraryCore'
import { LibraryFacetIndex, localFacetValue, type LibraryFacet } from './LibraryFacetIndex'
import { SelectionBar } from './SelectionBar'
import { Icon } from './ui/Icon'
import { menuKeys, ptRect, useRmenu, type RmenuState } from './rmenu'

const SOURCES = [
  { id: 'all', label: '全部' },
  { id: 'server', label: '服务器' },
  { id: 'remote', label: '网络' },
  { id: 'local', label: '本地' }
] as const
const FACETS = [
  { id: 'songs', label: '全部歌曲' },
  { id: 'artist', label: '艺术家' },
  { id: 'decade', label: '年代' },
  { id: 'genre', label: '曲风' },
  { id: 'region', label: '地区' }
] as const
type Source = (typeof SOURCES)[number]['id']
type Category = (typeof FACETS)[number]['id']
const EMPTY: Song[] = []
const CONTEXT = { type: '收藏', key: 'liked' }
const ACTIVE_CHIP = 'bg-surface text-accent font-semibold'
const INACTIVE_CHIP = 'text-ink-3 hover:text-ink'
const chip = (active: boolean) =>
  `whitespace-nowrap rounded-ctl px-2.5 py-1 text-ui ${active ? ACTIVE_CHIP : INACTIVE_CHIP}`

function sourceOf(song: Song): Exclude<Source, 'all'> {
  if (isLocalFileSong(song)) return 'local'
  return song.type === 'remote' ? 'remote' : 'server'
}

class FavoritesBoundary extends Component<
  { children: ReactNode; title: string },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <section className="content on min-h-full" data-pane="liked">
        <h1 className="vh-title text-head font-bold text-ink">{this.props.title}</h1>
        <p className="text-ink-3 text-ui" role="alert">
          收藏页加载失败。
        </p>
        <button
          type="button"
          className="btn-soft self-start"
          onClick={() => this.setState({ failed: false })}
        >
          重新加载
        </button>
      </section>
    )
  }
}

export function LikedPane({
  active = true,
  weekOnly = false
}: {
  active?: boolean
  weekOnly?: boolean
}) {
  const title = weekOnly ? '最近收藏' : '我的收藏'
  return (
    <FavoritesBoundary title={title}>
      <FavoritesContent active={active} title={title} weekOnly={weekOnly} />
    </FavoritesBoundary>
  )
}

function FavoritesContent({
  active,
  title,
  weekOnly
}: {
  active: boolean
  title: string
  weekOnly: boolean
}) {
  const client = useAuth((s) => (s.status === 'authenticated' ? s.client : null))
  const favoriteIds = usePlaylists((s) => s.favoriteIds)
  const favoritePaths = useSettings((s) => s.settings.favoriteLocalPaths)
  const favoriteLocalAddedAt = useSettings((s) => s.settings.favoriteLocalAddedAt)
  const day = useLocalDay()
  const weekStart = localWeekStart(day)
  const end = nextLocalDay(day)
  const localFiles = useLocalFiles((s) => s.songs)
  const current = usePlayer((s) => s.currentSong()?.id)
  const { view, choose } = usePaneView('liked')
  const [source, setSource] = useState<Source>('all')
  const [category, setCategory] = useState<Category>('songs')
  const [entry, setEntry] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [catalog, setCatalog] = useState<{ client: ApiClient; songs: Song[] } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const [menu, setMenu] = useState<RmenuState>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const requestId = useRef(0)
  useRmenu(menu, setMenu, menuRef)

  const load = useCallback(async () => {
    if (!client) return
    const request = ++requestId.current
    setLoading(true)
    setError(false)
    try {
      const songs: Song[] = []
      for (let offset = 0; ;) {
        const page = await getPlaylistSongs(client, FAVORITE_PLAYLIST_ID, { limit: 200, offset })
        if (request !== requestId.current) return
        const items = page.songs ?? EMPTY
        songs.push(...items.filter((song) => song && song.type !== 'radio'))
        offset += items.length
        if (offset >= page.total || !items.length) break
      }
      setCatalog({ client, songs })
      markFresh('liked:songs')
    } catch {
      if (request === requestId.current) setError(true)
    } finally {
      if (request === requestId.current) setLoading(false)
    }
  }, [client])

  const cancelRequests = useCallback(() => {
    requestId.current++
  }, [])
  useEffect(() => {
    void load()
    return cancelRequests
  }, [load, favoriteIds, cancelRequests])
  useStaleReload(active, [{ key: 'liked:songs', reload: load }])
  useEffect(() => {
    if (active && favoritePaths.length) useLocalFiles.getState().add(favoritePaths)
  }, [active, favoritePaths])

  const remote = client && catalog?.client === client ? catalog.songs : EMPTY
  const songs = useMemo(() => {
    const localPaths = new Set(favoritePaths)
    const combined = [
      ...localFiles.filter((song) => song.file_path && localPaths.has(song.file_path)),
      ...remote
    ]
    if (!weekOnly) return combined
    return combined
      .map((song) => ({
        song,
        time:
          isLocalFileSong(song) && song.file_path
            ? favoriteLocalAddedAt[song.file_path]
            : Date.parse(song.playlist_added_at ?? '')
      }))
      .filter(({ time }) => withinPeriod(time, weekStart, end))
      .sort((a, b) => b.time - a.time)
      .map(({ song }) => song)
  }, [favoritePaths, localFiles, remote, weekOnly, favoriteLocalAddedAt, weekStart, end])
  const counts = useMemo(() => {
    const sources = { all: songs.length, server: 0, remote: 0, local: 0 }
    const artists = new Set<string>()
    const genres = new Set<string>()
    for (const song of songs) {
      sources[sourceOf(song)]++
      if (song.artist?.trim()) artists.add(song.artist.trim())
      if (song.genre?.trim()) genres.add(song.genre.trim())
    }
    return { sources, artists: artists.size, genres: genres.size }
  }, [songs])
  const scoped = useMemo(
    () => songs.filter((song) => source === 'all' || sourceOf(song) === source),
    [songs, source]
  )
  const facet: LibraryFacet | null = category === 'songs' ? null : category
  const tracks = useMemo(
    () =>
      !entry || !facet ? scoped : scoped.filter((song) => localFacetValue(song, facet) === entry),
    [scoped, entry, facet]
  )
  const trackRows = useSongRows(tracks)
  const rows = useMemo(
    () =>
      trackRows.map((row, index) =>
        isLocalFileSong(tracks[index]) ? { ...row, sourceLabel: '本地' } : row
      ),
    [tracks, trackRows]
  )
  const page = useInfinite(rows, { resetKey: `favorites:${source}:${category}:${entry}` })
  const indexOpen = !!facet && !entry
  const picked = tracks.filter((song) => selected.has(String(song.id)))
  const resetSelection = () => {
    setSelected(new Set())
    setMenu(null)
  }
  const chooseEntry = (value: string) => {
    setEntry(value)
    resetSelection()
  }
  const play = (songs: Song[], index = 0) => {
    if (songs.length && index >= 0) void usePlayer.getState().playSongs(songs, index, CONTEXT)
  }
  const playRow = (id: string) =>
    play(
      tracks,
      tracks.findIndex((song) => String(song.id) === id)
    )
  const queue = (items: Song[], position: 'end' | 'next' = 'end') =>
    usePlayer.getState().addToQueue(items, position)
  const unfavorite = async (items: Song[]) => {
    for (const song of items) {
      try {
        if (isLocalFileSong(song) && song.file_path)
          await setLocalFileFavorite(song.file_path, false)
        else if (useAuth.getState().client === client)
          await usePlaylists.getState().setFavorite(song.id, false)
      } catch {
        toast('取消收藏失败', 'error')
        break
      }
    }
    resetSelection()
  }
  useSelectAllShortcut({
    active: active && !indexOpen,
    loaded: page.loaded,
    total: rows.length,
    hasMore: !page.done,
    onSelectAllRows: () => setSelected(new Set(page.items.map((row) => row.id))),
    onSelectAllIds: () => setSelected(new Set(rows.map((row) => row.id))),
    tip: toast
  })
  const menuSong = tracks.find((song) => String(song.id) === menu?.id)

  return (
    <section className="content on relative min-h-full gap-3.5" data-pane="liked">
      <header className="vhead flex items-center justify-between gap-3">
        <div>
          <h1 className="vh-title text-head font-bold text-ink">{title}</h1>
          <p className="vh-sub mt-1 text-label text-ink-3">
            {loading && !songs.length
              ? '正在读取收藏…'
              : `${weekOnly ? '本周' : '共'} ${counts.sources.all} 首 · ${counts.artists} 位艺术家 · ${counts.genres} 种曲风`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {client ? (
            <button className="btn-soft" disabled={loading} onClick={() => void load()}>
              刷新
            </button>
          ) : null}
          {tracks.length > 0 && !indexOpen ? (
            <button className="btn-solid" onClick={() => play(tracks)}>
              <Icon name="i-play" /> 播放全部
            </button>
          ) : null}
        </div>
      </header>
      <div className="flex flex-wrap items-center gap-3">
        <div
          role="group"
          aria-label="收藏来源"
          className="lib-src flex w-fit items-center gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5"
        >
          {SOURCES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={source === item.id}
              className={chip(source === item.id)}
              onClick={() => {
                setSource(item.id)
                chooseEntry('')
              }}
            >
              {item.label} <span className="text-label opacity-70">{counts.sources[item.id]}</span>
            </button>
          ))}
        </div>
        <div
          role="group"
          aria-label="收藏分类"
          className="flex w-fit items-center gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5"
        >
          {FACETS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={category === item.id}
              className={chip(category === item.id)}
              onClick={() => {
                setCategory(item.id)
                chooseEntry('')
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <button
          className="btn-soft ml-auto"
          onClick={() => choose(view === 'list' ? 'grid' : 'list')}
        >
          {view === 'list' ? '封面视图' : '列表视图'}
        </button>
      </div>
      {error && client ? (
        <p role="alert" className="text-danger text-ui">
          服务器收藏加载失败，请点「刷新」重试。
        </p>
      ) : null}
      {indexOpen && facet ? (
        <LibraryFacetIndex
          key={facet}
          client={null}
          field={facet}
          localSongs={scoped}
          songType={undefined}
          revision="favorites"
          view={view}
          onEntry={chooseEntry}
        />
      ) : (
        <>
          {entry ? (
            <div className="flex items-center gap-2">
              <button className="btn-soft" onClick={() => chooseEntry('')}>
                返回{FACETS.find((item) => item.id === category)?.label}
              </button>
              <h2 className="text-body font-semibold text-ink">{entry}</h2>
            </div>
          ) : null}
          {rows.length ? (
            <LibraryList
              flow
              songs={page.items}
              view={view}
              selected={null}
              current={current == null ? null : String(current)}
              selection={selected}
              onSelectionChange={(ids) => setSelected(new Set(ids))}
              withSrc
              withAct
              favAll
              locLabel="服务器"
              onSelect={() => {}}
              onPlay={playRow}
              onFav={(id) => void unfavorite(tracks.filter((song) => String(song.id) === id))}
              onMore={(id, event) =>
                setMenu({
                  id,
                  rect:
                    event.type === 'contextmenu'
                      ? ptRect(event.clientX, event.clientY)
                      : event.currentTarget.getBoundingClientRect()
                })
              }
              footer={<InfiniteFoot inf={page} />}
            />
          ) : !loading ? (
            <p className="text-ui text-ink-3" role="status">
              {weekOnly ? '本周还没有收藏的歌曲。' : '这里还没有收藏的歌曲。'}
            </p>
          ) : null}
          {picked.length > 1 ? (
            <SelectionBar
              count={picked.length}
              favAll
              onPlay={() => play(picked)}
              onQueue={() => queue(picked)}
              onFav={() => void unfavorite(picked)}
              onClear={resetSelection}
            />
          ) : null}
        </>
      )}
      {menuSong && menu ? (
        <div
          ref={menuRef}
          className="rmenu outline-none"
          role="menu"
          tabIndex={-1}
          data-rmenu={menu.id}
          onKeyDown={menuKeys}
        >
          <button
            className={RMI}
            role="menuitem"
            onClick={() => {
              playRow(menu.id)
              setMenu(null)
            }}
          >
            <Icon name="i-play" /> 播放
          </button>
          <button
            className={RMI}
            role="menuitem"
            onClick={() => {
              queue([menuSong], 'next')
              setMenu(null)
            }}
          >
            <Icon name="i-next" /> 下一首播放
          </button>
          <button
            className={RMI}
            role="menuitem"
            onClick={() => {
              queue([menuSong])
              setMenu(null)
            }}
          >
            <Icon name="i-queue" /> 加入播放队列
          </button>
          <button className={RMI} role="menuitem" onClick={() => void unfavorite([menuSong])}>
            <Icon name="i-heart" /> 取消收藏
          </button>
        </div>
      ) : null}
    </section>
  )
}

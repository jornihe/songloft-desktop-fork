import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { LibraryStats, Song } from '@shared/types'
import { getLibraryStats, getSong, getSongs } from '@/api/endpoints'
import { markFresh, useStaleReload } from '@/lib/stale'
import { resolveRecentSongs } from '@/lib/recent'
import { useAuth } from '@/state/useAuth'
import { useSettings } from '@/state/useSettings'
import { FAVORITE_PLAYLIST_ID, regularPlaylists, usePlaylists } from '@/state/usePlaylists'
import { usePlayer } from '@/state/usePlayer'
import type { NativeRoute } from '@/state/useUi'
import { Icon } from './ui/Icon'
import { CoverImg } from './ui/CoverImg'

const PREVIEW_LIMIT = 4
const coverOf = (song: Song) => song.cover_url || song.source_cover_url || undefined

function OverviewSection({
  title,
  children,
  more,
  empty
}: {
  title: string
  children: ReactNode[]
  more: () => void
  empty: string
}) {
  return (
    <section aria-label={title} className="border-line min-w-0 rounded-lg border p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-ink text-ui font-semibold">{title}</h2>
        <button
          type="button"
          className="text-ink-3 hover:text-accent text-label px-1.5 py-1"
          onClick={more}
        >
          查看全部
        </button>
      </div>
      {children.length ? (
        <ul className="grid grid-cols-1 gap-0.5 min-[1450px]:grid-cols-2">{children}</ul>
      ) : (
        <p className="text-ink-3 px-1.5 py-3 text-label">{empty}</p>
      )}
    </section>
  )
}

function OverviewItem({
  name,
  meta,
  cover,
  icon,
  round,
  onClick
}: {
  name: string
  meta?: string
  cover?: string
  icon: string
  round?: boolean
  onClick: () => void
}) {
  return (
    <li className="min-w-0">
      <button
        type="button"
        className="hover:bg-surface-2 flex w-full min-w-0 items-center gap-2.5 rounded-md p-1.5 text-left"
        onClick={onClick}
        title={name}
      >
        <span
          className={`bg-surface-2 text-ink-3 relative grid h-9 w-9 shrink-0 place-items-center overflow-hidden ${round ? 'rounded-full' : 'rounded-md'}`}
        >
          <Icon name={icon} className="h-4 w-4" />
          {cover ? <CoverImg raw={cover} width={128} /> : null}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-ink truncate text-ui font-medium">{name}</span>
          {meta ? <span className="text-ink-3 truncate text-label">{meta}</span> : null}
        </span>
      </button>
    </li>
  )
}

export function HomePane({
  active = true,
  onRandom,
  onNavigate,
  onOpenPlaylist
}: {
  active?: boolean
  onRandom: () => void
  onNavigate: (route: NativeRoute) => void
  onOpenPlaylist: (id: number) => void
}) {
  const client = useAuth((state) => (state.status === 'authenticated' ? state.client : null))
  const recentIds = useSettings((state) => state.settings.recentSongIds)
  const localFavoriteCount = useSettings((state) => state.settings.favoriteLocalPaths.length)
  const playlists = usePlaylists((state) => state.playlists)
  const favoriteCount =
    (playlists.find((playlist) => playlist.id === FAVORITE_PLAYLIST_ID)?.song_count ?? 0) +
    localFavoriteCount
  const [recent, setRecent] = useState<Song[]>([])
  const [albums, setAlbums] = useState<Song[]>([])
  const [stats, setStats] = useState<LibraryStats | null>(null)
  const recentRequest = useRef(0)
  const catalogRequest = useRef(0)
  const recentKey = useMemo(() => recentIds.slice(0, 24).join(','), [recentIds])

  const loadRecent = useCallback(() => {
    const request = ++recentRequest.current
    if (!client || !recentKey) {
      setRecent([])
      return
    }
    void resolveRecentSongs(recentKey.split(','), (id) => getSong(client, id)).then(({ songs }) => {
      if (request !== recentRequest.current) return
      setRecent(songs)
      markFresh('home:recent')
    })
  }, [client, recentKey])

  const loadCatalog = useCallback(() => {
    const request = ++catalogRequest.current
    if (!client) {
      setStats(null)
      setAlbums([])
      return
    }
    void getLibraryStats(client)
      .then((data) => {
        if (request === catalogRequest.current) setStats(data)
      })
      .catch(() => {})
    void getSongs(client, { type: 'local', sort: 'added_at', order: 'desc', limit: 80 })
      .then(({ songs }) => {
        if (request !== catalogRequest.current) return
        const found = new Map<string, Song>()
        for (const song of songs ?? []) {
          if (!song.album?.trim() || found.has(song.album)) continue
          found.set(song.album, song)
          if (found.size === PREVIEW_LIMIT) break
        }
        setAlbums([...found.values()])
        markFresh('home:catalog')
      })
      .catch(() => {})
  }, [client])

  useEffect(loadRecent, [loadRecent])
  useEffect(loadCatalog, [loadCatalog])
  useStaleReload(active, [
    { key: 'home:recent', reload: loadRecent },
    { key: 'home:catalog', reload: loadCatalog }
  ])

  const userPlaylists = useMemo(
    () =>
      regularPlaylists(playlists).sort(
        (a, b) =>
          Number(Boolean(b.pinned_at)) - Number(Boolean(a.pinned_at)) ||
          (b.updated_at || '').localeCompare(a.updated_at || '')
      ),
    [playlists]
  )
  const artists = useMemo(() => {
    const played = new Map<string, { name: string; cover?: string; songs: number }>()
    for (const song of recent) {
      if (!song.artist?.trim() || song.type === 'radio') continue
      const existing = played.get(song.artist)
      played.set(song.artist, {
        name: song.artist,
        cover: existing?.cover || coverOf(song),
        songs: (existing?.songs ?? 0) + 1
      })
    }
    return [...played.values()].sort((a, b) => b.songs - a.songs).slice(0, PREVIEW_LIMIT)
  }, [recent])

  const libraryRoute = { name: 'library' } as const
  const albumsRoute = { name: 'library', focus: { view: 'albums' } } as const
  const artistsRoute = { name: 'library', focus: { view: 'artists' } } as const
  const playlistsRoute = { name: 'playlists' } as const
  const recentRoute = { name: 'recent' } as const
  const totals = [
    {
      title: '曲目',
      count: stats ? stats.local_songs + stats.remote_songs : null,
      route: libraryRoute
    },
    { title: '专辑', count: stats?.album_count, route: albumsRoute },
    { title: '艺术家', count: stats?.artist_count, route: artistsRoute },
    { title: '歌单', count: userPlaylists.length, route: playlistsRoute },
    { title: '收藏', count: favoriteCount, route: { name: 'favorites' } as const }
  ]

  return (
    <div className="content on min-h-full min-w-0" data-pane="home">
      <div className="home-head flex items-center justify-between gap-2">
        <b className="text-ink text-head font-bold">首页</b>
        <button type="button" className="btn-solid" onClick={onRandom}>
          <Icon name="i-shuffle" />
          随机播放
        </button>
      </div>
      <div
        className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,86px),1fr))] gap-2"
        aria-label="曲库概览"
      >
        {totals.map(({ title, count, route }) => (
          <button
            key={title}
            type="button"
            className="border-line bg-surface-2 hover:text-accent text-ink flex min-w-0 flex-col gap-0.5 rounded-lg border px-3 py-2.5 text-left"
            onClick={() => onNavigate(route)}
          >
            <span className="truncate text-title font-semibold tabular-nums">
              {count?.toLocaleString('zh-CN') ?? '—'}
            </span>
            <span className="text-ink-3 truncate text-label">{title}</span>
          </button>
        ))}
      </div>
      <div className="grid min-w-0 grid-cols-1 items-start gap-3 min-[900px]:grid-cols-2">
        <OverviewSection
          title="我的歌单"
          empty="还没有歌单"
          more={() => onNavigate(playlistsRoute)}
        >
          {userPlaylists.slice(0, PREVIEW_LIMIT).map((entry) => (
            <OverviewItem
              key={entry.id}
              name={entry.name}
              meta={`${entry.song_count} 首`}
              cover={entry.cover_url ?? undefined}
              icon="i-list-music"
              onClick={() => onOpenPlaylist(entry.id)}
            />
          ))}
        </OverviewSection>
        <OverviewSection
          title="常听艺术家"
          empty="暂无播放记录"
          more={() => onNavigate(artistsRoute)}
        >
          {artists.map(({ name, cover }) => (
            <OverviewItem
              key={name}
              name={name}
              cover={cover}
              icon="i-user"
              round
              onClick={() =>
                onNavigate({ name: 'library', focus: { view: 'artist', artist: name } })
              }
            />
          ))}
        </OverviewSection>
        <OverviewSection title="最近加入" empty="暂无新专辑" more={() => onNavigate(albumsRoute)}>
          {albums.map((song) => (
            <OverviewItem
              key={song.id}
              name={song.album!}
              meta={song.artist ?? undefined}
              icon="i-disc"
              cover={coverOf(song)}
              onClick={() =>
                onNavigate({
                  name: 'library',
                  focus: { view: 'album', album: song.album! },
                  source: 'local'
                })
              }
            />
          ))}
        </OverviewSection>
        <OverviewSection title="最近播放" empty="暂无播放记录" more={() => onNavigate(recentRoute)}>
          {recent.slice(0, PREVIEW_LIMIT).map((song, index) => (
            <OverviewItem
              key={song.id}
              name={song.title}
              meta={song.artist ?? undefined}
              cover={coverOf(song)}
              icon="i-play"
              onClick={() => {
                void usePlayer.getState().playSongs(recent, index, { type: 'recent', key: 'home' })
              }}
            />
          ))}
        </OverviewSection>
      </div>
    </div>
  )
}

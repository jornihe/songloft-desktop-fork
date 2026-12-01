import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { LibraryStats, Song } from '@shared/types'
import { playlistGroup } from '@shared/playlist'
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

type PreviewLayout = 'covers' | 'artists' | 'tracks'

function OverviewSection({
  title,
  children,
  more,
  empty,
  layout
}: {
  title: string
  children: ReactNode[]
  more: () => void
  empty: string
  layout: PreviewLayout
}) {
  return (
    <section aria-label={title} className="min-w-0">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h2 className="text-ink text-title font-semibold">{title}</h2>
        <button
          type="button"
          className="text-ink-2 hover:text-accent text-label px-1.5 py-1"
          onClick={more}
        >
          查看全部
        </button>
      </div>
      {children.length ? (
        <ul className="home-preview-grid" data-layout={layout}>
          {children}
        </ul>
      ) : (
        <p className="text-ink-3 py-2 text-label">{empty}</p>
      )}
    </section>
  )
}

function OverviewItem({
  name,
  meta,
  cover,
  icon,
  layout,
  onClick
}: {
  name: string
  meta?: string
  cover?: string
  icon: string
  layout: PreviewLayout
  onClick: () => void
}) {
  const track = layout === 'tracks'
  return (
    <li className="min-w-0">
      <button
        type="button"
        className="home-preview-item"
        data-layout={layout}
        onClick={onClick}
        title={name}
      >
        <span className="home-preview-art">
          <Icon name={icon} />
          {cover ? <CoverImg raw={cover} width={track ? 128 : 420} /> : null}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-ink truncate text-ui font-semibold">{name}</span>
          {meta ? <span className="text-ink-3 truncate text-label">{meta}</span> : null}
        </span>
      </button>
    </li>
  )
}

function HomeFeature({
  label,
  caption,
  cover,
  icon,
  activate
}: {
  label: string
  caption?: string
  cover?: string
  icon: string
  activate: () => void
}) {
  return (
    <button type="button" className="home-feature" onClick={activate}>
      <span className="home-feature-art">
        <Icon name={icon} />
        {cover ? <CoverImg raw={cover} width={384} fit="contain" /> : null}
      </span>
      <span className="home-feature-content">
        <strong>{label}</strong>
        {caption ? <span title={caption}>{caption}</span> : null}
      </span>
    </button>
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
  const favoriteSongs = playlists.find((playlist) => playlist.id === FAVORITE_PLAYLIST_ID)
  const favoriteCount = (favoriteSongs?.song_count ?? 0) + localFavoriteCount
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
  const favoriteRoute = { name: 'favorites' } as const
  const localDaily = userPlaylists.find((item) => playlistGroup(item) === 'daily')
  const neteaseDaily = userPlaylists.find((item) =>
    item.description?.startsWith('按网易云账号个人日推的顺序')
  )
  const latestTrack = recent[0]
  const features = [
    ...(localDaily
      ? [
          {
            label: '本地每日推荐',
            caption: `${localDaily.song_count} 首`,
            cover: localDaily.cover_url ?? undefined,
            icon: 'i-shuffle',
            activate: () => onOpenPlaylist(localDaily.id)
          }
        ]
      : []),
    ...(neteaseDaily
      ? [
          {
            label: '网易云每日推荐',
            caption: `${neteaseDaily.song_count} 首`,
            cover: neteaseDaily.cover_url ?? undefined,
            icon: 'i-shuffle',
            activate: () => onOpenPlaylist(neteaseDaily.id)
          }
        ]
      : []),
    {
      label: '我的收藏',
      caption: favoriteCount ? `${favoriteCount} 首收藏歌曲` : undefined,
      cover: favoriteSongs?.cover_url ?? undefined,
      icon: 'i-heart',
      activate: () => onNavigate(favoriteRoute)
    },
    {
      label: '最近播放',
      caption: latestTrack?.title,
      cover: latestTrack ? coverOf(latestTrack) : undefined,
      icon: 'i-play',
      activate: () => onNavigate(recentRoute)
    }
  ]
  const totals = [
    {
      title: '曲目',
      count: stats ? stats.local_songs + stats.remote_songs : null,
      route: libraryRoute
    },
    { title: '专辑', count: stats?.album_count, route: albumsRoute },
    { title: '艺术家', count: stats?.artist_count, route: artistsRoute },
    { title: '歌单', count: userPlaylists.length, route: playlistsRoute },
    { title: '收藏', count: favoriteCount, route: favoriteRoute }
  ]

  return (
    <div className="content on home-overview min-h-full min-w-0" data-pane="home">
      <div className="home-head flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-ink text-head font-bold">首页</h1>
        <button type="button" className="btn-solid" onClick={onRandom}>
          <Icon name="i-shuffle" />
          随机播放
        </button>
      </div>
      <div className="home-feature-grid" role="group" aria-label="快捷入口">
        {features.map((feature) => (
          <HomeFeature key={feature.label} {...feature} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1" aria-label="曲库概览">
        {totals.map(({ title, count, route }) => (
          <button
            key={title}
            type="button"
            className="text-ink-2 hover:text-accent inline-flex items-baseline gap-1.5 rounded-ctl px-1 py-0.5"
            onClick={() => onNavigate(route)}
          >
            <span className="text-ui font-semibold tabular-nums">
              {count?.toLocaleString('zh-CN') ?? '—'}
            </span>
            <span className="text-ink-3 text-label">{title}</span>
          </button>
        ))}
      </div>
      <div className="home-preview-sections">
        <OverviewSection
          title="我的歌单"
          layout="covers"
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
              layout="covers"
              onClick={() => onOpenPlaylist(entry.id)}
            />
          ))}
        </OverviewSection>
        <div className="home-preview-secondary">
          <OverviewSection
            title="最近加入的专辑"
            layout="covers"
            empty="暂无新专辑"
            more={() => onNavigate(albumsRoute)}
          >
            {albums.map((song) => (
              <OverviewItem
                key={song.id}
                name={song.album!}
                meta={song.artist ?? undefined}
                icon="i-disc"
                layout="covers"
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
          <OverviewSection
            title="常听艺术家"
            layout="artists"
            empty="暂无播放记录"
            more={() => onNavigate(artistsRoute)}
          >
            {artists.map(({ name, cover }) => (
              <OverviewItem
                key={name}
                name={name}
                cover={cover}
                icon="i-user"
                layout="artists"
                onClick={() =>
                  onNavigate({ name: 'library', focus: { view: 'artist', artist: name } })
                }
              />
            ))}
          </OverviewSection>
        </div>
        <OverviewSection
          title="最近播放"
          layout="tracks"
          empty="暂无播放记录"
          more={() => onNavigate(recentRoute)}
        >
          {recent.slice(0, PREVIEW_LIMIT).map((song, index) => (
            <OverviewItem
              key={song.id}
              name={song.title}
              meta={song.artist ?? undefined}
              cover={coverOf(song)}
              icon="i-play"
              layout="tracks"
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

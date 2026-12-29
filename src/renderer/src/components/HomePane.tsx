import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { LibraryStats, Playlist, Song } from '@shared/types'
import { songCoverUrl } from '@shared/metadata'
import { isLocalDailyPlaylist } from '@shared/playlist'
import { getLibraryStats, getSong, getSongs } from '@/api/endpoints'
import type { ApiClient } from '@/api/client'
import { getSourceDailyPlaylist, isLegacyDailyPlaylist, type MusicSource } from '@/api/music-source'
import { markFresh, useStaleReload } from '@/lib/stale'
import {
  HOME_RAIL_LIMIT,
  moreRecentAlbumsQuery,
  pickRecentAlbums,
  recentAddedQuery
} from '@/lib/home-feeds'
import { resolveRecentSongs } from '@/lib/recent'
import type { MusicSourceChoice } from '@/lib/use-music-sources'
import { useSongInfo } from '@/state/song-info'
import { enrichSongsForDisplay } from '@/state/song-metadata'
import { useAuth } from '@/state/useAuth'
import { useSettings } from '@/state/useSettings'
import { FAVORITE_PLAYLIST_ID, regularPlaylists, usePlaylists } from '@/state/usePlaylists'
import type { NativeRoute } from '@/state/useUi'
import { Icon } from './ui/Icon'
import { CoverImg } from './ui/CoverImg'
import { ArtistAvatar } from './ui/ArtistAvatar'
import { artistIdentityKey, displayArtistName } from '@/lib/artist-names'
import { PageHeading } from './ui/PageHeading'
import { MusicSourceSelect } from './MusicSourceSelect'

const PREVIEW_LIMIT = 4
const coverOf = (song: Song) => song.cover_url || song.source_cover_url || undefined

type PreviewLayout = 'covers' | 'albums' | 'artists'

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
  return (
    <li className="min-w-0">
      <button
        type="button"
        className="home-preview-item"
        data-layout={layout}
        onClick={onClick}
        data-tip={name}
      >
        {layout === 'artists' ? (
          <ArtistAvatar name={name} width={256} className="home-preview-art" />
        ) : (
          <span className="home-preview-art">
            <Icon name={icon} />
            {cover ? <CoverImg raw={cover} width={420} /> : null}
          </span>
        )}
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
        {caption ? <span data-tip={caption}>{caption}</span> : null}
      </span>
    </button>
  )
}

export function HomePane({
  active = true,
  musicSources,
  todayTrack,
  frequentPlaylists,
  onNavigate,
  onOpenPlaylist
}: {
  active?: boolean
  musicSources: MusicSourceChoice
  todayTrack?: Song
  frequentPlaylists: Playlist[]
  onNavigate: (route: NativeRoute) => void
  onOpenPlaylist: (id: number) => void
}) {
  const client = useAuth((state) => (state.status === 'authenticated' ? state.client : null))
  const source = musicSources.source
  const recentIds = useSettings((state) => state.settings.recentSongIds)
  const localFavoriteCount = useSettings((state) => state.settings.favoriteLocalPaths.length)
  const playlists = usePlaylists((state) => state.playlists)
  const favoriteSongs = playlists.find((playlist) => playlist.id === FAVORITE_PLAYLIST_ID)
  const favoriteCount = (favoriteSongs?.song_count ?? 0) + localFavoriteCount
  const [recent, setRecent] = useState<Song[]>([])
  const [albums, setAlbums] = useState<Song[]>([])
  const [stats, setStats] = useState<LibraryStats | null>(null)
  const [daily, setDaily] = useState<{ client: ApiClient; source: MusicSource; id?: number }>()
  const recentRequest = useRef(0)
  const catalogRequest = useRef(0)
  const recentKey = useMemo(() => recentIds.slice(0, 24).join(','), [recentIds])

  useEffect(() => {
    if (!active || !client || !source?.daily) return
    const controller = new AbortController()
    void getSourceDailyPlaylist(client, source, controller.signal)
      .then((id) => {
        if (controller.signal.aborted) return
        setDaily({ client, source, id })
        const store = usePlaylists.getState()
        if (id && !store.playlists.some((playlist) => playlist.id === id))
          void store.load({ force: true, silent: true }).catch(() => undefined)
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [active, client, source])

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
    void getSongs(client, recentAddedQuery())
      .then(async ({ songs, total, has_more }) => {
        if (request !== catalogRequest.current) return
        const first = songs ?? []
        const albums = pickRecentAlbums(first)
        setAlbums(albums)
        markFresh('home:catalog')
        const followUp = moreRecentAlbumsQuery(
          albums.length,
          first.length,
          total ?? (has_more ? Infinity : first.length)
        )
        if (!followUp) return
        const more = await getSongs(client, followUp)
        if (request === catalogRequest.current && more.songs?.length)
          setAlbums(pickRecentAlbums([...first, ...more.songs]))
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
    const played = new Map<string, { name: string; songIds: number[] }>()
    for (const song of recent) {
      if (!song.artist?.trim() || song.type === 'radio') continue
      const identity = artistIdentityKey(song.artist)
      const existing = played.get(identity)
      played.set(identity, {
        name: existing?.name ?? displayArtistName(song.artist),
        songIds: [...(existing?.songIds ?? []), song.id]
      })
    }
    return [...played.values()]
      .sort((a, b) => b.songIds.length - a.songIds.length)
      .slice(0, HOME_RAIL_LIMIT)
  }, [recent])

  const libraryRoute = { name: 'library' } as const
  const albumsRoute = { name: 'library', focus: { view: 'albums' } } as const
  const artistsRoute = { name: 'library', focus: { view: 'artists' } } as const
  const playlistsRoute = { name: 'playlists' } as const
  const favoriteRoute = { name: 'favorites' } as const
  const weeklyFavoriteRoute = { name: 'favorites', period: 'week' } as const
  const localDaily = userPlaylists.find(isLocalDailyPlaylist)
  const dailyId = daily && daily.client === client && daily.source === source ? daily.id : undefined
  const onlineDaily =
    userPlaylists.find((playlist) => playlist.id === dailyId) ??
    userPlaylists.find((playlist) => isLegacyDailyPlaylist(source, playlist))
  const latestTrack = todayTrack
  const cachedLatestCover = useSongInfo((s) =>
    latestTrack ? songCoverUrl(s.byId[latestTrack.id]) : ''
  )
  const latestCover = songCoverUrl(latestTrack) || cachedLatestCover
  useEffect(() => {
    if (active && latestTrack && !latestCover) void enrichSongsForDisplay([latestTrack])
  }, [active, latestTrack, latestCover])
  const features = [
    ...(onlineDaily
      ? [
          {
            label: '每日推荐',
            caption: `${onlineDaily.song_count} 首`,
            cover: onlineDaily.cover_url ?? undefined,
            icon: 'i-shuffle',
            activate: () => onOpenPlaylist(onlineDaily.id)
          }
        ]
      : []),
    ...(localDaily
      ? [
          {
            label: '本地日推',
            caption: `${localDaily.song_count} 首`,
            cover: localDaily.cover_url ?? undefined,
            icon: 'i-shuffle',
            activate: () => onOpenPlaylist(localDaily.id)
          }
        ]
      : []),
    {
      label: '最近收藏',
      caption: '本周收藏的歌曲',
      cover: favoriteSongs?.cover_url ?? undefined,
      icon: 'i-heart',
      activate: () => onNavigate(weeklyFavoriteRoute)
    },
    {
      label: '今日播放',
      caption: latestTrack?.title ?? '今天还没有播放',
      cover: latestCover,
      icon: 'i-play',
      activate: () => onNavigate({ name: 'today-playback' })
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
      <PageHeading
        className="home-head"
        title="首页"
        actions={<MusicSourceSelect {...musicSources} />}
      />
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
          title="常听歌单"
          layout="covers"
          empty="近 30 天暂无歌单播放记录"
          more={() => onNavigate(playlistsRoute)}
        >
          {frequentPlaylists.slice(0, PREVIEW_LIMIT).map((entry) => (
            <OverviewItem
              key={entry.id}
              name={
                entry.id === onlineDaily?.id || isLegacyDailyPlaylist(source, entry)
                  ? '每日推荐'
                  : isLocalDailyPlaylist(entry)
                    ? '本地日推'
                    : entry.name
              }
              meta={`${entry.song_count} 首`}
              cover={entry.cover_url ?? undefined}
              icon="i-list-music"
              layout="covers"
              onClick={() => onOpenPlaylist(entry.id)}
            />
          ))}
        </OverviewSection>
        <OverviewSection
          title="最近加入的专辑"
          layout="albums"
          empty="暂无新专辑"
          more={() => onNavigate(albumsRoute)}
        >
          {albums.map((song) => (
            <OverviewItem
              key={song.id}
              name={song.album!}
              meta={song.artist ?? undefined}
              icon="i-disc"
              layout="albums"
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
          {artists.map(({ name, songIds }) => (
            <OverviewItem
              key={name}
              name={name}
              icon="i-user"
              layout="artists"
              onClick={() => onNavigate({ name: 'artist', artist: name, songIds })}
            />
          ))}
        </OverviewSection>
      </div>
    </div>
  )
}

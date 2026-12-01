import { useCallback, useEffect, useMemo, useState } from 'react'
import type { MouseEvent } from 'react'
import type { Song as ServerSong } from '@shared/types'
import { getSongs } from '@/api/endpoints'
import { getNeteaseQuality, neteaseSongId, NETEASE_PLUGIN } from '@/api/netease'
import { useSongRows } from '@/lib/use-song-rows'
import { useAuth } from '@/state/useAuth'
import { usePlayer } from '@/state/usePlayer'
import { usePlaylists, regularPlaylists } from '@/state/usePlaylists'
import { useSearch } from '@/state/useSearch'
import { usePlugins } from '@/state/usePlugins'
import { LibraryList } from './LibraryCore'
import { enqueueRemote } from '@/state/remotePlayback'
import { NeteaseSearchResults } from './NeteaseSearchResults'
import { Icon } from './ui/Icon'
import { toast } from '@/state/useToasts'

/* 与曲库/收藏/最近播放共用同一套内容壳、滚动与 1280px 护栏（样式挂在 .content 上） */
const LIST_CONTENT = 'content on gap-3.5 min-h-full relative'
const PAGE_SCROLL = 'flex-1 flex flex-col gap-3.5 relative'
const VHEAD = 'vhead items-end flex flex-none gap-4 justify-between'
const V_TITLE = 'vh-title text-ink text-head font-bold tracking-[.2px]'
const V_SUB = 'vh-sub text-ink-3 text-label mt-[3px]'
const LNK =
  'lnk [&_.icon]:h-3 items-center text-ink-2 flex duration-150 text-label gap-[5px] hover:bg-surface-2 hover:text-ink px-[7px] py-[3px] rounded-ctl transition-all whitespace-nowrap'
const STATE_BOX =
  'search-state [&_.icon]:h-7 [&_.icon]:w-7 [&_b]:text-ink-2 [&_b]:text-body [&_b]:font-semibold [&_span]:text-ink-3 [&_span]:text-label items-center text-ink-3 flex flex-1 flex-col gap-[7px] justify-center py-16'
const SECTION_TITLE = 'text-ink text-body font-semibold tracking-[.2px]'

type LoadState = 'idle' | 'loading' | 'done' | 'error'

/**
 * 标题栏搜索的结果页。
 *
 * 服务器曲库和歌单沿用原有搜索。启用网易云扩展时，单独显示它的结果。
 * 关键词由 useSearch.query 驱动，输入草稿不参与请求。
 */
export function SearchPane({
  active = true,
  onBack,
  onOpenPlaylist
}: {
  active?: boolean
  onBack: () => void
  onOpenPlaylist: (id: number) => void
}) {
  const query = useSearch((s) => s.query)
  const client = useAuth((s) => (s.status === 'authenticated' ? s.client : null))
  const playlists = usePlaylists((s) => s.playlists)
  const favoriteIds = usePlaylists((s) => s.favoriteIds)
  const netease = usePlugins((s) =>
    s.plugins.some((plugin) => plugin.entryPath === NETEASE_PLUGIN && plugin.status === 'active')
  )

  const [state, setState] = useState<LoadState>('idle')
  const [songs, setSongs] = useState<ServerSong[]>([])
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [current, setCurrent] = useState<string | null>(null)

  useEffect(() => {
    if (!active || !client || !query) return
    const plugins = usePlugins.getState()
    if (!plugins.loaded && !plugins.loading) void plugins.load().catch(() => undefined)
  }, [active, client, query, attempt])

  useEffect(() => {
    if (!active) return
    if (!query) {
      setState('idle')
      setSongs([])
      setError('')
      return
    }
    if (!client) {
      setState('error')
      setSongs([])
      setError('未连接服务器，请先连接曲库')
      return
    }
    let cancelled = false
    const controller = new AbortController()
    setState('loading')
    setError('')
    getSongs(client, { keyword: query, limit: 500 })
      .then(async (res) => {
        if (cancelled) return
        const sourceIds = res.songs.map(neteaseSongId)
        const ids = [...new Set(sourceIds.filter((id) => id !== undefined))]
        const rows = res.songs.map((song, index) =>
          sourceIds[index] === undefined ? song : { ...song, format: '', bit_rate: 0 }
        )
        setSongs(rows)
        setState('done')
        for (let offset = 0; offset < ids.length; offset += 24) {
          const formats = await getNeteaseQuality(
            client,
            ids.slice(offset, offset + 24),
            controller.signal
          ).catch(() => null)
          if (cancelled || !formats) return
          if (!formats.size) continue
          setSongs((currentSongs) =>
            currentSongs.map((song) => {
              const neteaseId = neteaseSongId(song)
              const quality = neteaseId === undefined ? undefined : formats.get(neteaseId)
              return quality
                ? { ...song, format: quality.format, bit_rate: quality.bitrate ?? 0 }
                : song
            })
          )
        }
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setSongs([])
        setError(e instanceof Error ? e.message : '搜索失败，请重试')
        setState('error')
      })
    return () => {
      // 换词/重试/卸载时作废旧响应，避免慢请求覆盖新结果
      cancelled = true
      controller.abort()
    }
  }, [active, client, query, attempt])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  const rows = useSongRows(songs)
  const favs = useMemo(() => new Set(Array.from(favoriteIds, String)), [favoriteIds])
  const matchedPlaylists = useMemo(() => {
    const k = query.trim().toLowerCase()
    if (!k) return []
    return regularPlaylists(playlists).filter((p) =>
      [p.name, p.description].some((v) => (v ?? '').toLowerCase().includes(k))
    )
  }, [playlists, query])

  const playSong = (id: string) => {
    const index = songs.findIndex((s) => String(s.id) === id)
    if (index < 0 || !query) return
    void usePlayer.getState().playSongs(songs, index, { type: 'search', key: query })
  }
  const toggleFav = (id: string) => {
    const songId = Number(id)
    void usePlaylists
      .getState()
      .setFavorite(songId, !favoriteIds.has(songId))
      .catch((e: unknown) => toast(e instanceof Error ? e.message : '收藏失败'))
  }
  const onSelect = (id: string, _e: MouseEvent<HTMLElement>) => setCurrent(id)

  const loading = state === 'loading'
  const noResult = state === 'done' && rows.length === 0 && matchedPlaylists.length === 0

  return (
    <div className={LIST_CONTENT} data-pane="search">
      <div className={PAGE_SCROLL}>
        <div className={VHEAD}>
          <div className="min-w-0">
            <div className={V_TITLE}>搜索结果</div>
            <div className={V_SUB}>
              {query ? (
                <span className="block max-w-[520px] truncate">关键词「{query}」</span>
              ) : (
                '在标题栏输入关键词开始搜索'
              )}
            </div>
          </div>
          <button className={LNK} onClick={onBack}>
            <Icon name="i-back" />
            返回上一页
          </button>
        </div>

        {!query ? (
          <div className={STATE_BOX} aria-live="polite">
            <Icon name="i-search" />
            <b>输入关键词开始搜索</b>
            <span>可搜索歌曲、歌手与歌单</span>
          </div>
        ) : loading ? (
          <div className={STATE_BOX} aria-live="polite" aria-busy="true">
            <Icon name="i-refresh" className="animate-spin" />
            <b>正在搜索…</b>
            <span>关键词：{query}</span>
          </div>
        ) : state === 'error' ? (
          <div className={STATE_BOX} role="alert">
            <Icon name="i-alert" />
            <b>搜索失败</b>
            <span>{error}</span>
            <button className="btn-solid mt-1" onClick={reload}>
              重试
            </button>
          </div>
        ) : noResult && netease ? (
          <p className="text-ink-3 text-label">服务器曲库没有找到相关歌曲或歌单</p>
        ) : noResult ? (
          <div className={STATE_BOX} aria-live="polite">
            <Icon name="i-search" />
            <b>没有找到相关结果</b>
            <span>换个关键词试试，例如歌名、歌手或歌单名</span>
          </div>
        ) : (
          <div className="flex min-w-0 flex-col gap-4" aria-live="polite">
            {matchedPlaylists.length ? (
              <section className="flex min-w-0 flex-col gap-2">
                <div className={SECTION_TITLE}>相关歌单 · {matchedPlaylists.length}</div>
                <div className="grid grid-cols-[repeat(auto-fill,160px)] gap-3">
                  {matchedPlaylists.map((p) => (
                    <button
                      key={p.id}
                      className="items-center bg-surface-2 text-ink-2 flex gap-2 px-2 py-2 rounded-lg text-left text-ui transition-colors hover:bg-accent-soft hover:text-accent"
                      onClick={() => onOpenPlaylist(p.id)}
                      title={p.description || p.name}
                    >
                      <Icon name="i-list-music" className="h-3.5 w-3.5" />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {rows.length ? (
              <section className="flex min-w-0 flex-col gap-2">
                <div className={SECTION_TITLE}>
                  歌曲 · {rows.length}
                  {songs.length > rows.length ? `（仅显示前 ${rows.length} 首）` : ''}
                </div>
                <LibraryList
                  flow
                  songs={rows}
                  view="list"
                  current={current}
                  selected={null}
                  withSrc
                  withTime
                  withAct
                  favs={favs}
                  locLabel="服务器"
                  onSelect={onSelect}
                  onPlay={playSong}
                  onFav={toggleFav}
                  onQueue={(id) => {
                    const song = songs.find((entry) => String(entry.id) === id)
                    if (song) enqueueRemote(song)
                  }}
                />
              </section>
            ) : null}
          </div>
        )}
        {active && client && query && netease ? (
          <NeteaseSearchResults
            key={query + ':' + attempt}
            client={client}
            query={query}
            librarySongs={songs}
          />
        ) : null}
      </div>
    </div>
  )
}

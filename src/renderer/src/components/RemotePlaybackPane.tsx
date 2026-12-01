import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { isMiotReceiver } from '@shared/dlna'
import type { Song } from '@shared/types'
import type { ApiClient } from '@/api/client'
import { getSong } from '@/api/endpoints'
import { RMI } from '@/lib/wbui'
import { useAuth } from '@/state/useAuth'
import { useDlna } from '@/state/dlna'
import {
  getManagedSpeakers,
  loadRemotePlaylist,
  remoteQueueRow,
  useRemotePlayback
} from '@/state/remotePlayback'
import { usePlaylists } from '@/state/usePlaylists'
import { LibraryList } from './LibraryCore'
import { menuKeys, ptRect, useRmenu, type RmenuState } from './rmenu'
import { Icon } from './ui/Icon'
import { toast } from '@/state/useToasts'

type RemoteQueue = ReturnType<typeof useRemotePlayback.getState>['queue']
const EMPTY_QUEUE: RemoteQueue = []

export function RemotePlaybackPane({ active }: { active: boolean }) {
  const client = useAuth((s) => s.client)
  const devices = useDlna((s) => s.devices)
  const searching = useDlna((s) => s.discovering)
  const refreshDlna = useDlna((s) => s.loadDevices)
  const {
    queue: manualQueue,
    recent,
    playlists,
    selectedList,
    selectList,
    removePlaylist,
    targetKey,
    session,
    busy,
    selectAccount,
    saveQueue,
    choose,
    start,
    control
  } = useRemotePlayback()
  const selectedPlaylist = playlists.find((playlist) => playlist.id === selectedList)
  const showRecent = selectedList === 'recent'
  const [playlistResult, setPlaylistResult] = useState<{
    client: ApiClient
    id: number
    queue: RemoteQueue
    failed?: boolean
  }>()
  const [playlistRetry, setPlaylistRetry] = useState(0)
  const loadedPlaylist =
    playlistResult?.id === selectedPlaylist?.id && playlistResult?.client === client
      ? playlistResult
      : undefined
  const queue = selectedPlaylist
    ? (loadedPlaylist?.queue ?? EMPTY_QUEUE)
    : showRecent
      ? recent
      : manualQueue

  useEffect(() => {
    if (!active || !client || !selectedPlaylist) return
    let current = true
    const id = selectedPlaylist.id
    void loadRemotePlaylist(client, id).then(
      (queue) => {
        if (current) setPlaylistResult({ client, id, queue })
      },
      () => {
        if (current) setPlaylistResult({ client, id, queue: EMPTY_QUEUE, failed: true })
      }
    )
    return () => {
      current = false
    }
  }, [active, client, selectedPlaylist, playlistRetry])
  const [speakers, setSpeakers] = useState<Awaited<ReturnType<typeof getManagedSpeakers>>>([])
  const [speakerRefresh, setSpeakerRefresh] = useState(0)
  const targets = useMemo(
    () => [
      ...speakers,
      ...devices.map((device) => ({
        protocol: 'dlna' as const,
        key: 'dlna:' + device.id,
        name: isMiotReceiver(device)
          ? device.name.replace(/^Songloft 小爱音箱\s*·\s*(?=\S)/iu, '')
          : device.name,
        device
      }))
    ],
    [devices, speakers]
  )
  const target = targets.find((entry) => entry.key === targetKey)
  const [selected, setSelected] = useState<string | null>(null)
  const [menu, setMenu] = useState<RmenuState>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  useRmenu(menu, setMenu, menuRef, { closeSel: '[aria-haspopup="menu"]' })
  const menuItem = active ? queue.find((item) => item.key === menu?.id) : undefined
  const favoriteIds = usePlaylists((s) => s.favoriteIds)
  const [legacy, setLegacy] = useState<{ client: ApiClient; songs: Map<number, Song> }>()
  const songs = legacy?.client === client ? legacy?.songs : undefined
  const rows = useMemo(
    () => queue.map((item) => remoteQueueRow(item, item.netease ? undefined : songs?.get(item.id))),
    [queue, songs]
  )
  const queueByKey = useMemo(() => new Map(queue.map((item) => [item.key, item])), [queue])
  const favoriteId = (key: string): number | undefined => {
    const item = queueByKey.get(key)
    return item?.netease ? item.libraryId : item?.id
  }
  const favorites = new Set(
    queue.filter((item) => favoriteIds.has(favoriteId(item.key) ?? 0)).map((item) => item.key)
  )
  const current =
    session &&
    ('queue' in session
      ? session.queue[session.index]?.key
      : session.playingKey === undefined
        ? session.initialKey
        : session.playingKey)

  const switchList = (list: typeof selectedList) => {
    setMenu(null)
    setSelected(null)
    selectList(list)
  }

  const playAt = (key: string): void => {
    const index = queue.findIndex((item) => item.key === key)
    if (target && !busy && index >= 0) void start(target, index, queue, selectedPlaylist?.id)
  }
  const openMenu = (id: string, event: MouseEvent<HTMLElement>): void => {
    if (event.type === 'contextmenu') {
      event.preventDefault()
      setMenu({ id, rect: ptRect(event.clientX, event.clientY) })
    } else
      setMenu(menu?.id === id ? null : { id, rect: event.currentTarget.getBoundingClientRect() })
  }

  useEffect(() => {
    if (!active || !client) return
    void usePlaylists.getState().loadFavorites()
    let mounted = true
    const ids = [
      ...new Set(manualQueue.filter((item) => !item.row && !item.netease).map((item) => item.id))
    ]
    void (async () => {
      const metadata = new Map<number, Song>()
      for (let index = 0; index < ids.length && mounted; index += 4) {
        const batch = await Promise.allSettled(
          ids.slice(index, index + 4).map((id) => getSong(client, id))
        )
        for (const result of batch)
          if (result.status === 'fulfilled') metadata.set(result.value.id, result.value)
      }
      if (mounted) setLegacy({ client, songs: metadata })
    })()
    return () => {
      mounted = false
    }
  }, [active, client, manualQueue])

  useEffect(() => {
    selectAccount()
  }, [client, selectAccount])

  useEffect(() => {
    if (!active) return
    void refreshDlna()
  }, [active, refreshDlna])

  useEffect(() => {
    if (!client) {
      setSpeakers([])
      return
    }
    let current = true
    if (active)
      void getManagedSpeakers(client).then(
        (result) => {
          if (current) setSpeakers(result)
        },
        () => {
          if (current) setSpeakers([])
        }
      )
    return () => {
      current = false
    }
  }, [active, client, speakerRefresh])

  useEffect(() => {
    if (!targetKey && targets.length === 1) choose(targets[0].key)
  }, [choose, targetKey, targets])

  return (
    <section className="flex min-w-0 flex-col gap-4 px-5 py-4" aria-label="远程播放">
      <div>
        <h1 className="text-title font-bold text-ink">远程播放</h1>
        <p className="mt-1 text-ui text-ink-3">{queue.length} 首歌曲</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="remote-output" className="text-ui text-ink-2">
          输出设备
        </label>
        <select
          id="remote-output"
          value={target ? targetKey : ''}
          className="max-w-full rounded-ctl border border-line bg-surface-2 px-2 py-1.5 text-ui text-ink"
          disabled={busy}
          onChange={(event) => choose(event.target.value)}
        >
          <option value="">选择设备</option>
          {targets.map((entry) => (
            <option key={entry.key} value={entry.key}>
              {entry.protocol === 'dlna' ? `${entry.name} · DLNA` : entry.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="ext-btn"
          disabled={searching || busy}
          onClick={() => {
            void refreshDlna(true)
            setSpeakerRefresh((value) => value + 1)
          }}
        >
          {searching ? '正在搜索…' : '重新搜索'}
        </button>
        <button
          className="btn-solid"
          type="button"
          disabled={busy || !target || !queue.length}
          onClick={() => {
            if (target) void start(target, 0, queue, selectedPlaylist?.id)
          }}
        >
          <Icon name="i-play" />
          {busy
            ? '正在处理…'
            : selectedPlaylist
              ? '播放歌单'
              : showRecent
                ? '播放列表'
                : '播放队列'}
        </button>
      </div>
      {session ? (
        <div
          className="flex flex-wrap items-center gap-2 text-ui"
          aria-label="远程播放控制"
          role="group"
        >
          <button
            type="button"
            className="ext-btn primary"
            disabled={busy}
            onClick={() => void control('previous')}
          >
            上一首
          </button>
          <button
            type="button"
            className={busy ? 'btn-solid is-off' : 'btn-solid'}
            disabled={busy}
            onClick={() => void control('toggle')}
          >
            播放／暂停
          </button>
          <button
            type="button"
            className="ext-btn primary"
            disabled={busy}
            onClick={() => void control('next')}
          >
            下一首
          </button>
          <button
            type="button"
            className="ext-btn primary"
            disabled={busy}
            onClick={() => void control('stop')}
          >
            停止
          </button>
          {'queue' in session && session.status?.preparing ? (
            <span role="status" className="text-ink-3">
              正在准备音频…
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2" aria-label="远程播放列表" role="group">
        <button
          type="button"
          className={selectedList === null ? 'btn-solid' : 'btn-soft'}
          aria-pressed={selectedList === null}
          onClick={() => switchList(null)}
        >
          临时队列
        </button>
        <button
          type="button"
          className={showRecent ? 'btn-solid' : 'btn-soft'}
          aria-pressed={showRecent}
          onClick={() => switchList('recent')}
        >
          最近播放
        </button>
      </div>
      {playlists.length ? (
        <section className="flex flex-col gap-2" aria-label="已推送歌单">
          <h2 className="text-ui font-semibold text-ink">已推送歌单</h2>
          <div className="flex flex-wrap items-center gap-2">
            {playlists.map((playlist) => (
              <button
                key={playlist.id}
                type="button"
                className={selectedList === playlist.id ? 'btn-solid' : 'btn-soft'}
                aria-pressed={selectedList === playlist.id}
                onClick={() => switchList(playlist.id)}
              >
                <Icon name="i-list-music" />
                {playlist.name}
                <span className="opacity-70">{playlist.songCount} 首</span>
              </button>
            ))}
            {selectedPlaylist ? (
              <button
                type="button"
                className="btn-soft"
                onClick={() => {
                  try {
                    setMenu(null)
                    removePlaylist(selectedPlaylist.id)
                  } catch {
                    toast('无法移除推送的歌单，请重试', 'error')
                  }
                }}
              >
                移除推送
              </button>
            ) : null}
          </div>
        </section>
      ) : null}
      {selectedPlaylist && !loadedPlaylist ? (
        <p className="text-ui text-ink-3" role="status">
          正在加载歌单…
        </p>
      ) : loadedPlaylist?.failed ? (
        <div className="flex items-center gap-2 text-ui" role="alert">
          歌单加载失败
          <button
            type="button"
            className="btn-soft"
            onClick={() => {
              setPlaylistResult(undefined)
              setPlaylistRetry((attempt) => attempt + 1)
            }}
          >
            重试
          </button>
        </div>
      ) : queue.length ? (
        <div className="remote-queue-table" role="region" aria-label="远程播放队列" tabIndex={0}>
          <LibraryList
            flow
            songs={rows}
            view="list"
            current={current ?? null}
            selected={current ?? selected}
            withSrc
            withTime={showRecent}
            withAct
            locLabel="服务器"
            favs={favorites}
            canFavorite={(key) => favoriteId(key) !== undefined}
            moreId={menu?.id}
            onSelect={setSelected}
            onPlay={!busy && target ? playAt : undefined}
            onFav={(key) => {
              const id = favoriteId(key)
              if (id === undefined) return
              void usePlaylists
                .getState()
                .setFavorite(id, !favoriteIds.has(id), { radio: songs?.get(id)?.type === 'radio' })
            }}
            onMore={openMenu}
          />
        </div>
      ) : (
        <p className="text-ui text-ink-3">
          {selectedPlaylist
            ? '这张歌单没有歌曲。'
            : showRecent
              ? '暂时还没有远程播放记录。'
              : '从搜索结果或底部播放栏加入歌曲。'}
        </p>
      )}
      {menu && menuItem ? (
        <div
          ref={menuRef}
          className="rmenu outline-none"
          role="menu"
          tabIndex={-1}
          data-rmenu={menu.id}
          onKeyDown={menuKeys}
          onContextMenu={(event) => event.preventDefault()}
        >
          <button
            type="button"
            role="menuitem"
            className={RMI}
            disabled={busy || !target}
            onClick={() => {
              setMenu(null)
              playAt(menu.id)
            }}
          >
            <Icon name="i-play" />
            从这首播放
          </button>
          {selectedList === null ? (
            <button
              type="button"
              role="menuitem"
              className={RMI}
              disabled={busy}
              onClick={() => {
                setMenu(null)
                saveQueue(manualQueue.filter((entry) => entry.key !== menu.id))
              }}
            >
              <Icon name="i-close" />
              从远程队列移除
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

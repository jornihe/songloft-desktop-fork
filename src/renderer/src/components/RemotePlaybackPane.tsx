import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import type { Song } from '@shared/types'
import type { ApiClient } from '@/api/client'
import { getSong } from '@/api/endpoints'
import { RMI } from '@/lib/wbui'
import { useAuth } from '@/state/useAuth'
import { useDlna } from '@/state/dlna'
import { getManagedSpeakers, remoteQueueRow, useRemotePlayback } from '@/state/remotePlayback'
import { usePlaylists } from '@/state/usePlaylists'
import { LibraryList } from './LibraryCore'
import { menuKeys, ptRect, useRmenu, type RmenuState } from './rmenu'
import { Icon } from './ui/Icon'

export function RemotePlaybackPane({ active }: { active: boolean }) {
  const client = useAuth((s) => s.client)
  const devices = useDlna((s) => s.devices)
  const searching = useDlna((s) => s.discovering)
  const refreshDlna = useDlna((s) => s.loadDevices)
  const { queue, targetKey, session, busy, selectAccount, saveQueue, choose, start, control } =
    useRemotePlayback()
  const [speakers, setSpeakers] = useState<Awaited<ReturnType<typeof getManagedSpeakers>>>([])
  const [speakerRefresh, setSpeakerRefresh] = useState(0)
  const targets = useMemo(
    () => [
      ...speakers,
      ...devices.map((device) => ({
        protocol: 'dlna' as const,
        key: 'dlna:' + device.id,
        name: device.name,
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
  const [speakerTrack, setSpeakerTrack] = useState<{
    session: typeof session
    key: string | null
  }>()
  const songs = legacy?.client === client ? legacy?.songs : undefined
  const rows = queue.map((item) =>
    remoteQueueRow(item, item.netease ? undefined : songs?.get(item.id))
  )
  const favoriteId = (key: string): number | undefined => {
    const item = queue.find((entry) => entry.key === key)
    return item?.netease ? item.libraryId : item?.id
  }
  const favorites = new Set(
    queue.filter((item) => favoriteIds.has(favoriteId(item.key) ?? 0)).map((item) => item.key)
  )
  const current =
    session &&
    ('queue' in session
      ? session.queue[session.index]?.key
      : speakerTrack?.session === session
        ? speakerTrack.key
        : session.initialKey)

  const playAt = (key: string): void => {
    const index = queue.findIndex((item) => item.key === key)
    if (target && !busy && index >= 0) void start(target, index)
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
      ...new Set(queue.filter((item) => !item.row && !item.netease).map((item) => item.id))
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
  }, [active, client, queue])

  useEffect(() => {
    if (!active || !session || !('client' in session)) return
    let mounted = true
    let pending = false
    const refresh = async (): Promise<void> => {
      if (pending) return
      pending = true
      try {
        const result = await session.client.request<{
          success: boolean
          data?: { playlist_id: number; current_song?: { id: number }; state?: string }
        }>('/jsplugin/miot/player/status', {
          query: { account_id: session.target.account_id, device_id: session.target.device_id },
          timeoutMs: 4_000
        })
        if (!mounted || !result.success || !result.data) return
        const data = result.data
        const key =
          data.playlist_id === session.playlistId && data.state !== 'stopped'
            ? (session.songKeys.get(data.current_song?.id ?? 0) ?? null)
            : null
        setSpeakerTrack({ session, key })
      } catch {
        // 状态不可用时保留最近一次设备反馈。
      } finally {
        pending = false
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 4_000)
    return () => {
      mounted = false
      window.clearInterval(timer)
    }
  }, [active, session])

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
              {entry.name} · {entry.protocol === 'miot' ? '智能音箱直推' : 'DLNA'}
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
          className="ext-btn ext-btn-primary"
          type="button"
          disabled={busy || !target || !queue.length}
          onClick={() => {
            if (target) void start(target, 0)
          }}
        >
          <Icon name="i-play" />
          {busy ? '正在处理…' : '播放队列'}
        </button>
      </div>
      {session ? (
        <div className="flex flex-wrap items-center gap-2 text-ui" aria-label="远程播放控制">
          <span className="text-ink-2">{session.target.name}</span>
          {'queue' in session && session.status?.preparing ? (
            <span role="status" className="text-ink-3">
              正在准备音频…
            </span>
          ) : null}
          <button
            type="button"
            className="ext-btn"
            disabled={busy}
            onClick={() => void control('previous')}
          >
            上一首
          </button>
          <button
            type="button"
            className="ext-btn"
            disabled={busy}
            onClick={() => void control('toggle')}
          >
            播放／暂停
          </button>
          <button
            type="button"
            className="ext-btn"
            disabled={busy}
            onClick={() => void control('next')}
          >
            下一首
          </button>
          <button
            type="button"
            className="ext-btn"
            disabled={busy}
            onClick={() => void control('stop')}
          >
            停止
          </button>
        </div>
      ) : null}
      {queue.length ? (
        <div className="remote-queue-table" role="region" aria-label="远程播放队列" tabIndex={0}>
          <LibraryList
            flow
            songs={rows}
            view="list"
            current={current ?? null}
            selected={current ?? selected}
            withSrc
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
        <p className="text-ui text-ink-3">从搜索结果或底部播放栏加入歌曲。</p>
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
          <button
            type="button"
            role="menuitem"
            className={RMI}
            disabled={busy}
            onClick={() => {
              setMenu(null)
              saveQueue(queue.filter((entry) => entry.key !== menu.id))
            }}
          >
            <Icon name="i-close" />
            从远程队列移除
          </button>
        </div>
      ) : null}
    </section>
  )
}

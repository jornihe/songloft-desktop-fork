import { useEffect, useState } from 'react'
import { useAuth } from '@/state/useAuth'
import { useDlna } from '@/state/dlna'
import { getManagedSpeakers, useRemotePlayback } from '@/state/remotePlayback'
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
  const targets = [
    ...speakers,
    ...devices.map((device) => ({
      protocol: 'dlna' as const,
      key: 'dlna:' + device.id,
      name: device.name,
      device
    }))
  ]
  const target = targets.find((entry) => entry.key === targetKey)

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
        <ol className="divide-y divide-line overflow-hidden rounded-lg border border-line">
          {queue.map((item, index) => {
            const current =
              session && 'queue' in session && session.queue[session.index]?.key === item.key
            return (
              <li
                key={item.key}
                className={`flex items-center gap-3 px-3 py-2 ${current ? 'bg-accent-soft' : ''}`}
              >
                <span className="w-5 shrink-0 text-right text-ui text-ink-3">{index + 1}</span>
                <button
                  type="button"
                  title={item.title}
                  aria-label={'远程播放 ' + item.title}
                  disabled={busy || !target}
                  className="min-w-0 flex-1 text-left"
                  onClick={() => {
                    if (target) void start(target, index)
                  }}
                >
                  <span className="block truncate text-ui font-semibold text-ink">
                    {item.title}
                  </span>
                  {item.artist ? (
                    <span className="block truncate text-label text-ink-3">{item.artist}</span>
                  ) : null}
                </button>
                <button
                  type="button"
                  className="ext-btn"
                  aria-label={'移除 ' + item.title}
                  disabled={busy}
                  onClick={() => saveQueue(queue.filter((entry) => entry.key !== item.key))}
                >
                  移除
                </button>
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="text-ui text-ink-3">从搜索结果或底部播放栏加入歌曲。</p>
      )}
    </section>
  )
}

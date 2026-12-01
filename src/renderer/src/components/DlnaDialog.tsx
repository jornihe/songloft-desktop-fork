import { useEffect, useMemo, useRef, useState } from 'react'
import { neteaseErrorMessage, neteaseSongId, playNeteaseOnSpeaker } from '@/api/netease'
import { useAuth } from '@/state/useAuth'
import { usePlayer } from '@/state/usePlayer'
import { toast } from '@/state/useToasts'

import { Icon } from './ui/Icon'
import { useCloseOnSurfaceChange } from '@/state/useSurfaceClose'
import { useDlna } from '@/state/dlna'

/** 列表里每一行（本机 / 每台设备）共用的排版：两行字 + 右侧的当前出口标记 */
const ROW =
  'flex h-[52px] w-full flex-none items-center gap-2.5 rounded-md px-1.5 text-left transition-colors duration-150'

const BOX = 'bg-surface border-line flex w-[300px] flex-col rounded-menu border px-3.5 pb-3 pt-3.5'

export function DlnaDialog({ inline = false }: { inline?: boolean }): React.JSX.Element | null {
  const open = useDlna((s) => s.dialogOpen)
  const devices = useDlna((s) => s.devices)
  const discovering = useDlna((s) => s.discovering)
  const busy = useDlna((s) => s.busy)
  const error = useDlna((s) => s.error)
  const casting = useDlna((s) => s.casting)
  const activeDevice = useDlna((s) => s.activeDevice)
  /** 真正投放出去过没有（false = 只选了设备，用户还没按播放） */
  const started = useDlna((s) => s.status?.active === true)
  const close = useDlna((s) => s.closeDialog)
  const refresh = useDlna((s) => s.loadDevices)
  const castTo = useDlna((s) => s.castTo)
  const disconnect = useDlna((s) => s.disconnect)
  const client = useAuth((s) => s.client)
  const currentSong = usePlayer((s) => s.currentSong())
  const [directBusy, setDirectBusy] = useState(false)
  const canDirectPlay = client && currentSong && neteaseSongId(currentSong) !== undefined

  /**
   * 当前出口**置顶**：投送中那台设备排到设备列表的最前面。
   *
   * ★ 「声音现在从哪儿出」只由这一行的位置 + 高亮表达。列表里没有它（刚重新搜索过 /
   *   这台刚从网上掉了）时，把手头这个对象补到最前面，免得「正在投送」的那一台凭空消失。
   */
  const ordered = useMemo(() => {
    if (!casting || !activeDevice) return devices
    const index = devices.findIndex((item) => item.id === activeDevice.id)
    if (index === 0) return devices
    if (index < 0) return [activeDevice, ...devices]
    return [devices[index], ...devices.slice(0, index), ...devices.slice(index + 1)]
  }, [casting, activeDevice, devices])

  const ref = useRef<HTMLDivElement>(null)
  useCloseOnSurfaceChange(() => {
    if (open) close()
  })
  useEffect(() => {
    if (!open) return
    const key = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') close()
    }
    const onOutside = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element) || ref.current?.contains(target)) return
      if (target.closest('[data-cast-toggle]')) return
      close()
    }
    if (!inline) document.addEventListener('pointerdown', onOutside)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', onOutside)
      document.removeEventListener('keydown', key)
    }
  }, [open, close, inline])

  if (!open) return null

  /**
   * 切回本机播放。先关框再交接：`disconnect` 会把底栏、音量、进度一次性复位
   * （见 state/dlna 的 endCasting），框里那些「正在由音箱播放」的字此刻已全部作废。
   */
  const playOnLocal = (): void => {
    close()
    if (casting) void disconnect()
  }

  /** 「本机播放」与设备行共用的右侧当前出口标记 */
  const directPlay = async (): Promise<void> => {
    if (!canDirectPlay || directBusy) return
    setDirectBusy(true)
    try {
      if (casting) await disconnect()
      const result = await playNeteaseOnSpeaker(client, currentSong)
      if (!result.accepted) throw new Error('音箱未接受播放')
      if (usePlayer.getState().currentSong()?.id === currentSong.id) usePlayer.getState().pause()
      toast(result.speaker ? '已直推到 ' + result.speaker : '已发送到音箱', 'success')
      close()
    } catch (error) {
      toast(neteaseErrorMessage(error, '音箱播放失败，请稍后重试'), 'error')
    } finally {
      setDirectBusy(false)
    }
  }

  const currentMark = <span className="text-ui text-accent flex-none">当前输出</span>

  return (
    <div
      ref={ref}
      className={inline ? BOX : `${BOX} max-h-[calc(100dvh-110px)] shadow-pop`}
      role="dialog"
      aria-labelledby="dlna-title"
    >
      <div className="items-center flex gap-2">
        <b id="dlna-title" className="flex-1 text-title font-bold text-ink tracking-[.2px]">
          投送到音箱
        </b>
        <button
          className="grid h-5.5 w-5.5 place-items-center rounded-ctl text-ink-3 duration-150 transition-all hover:bg-surface-2 hover:text-ink [&_.icon]:h-[13px] [&_.icon]:w-[13px]"
          type="button"
          aria-label="关闭"
          onClick={close}
        >
          <Icon name="i-close" />
        </button>
      </div>

      <div className="mt-2.5 flex h-[234px] min-h-0 flex-col gap-2.5">
        {/*
            有设备列表时才把错误单独摆一行（比如「投送失败」）：列表为空时错误就在
            空态里说，否则会出现「红字 + 标题：没有找到可投送的音箱」自相矛盾的两条。
          */}
        {error && ordered.length > 0 ? (
          <div className="text-danger text-ui leading-[1.4]" role="alert">
            {error}
          </div>
        ) : null}

        {/*
            ★ 本机播放**不进可滚动的设备列表**：它是「什么音箱都没搜到」时唯一还能选的
              一项，跟着列表一起被滚走没有道理。
            ★ 文案**不随投送状态变**：「现在声音在谁那儿」由设备列表第一行（置顶 + 高亮）
              表达，这里再说一遍只会让两处抢同一件事。
          */}
        <button
          type="button"
          className={`${ROW} hover:bg-surface-2${!casting ? ' bg-accent/12' : ''}`}
          onClick={playOnLocal}
        >
          <Icon
            name="i-monitor"
            className={`h-5 w-5 flex-none ${casting ? 'text-ink-3' : 'text-accent'}`}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-title text-ink">本机播放</span>
            <span className="block text-ui text-ink-3">这台电脑的声音输出</span>
          </span>
          {casting ? null : currentMark}
        </button>

        {/* 上面是本机、下面是局域网里找到的音箱：一条细线，两半各是各的 */}
        <div className="border-line border-t" />

        <div className="-mx-1.5 min-h-0 flex-1 overflow-y-auto px-1.5">
          {canDirectPlay ? (
            <button
              type="button"
              className={`${ROW} hover:bg-surface-2`}
              disabled={busy || directBusy}
              onClick={() => void directPlay()}
            >
              <Icon name="i-cast" className="h-5 w-5 flex-none text-accent" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-title text-ink">
                  {directBusy ? '正在发送…' : '音箱播放'}
                </span>
                <span className="block text-ui text-ink-3">通过智能音箱插件直推当前歌曲</span>
              </span>
            </button>
          ) : null}
          {ordered.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-1.5 px-5 text-center">
              <Icon name="i-cast" className="text-ink-3 h-6 w-6" />
              <div className="text-body font-semibold text-ink-2">
                {error
                  ? '拿不到设备列表'
                  : discovering
                    ? '正在搜索局域网…'
                    : '没有找到可投送的音箱'}
              </div>
              <div className="text-ui leading-[1.5] text-ink-3">
                {error ??
                  (discovering
                    ? '一轮 SSDP 大约 3 秒'
                    : '确认音箱已开机、与这台电脑在同一网段（发现是在本机做的，不是服务器）')}
              </div>
            </div>
          ) : (
            ordered.map((device) => {
              const current = casting && activeDevice?.id === device.id
              /*
               * 当前出口那一行的副标题换成**状态**（它已置顶且高亮，型号与 IP 此刻没人要看）：
               * 选中设备**不会**自动播放（这类设备收到地址就自己响、客户端按不住），
               * 所以「还得按一下播放」必须说出来，否则用户会以为投送失败了。
               * 其余行仍是「型号 · IP」—— 两台同名音箱靠 IP 才分得清。
               */
              const subtitle = current
                ? started
                  ? '正在由音箱播放（本机已静音）'
                  : '已选为输出，按播放键才开始投放'
                : [device.model, device.host].filter(Boolean).join(' · ') || 'DLNA 渲染器'
              return (
                <button
                  key={device.id}
                  type="button"
                  className={`${ROW} hover:bg-surface-2${current ? ' bg-accent/12' : ''}`}
                  disabled={busy || directBusy}
                  onClick={() => {
                    /*
                     * 已经是当前出口的那台：点它没有意义（会重新把这一首推过去，位置不变
                     * 但在放的那一首会被打断重开一次），所以只关框。换设备走另一行。
                     */
                    if (current) {
                      close()
                      return
                    }
                    void castTo(device)
                  }}
                >
                  <Icon
                    name="i-cast"
                    className={`h-5 w-5 flex-none ${current ? 'text-accent' : 'text-ink-3'}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-title text-ink">{device.name}</span>
                      {/*
                          协议标识：设备行本身不说明它是怎么连上的，一枚小标识把「这是音箱、
                          走的是 DLNA」说清楚，也给将来别的投送协议（AirPlay / Chromecast）
                          留位置。跟在名字后面而不是塞进副标题：当前出口那行的副标题被状态占着。
                        */}
                      <span className="border-line text-ink-3 flex-none rounded-ctl border px-1 py-px text-micro leading-none">
                        DLNA
                      </span>
                    </span>
                    <span className="block truncate text-ui text-ink-3">{subtitle}</span>
                  </span>
                  {current ? currentMark : null}
                </button>
              )
            })
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-none justify-end gap-1.5">
        <button
          type="button"
          className="ext-btn"
          disabled={discovering || busy}
          onClick={() => void refresh(true)}
        >
          {discovering ? '正在搜索…' : '重新搜索'}
        </button>
      </div>
    </div>
  )
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useCloseOnSurfaceChange } from '@/state/useSurfaceClose'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'
import { Tooltip } from './Tooltip'

export type SelectOption<T = number> = {
  /** 档位值：设置页的 number 档位与后端的字符串档位（转码格式/码率）共用这一份 */
  value: T
  label: string
  /** 可选的二级说明：给出时选项呈「标题 + 描述」双行（如扫描后自动创建歌单） */
  desc?: string
}

/**
 * 统一下拉组件：全项目的 <select> 都走这一个出口。
 * 触发器沿用原 .set-pane select 的度量（146px / 11px / 圆角 6 / surface-2 底），
 * 弹层对齐账号菜单 .sa-menu 的浮层视觉（surface 底 + line 边 + 8px 圆角）。
 * 弹层经 portal 挂到 body 用 fixed 定位：滚动容器（如设置页的 .set-xscroll）
 * 会裁掉 absolute 浮层，fixed + 触发器矩形定位不受任何祖先裁切。
 *
 * ★ 泛型：默认 number（设置档位），直接写服务的字符串档位用 SelectOption<string>。
 * ★ 层级阶梯：页面浮层 200 → 模态遮罩（.set-mask）250 → **模态内的浮层 260** → toast 300。
 *   放在 .set-mask 这类模态里时必须传 inModal，否则弹层会被遮罩压暗且抢不到指针事件。
 */
export function Select<T extends number | string>({
  value,
  options,
  onChange,
  label,
  inModal = false
}: {
  value: T
  options: readonly SelectOption<T>[]
  onChange: (v: T) => void
  /** 无障碍名称，传行标题 */
  label: string
  /** 触发器在模态（.set-mask）里时置 true：弹层提到遮罩之上（z-index 260） */
  inModal?: boolean
}) {
  const [open, setOpen] = useState(false)
  // 键盘高亮：打开时落在当前选中项，方向键移动、Enter 确认；鼠标 hover 同步它
  const [hi, setHi] = useState(0)
  const [pos, setPos] = useState<{ left: number; top: number; minWidth: number } | null>(null)
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const popRef = useRef<HTMLDivElement | null>(null)

  const cur = options.find((o) => o.value === value) ?? options[0]

  // 矩形与视口按缩放后的像素测量，portal 的 fixed 样式按布局像素设置。
  const place = useCallback(() => {
    const b = btnRef.current?.getBoundingClientRect()
    const popup = popRef.current
    if (!b || !popup) return
    const zoom = popup.currentCSSZoom
    const { width, height } = popup.getBoundingClientRect()
    const gap = 4 * zoom
    const margin = 8
    const below = window.innerHeight - b.bottom - margin - gap
    const above = b.top - margin - gap
    const top = height > below && above > below ? b.top - height - gap : b.bottom + gap
    setPos({
      left:
        Math.max(margin, Math.min(b.left, window.innerWidth - Math.max(b.width, width) - margin)) /
        zoom,
      top: Math.max(margin, Math.min(top, window.innerHeight - height - margin)) / zoom,
      minWidth: b.width / zoom
    })
  }, [])

  useLayoutEffect(() => {
    if (open) place()
  }, [open, place])

  // 弹层 portal 到 body，切面后不跟着隐藏 —— 主动收起
  useCloseOnSurfaceChange(() => setOpen(false))

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!btnRef.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
        btnRef.current?.focus()
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setHi((i) => {
          const n = options.length
          return e.key === 'ArrowDown' ? (i + 1) % n : (i - 1 + n) % n
        })
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        const o = options[hi]
        if (o) {
          onChange(o.value)
          setOpen(false)
          btnRef.current?.focus()
        }
      } else if (e.key === 'Tab') {
        setOpen(false)
      }
    }
    // 高倍率下按钮获得焦点也可能滚动窗口，重新定位才不会刚展开就被收起。
    const onScroll = (e: Event) => {
      const target = e.target
      const button = btnRef.current
      if (!button || !(target instanceof HTMLElement) || !target.contains(button)) return
      const anchor = button.getBoundingClientRect()
      const viewport = target.getBoundingClientRect()
      if (
        anchor.bottom <= Math.max(0, viewport.top) ||
        anchor.top >= Math.min(window.innerHeight, viewport.bottom) ||
        anchor.right <= Math.max(0, viewport.left) ||
        anchor.left >= Math.min(window.innerWidth, viewport.right)
      ) {
        setOpen(false)
      } else {
        place()
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', place)
    }
  }, [open, hi, options, onChange, place])

  const toggle = () => {
    if (!open)
      setHi(
        Math.max(
          0,
          options.findIndex((o) => o.value === value)
        )
      )
    setOpen((v) => !v)
  }

  const pick = (o: SelectOption<T>) => {
    onChange(o.value)
    setOpen(false)
    btnRef.current?.focus()
  }

  return (
    <>
      <Tooltip content={label}>
        <button
          ref={btnRef}
          type="button"
          className={`sel-btn${open ? ' open' : ''}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={label}
          onClick={toggle}
        >
          <span className="sel-lb">{cur?.label}</span>
          <Icon name="i-chev-down" className="sel-chev h-3 w-3" />
        </button>
      </Tooltip>
      {open &&
        createPortal(
          <div
            ref={popRef}
            className={`sel-pop${inModal ? ' in-modal' : ''}`}
            role="listbox"
            aria-label={label}
            style={
              pos
                ? { left: pos.left, top: pos.top, minWidth: pos.minWidth }
                : { visibility: 'hidden' }
            }
          >
            {options.map((o, i) => (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={o.value === value}
                className={`sel-opt${o.value === value ? ' on' : ''}${i === hi ? ' hi' : ''}`}
                onMouseEnter={() => setHi(i)}
                onClick={() => pick(o)}
              >
                {/* 勾占固定一格（未选中隐藏），双行选项里标题左缘才能对齐 */}
                <Icon name="i-check" className="sel-ck h-[11px] w-[11px]" />
                <span className="sel-tx">
                  <span className="sel-lb">{o.label}</span>
                  {o.desc ? <span className="sel-ds">{o.desc}</span> : null}
                </span>
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  )
}

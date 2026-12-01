import { useLayoutEffect, useRef, type RefObject } from 'react'
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react'
import type { Song } from '@shared/types'
import { isUserPlaylist } from '@shared/playlist'
import { neteaseErrorMessage, prepareNeteaseTrack, type NeteaseTrack } from '@/api/netease'
import { useAuth } from '@/state/useAuth'
import { usePlayer } from '@/state/usePlayer'
import { enqueueRemote } from '@/state/remotePlayback'
import { usePlaylists } from '@/state/usePlaylists'
import { toast } from '@/state/useToasts'
import { useUi } from '@/state/useUi'
import { currentZoom } from '@/lib/use-free-drag'
import { RMI } from '@/lib/wbui'
import { Icon } from './ui/Icon'

export type TrackAddSource =
  Song | { track: NeteaseTrack; stored?: Song; quality?: { format: string; bitrate?: number } }

async function addToPlaylist(id: number, name: string, source: TrackAddSource): Promise<void> {
  const client = useAuth.getState().client
  if (!client) return
  try {
    const song =
      'track' in source
        ? (source.stored ??
          (await prepareNeteaseTrack(client, source.track, AbortSignal.timeout(15_000))))
        : source
    if (client !== useAuth.getState().client) return
    const result = await usePlaylists.getState().addSongs(id, [song.id])
    toast(
      result.added ? '已加入「' + name + '」' : '这首歌已在「' + name + '」中',
      result.added ? 'success' : 'info'
    )
  } catch (error) {
    toast(neteaseErrorMessage(error, '加入歌单失败，请重试'), 'error')
  }
}

function TrackAddMenu({
  source,
  close,
  trigger
}: {
  source: TrackAddSource
  close: () => void
  trigger: RefObject<HTMLButtonElement | null>
}) {
  const content = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const anchor = trigger.current
    const panel = content.current?.parentElement
    if (!anchor || !panel) return

    const place = (): void => {
      // 客户端通过 html 的 CSS zoom 缩放。DOMRect 是缩放后的坐标，fixed 的位置要换回布局像素。
      const zoom = currentZoom()
      const gutter = 8 * zoom
      const button = anchor.getBoundingClientRect()
      const { width, height } = panel.getBoundingClientRect()
      const above = button.top - height - gutter
      const left = Math.max(
        gutter,
        Math.min(button.right - width, window.innerWidth - width - gutter)
      )
      const top = Math.max(
        gutter,
        Math.min(
          above >= gutter ? above : button.bottom + gutter,
          window.innerHeight - height - gutter
        )
      )
      panel.style.left = left / zoom + 'px'
      panel.style.top = top / zoom + 'px'
      panel.style.visibility = 'visible'
    }
    place()
    window.addEventListener('resize', place)
    document.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
    }
  }, [trigger])
  const currentId = useUi((s) => {
    const route = s.nativeRoute.name === 'search' ? s.history[0] : s.nativeRoute
    return route?.name === 'playlist' ? route.id : undefined
  })
  const playingId = usePlayer((s) =>
    s.context?.type === 'playlist' ? Number(s.context.key) : undefined
  )
  const playlist = usePlaylists((s) => s.playlists.find((p) => p.id === (currentId ?? playingId)))
  const canAddToPlaylist = playlist && isUserPlaylist(playlist)

  return (
    <div ref={content}>
      <button
        type="button"
        className={RMI}
        onClick={() => {
          if ('track' in source)
            enqueueRemote(source.track, {
              ...source.quality,
              libraryId: source.stored?.id
            })
          else enqueueRemote(source)
          close()
        }}
      >
        <Icon name="i-queue" />
        加入远程播放队列
      </button>
      <button
        type="button"
        className={RMI}
        disabled={!canAddToPlaylist}
        onClick={() => {
          if (canAddToPlaylist) {
            close()
            void addToPlaylist(playlist.id, playlist.name, source)
          }
        }}
      >
        <Icon name="i-list-add" />
        <span className="min-w-0">
          <span className="block">加入当前歌单</span>
          <small className="block max-w-40 truncate text-label text-ink-2" title={playlist?.name}>
            {canAddToPlaylist ? playlist.name : '请先打开一张歌单'}
          </small>
        </span>
      </button>
    </div>
  )
}

export function AddTrackButton({
  source,
  className
}: {
  source: TrackAddSource
  className: string
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <Popover className="flex shrink-0" onClick={(event) => event.stopPropagation()}>
      <PopoverButton
        ref={trigger}
        type="button"
        className={className}
        aria-label="添加歌曲"
        title="添加歌曲"
      >
        <Icon name="i-plus" />
      </PopoverButton>
      <PopoverPanel portal className="track-add-panel" aria-label="添加到">
        {({ close }) => <TrackAddMenu source={source} close={close} trigger={trigger} />}
      </PopoverPanel>
    </Popover>
  )
}

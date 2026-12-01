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

function TrackAddMenu({ source, close }: { source: TrackAddSource; close: () => void }) {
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
    <>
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
    </>
  )
}

export function AddTrackButton({
  source,
  className
}: {
  source: TrackAddSource
  className: string
}) {
  return (
    <Popover className="flex shrink-0" onClick={(event) => event.stopPropagation()}>
      <PopoverButton type="button" className={className} aria-label="添加歌曲" title="添加歌曲">
        <Icon name="i-plus" />
      </PopoverButton>
      <PopoverPanel
        anchor={{ to: 'top end', gap: 6, padding: 8 }}
        className="track-add-panel"
        aria-label="添加到"
      >
        {({ close }) => <TrackAddMenu source={source} close={close} />}
      </PopoverPanel>
    </Popover>
  )
}

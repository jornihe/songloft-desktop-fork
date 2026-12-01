import { useEffect, useRef, useState } from 'react'
import { getSourceRoamSongs, musicSourceError } from '@/api/music-source'
import type { MusicSourceChoice } from '@/lib/use-music-sources'
import { useSongRows } from '@/lib/use-song-rows'
import { useAuth } from '@/state/useAuth'
import { usePlayer } from '@/state/usePlayer'
import { usePlaylists } from '@/state/usePlaylists'
import { toast } from '@/state/useToasts'
import type { Song } from '@shared/types'
import { LibraryList } from './LibraryCore'
import { MusicSourceSelect } from './MusicSourceSelect'
import { Icon } from './ui/Icon'
import { PageHeading } from './ui/PageHeading'

const EMPTY: Song[] = []

export function RoamPane({
  active,
  musicSources
}: {
  active: boolean
  musicSources: MusicSourceChoice
}) {
  const client = useAuth((state) => state.client)
  const source = musicSources.source
  const queue = usePlayer((state) =>
    state.context?.type === 'roam' && state.context.key === source?.entryPath ? state.queue : EMPTY
  )
  const current = usePlayer((state) => state.currentSong()?.id)
  const playing = usePlayer((state) => state.playing)
  const favoriteIds = usePlaylists((state) => state.favoriteIds)
  const request = useRef<AbortController | null>(null)
  const [loading, setLoading] = useState(false)
  const rows = useSongRows(queue)

  useEffect(() => () => request.current?.abort(), [active, client, source])

  const start = async () => {
    if (!active || !client || !source?.roam || request.current) return
    const currentPlayer = usePlayer.getState()
    const currentId = currentPlayer.currentSong()?.id
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    const loadBatch = async (previous: Song[], signal: AbortSignal) => {
      try {
        signal.throwIfAborted()
        if (useAuth.getState().client !== client) return []
        return await getSourceRoamSongs(client, source, previous, signal)
      } catch (error) {
        signal.throwIfAborted()
        throw new Error(musicSourceError(error, source, '暂时无法获取漫游歌曲，请重试'), {
          cause: error
        })
      }
    }
    try {
      const songs = await loadBatch([], controller.signal)
      if (controller.signal.aborted || useAuth.getState().client !== client) return
      const player = usePlayer.getState()
      if (player.context !== currentPlayer.context || player.currentSong()?.id !== currentId) return
      if (!songs.length) {
        toast('当前音源暂无可播放的漫游歌曲', 'info')
        return
      }
      void player.playSongs(songs, 0, { type: 'roam', key: source.entryPath }, loadBatch)
    } catch (error) {
      if (!controller.signal.aborted)
        toast(error instanceof Error ? error.message : '漫游暂不可用，请重试', 'error')
    } finally {
      request.current = null
      setLoading(false)
    }
  }

  const primaryAction = queue.length && !playing ? '继续播放' : '开始漫游'
  const unavailable = source
    ? '当前音源未提供漫游'
    : musicSources.sources.length
      ? '选择支持漫游的在线音源'
      : '启用支持漫游的音源插件后即可使用'

  return (
    <section className="content on min-h-full gap-3.5" data-pane="roam">
      <PageHeading
        title="漫游"
        subtitle={source?.name}
        actions={
          <>
            <MusicSourceSelect {...musicSources} />
            {source?.roam && (!rows.length || !playing) ? (
              <button
                type="button"
                className="btn-solid"
                disabled={loading}
                onClick={() => {
                  if (queue.length) void usePlayer.getState().toggle()
                  else void start()
                }}
              >
                <Icon name="i-play" />
                {loading ? '正在准备…' : primaryAction}
              </button>
            ) : null}
          </>
        }
      />
      {!source?.roam ? (
        <p className="text-ui text-ink-3">{unavailable}</p>
      ) : rows.length ? (
        <LibraryList
          flow
          songs={rows}
          view="list"
          current={current == null ? null : String(current)}
          selected={null}
          withSrc
          withAct
          favs={new Set(Array.from(favoriteIds, String))}
          locLabel="服务器"
          onSelect={() => {}}
          onPlay={(id) => {
            const index = queue.findIndex((song) => String(song.id) === id)
            if (index >= 0) void usePlayer.getState().jumpTo(index)
          }}
          onFav={(id) => {
            void usePlaylists
              .getState()
              .setFavorite(Number(id), !favoriteIds.has(Number(id)))
              .catch(() => toast('收藏失败', 'error'))
          }}
          addSource={(id) => queue.find((song) => String(song.id) === id)}
        />
      ) : null}
    </section>
  )
}

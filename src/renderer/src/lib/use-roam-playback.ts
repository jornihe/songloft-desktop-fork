import { useEffect, useRef, useState } from 'react'
import { getSourceRoamSongs, musicSourceError } from '@/api/music-source'
import { useAuth } from '@/state/useAuth'
import { usePlayer } from '@/state/usePlayer'
import { toast } from '@/state/useToasts'
import { useUi } from '@/state/useUi'
import type { PlaybackContext, Song } from '@shared/types'
import type { MusicSourceChoice } from './use-music-sources'

export function useRoamPlayback({ source, sources }: MusicSourceChoice) {
  const client = useAuth((state) => state.client)
  const sourceId = source?.entryPath
  const supportsRoam = source?.roam
  const request = useRef<AbortController | null>(null)
  const session = useRef<PlaybackContext | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => () => request.current?.abort(), [client, sourceId, supportsRoam])

  const start = async () => {
    if (!client || request.current) return
    if (!source?.roam) {
      toast(
        sources.some((entry) => entry.roam)
          ? '请在首页选择支持漫游的在线音源'
          : '启用支持漫游的音源插件后即可使用',
        'info'
      )
      return
    }

    const initial = usePlayer.getState()
    const ui = useUi.getState()
    if (
      session.current &&
      initial.context === session.current &&
      initial.context.key === source.entryPath &&
      initial.currentSong()
    ) {
      ui.setFullPlayer(true)
      if (!initial.playing) await initial.toggle()
      return
    }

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
      const currentUi = useUi.getState()
      if (
        player.context !== initial.context ||
        player.cursor !== initial.cursor ||
        currentUi.nativeRoute !== ui.nativeRoute ||
        currentUi.surface !== ui.surface ||
        currentUi.windowForm !== ui.windowForm ||
        currentUi.fullPlayer !== ui.fullPlayer
      )
        return
      if (!songs.length) {
        toast('当前音源暂无可播放的漫游歌曲', 'info')
        return
      }
      const context = { type: 'roam', key: source.entryPath } as const
      session.current = context
      const playback = player.playSongs(songs, 0, context, loadBatch)
      currentUi.setFullPlayer(true)
      await playback
    } catch (error) {
      if (!controller.signal.aborted)
        toast(error instanceof Error ? error.message : '漫游暂不可用，请重试', 'error')
    } finally {
      request.current = null
      setLoading(false)
    }
  }

  return { start, loading }
}

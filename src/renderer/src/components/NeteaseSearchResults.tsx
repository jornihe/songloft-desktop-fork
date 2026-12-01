import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '@/api/client'
import {
  neteaseErrorMessage,
  prepareNeteaseTrack,
  searchNetease,
  type NeteaseTrack
} from '@/api/netease'
import { formatDuration } from '@/lib/format'
import { usePlayer } from '@/state/usePlayer'
import { toast } from '@/state/useToasts'

export function NeteaseSearchResults({ client, query }: { client: ApiClient; query: string }) {
  const [songs, setSongs] = useState<NeteaseTrack[] | null>(null)
  const [error, setError] = useState('')
  const [preparing, setPreparing] = useState<number | null>(null)
  const playback = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    if (query.length > 100) {
      setError('网易云搜索关键词最多 100 字')
      return
    }
    setSongs(null)
    setError('')
    setPreparing(null)
    void searchNetease(client, query, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setSongs(result)
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setError(neteaseErrorMessage(cause, '网易云搜索失败，请重试'))
      })
    return () => {
      controller.abort()
      playback.current?.abort()
      playback.current = null
    }
  }, [client, query])

  const play = async (track: NeteaseTrack) => {
    if (playback.current) return
    const controller = new AbortController()
    playback.current = controller
    setPreparing(track.id)
    try {
      const song = await prepareNeteaseTrack(client, track, controller.signal)
      if (controller.signal.aborted) return
      await usePlayer.getState().playSongs([song], 0, { type: 'search', key: query })
    } catch (cause: unknown) {
      if (!controller.signal.aborted) toast(neteaseErrorMessage(cause, '网易云歌曲暂时无法播放'))
    } finally {
      if (playback.current === controller) {
        playback.current = null
        setPreparing(null)
      }
    }
  }

  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label="网易云音乐">
      <h2 className="text-ink text-body font-semibold">
        网易云音乐{songs?.length ? ' · ' + songs.length : ''}
      </h2>
      {error || !songs?.length ? (
        <p className="text-ink-3 text-label" aria-live="polite">
          {error || (songs === null ? '正在搜索…' : '没有找到相关歌曲')}
        </p>
      ) : (
        <ul className="min-w-0">
          {songs.map((track) => {
            const details = [track.artist, track.album].filter(Boolean).join(' · ')
            return (
              <li
                key={track.id}
                className="flex min-w-0 items-center gap-3 border-b border-line py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-ink text-ui" title={track.title}>
                    {track.title}
                  </div>
                  <div className="truncate text-ink-3 text-label" title={details}>
                    {details}
                  </div>
                </div>
                <span className="text-ink-3 text-label">{formatDuration(track.duration)}</span>
                <button
                  className="btn-solid shrink-0"
                  type="button"
                  disabled={preparing !== null}
                  aria-label={'播放 ' + track.title}
                  onClick={() => void play(track)}
                >
                  {preparing === track.id ? '准备中…' : '播放'}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

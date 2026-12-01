import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '@/api/client'
import {
  neteaseErrorMessage,
  playNeteaseOnSpeaker,
  prepareNeteaseTrack,
  searchNetease,
  type NeteasePlaybackTarget,
  type NeteaseTrack
} from '@/api/netease'
import { formatDuration } from '@/lib/format'
import { usePlayer } from '@/state/usePlayer'
import { toast } from '@/state/useToasts'

const PLAY_ACTIONS = [
  { target: 'player', label: '本地播放', className: 'btn-solid' },
  { target: 'speaker', label: '音箱播放', className: 'btn-soft' }
] as const

export function NeteaseSearchResults({ client, query }: { client: ApiClient; query: string }) {
  const [songs, setSongs] = useState<NeteaseTrack[] | null>(null)
  const [error, setError] = useState('')
  const [preparing, setPreparing] = useState<{ id: number; target: NeteasePlaybackTarget } | null>(
    null
  )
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

  const play = async (track: NeteaseTrack, target: NeteasePlaybackTarget) => {
    if (playback.current) return
    const controller = new AbortController()
    playback.current = controller
    setPreparing({ id: track.id, target })
    try {
      if (target === 'speaker') {
        const { speaker, currentSong } = await playNeteaseOnSpeaker(
          client,
          track,
          controller.signal
        )
        if (!controller.signal.aborted) {
          toast(
            (speaker || '音箱') + '正在播放《' + (currentSong?.title || track.title) + '》',
            'success'
          )
        }
        return
      }
      const song = await prepareNeteaseTrack(client, track, controller.signal)
      if (controller.signal.aborted) return
      await usePlayer.getState().playSongs([song], 0, { type: 'search', key: query })
    } catch (cause: unknown) {
      if (!controller.signal.aborted) {
        const fallback =
          target === 'speaker' ? '音箱播放失败，请稍后重试' : '网易云歌曲暂时无法播放'
        toast(neteaseErrorMessage(cause, fallback), 'error')
      }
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
                <div className="flex shrink-0 gap-2">
                  {PLAY_ACTIONS.map(({ target, label, className }) => (
                    <button
                      key={target}
                      className={
                        className + ' min-w-20 justify-center whitespace-nowrap disabled:opacity-60'
                      }
                      type="button"
                      disabled={preparing !== null}
                      aria-label={label + ' ' + track.title}
                      onClick={() => void play(track, target)}
                    >
                      {preparing?.id === track.id && preparing.target === target
                        ? '准备中…'
                        : label}
                    </button>
                  ))}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

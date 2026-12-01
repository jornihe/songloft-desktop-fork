import { useMemo } from 'react'
import { rowAddedAt } from '@/lib/song-row'
import { useSongRows } from '@/lib/use-song-rows'
import type { TimedSong } from '@/lib/use-today-playback'
import { usePlayer } from '@/state/usePlayer'
import { LibraryList } from './LibraryCore'

export function TodayPlaybackPane({ tracks, loading }: { tracks: TimedSong[]; loading: boolean }) {
  const current = usePlayer((s) => s.currentSong()?.id)
  const songs = useMemo(() => tracks.map((entry) => entry.song), [tracks])
  const songRows = useSongRows(songs)
  const rows = songRows.map((row, index) => ({
    ...row,
    pt: rowAddedAt(new Date(tracks[index].time).toISOString()),
    sourceLabel: songs[index].id < 0 ? '本地' : row.sourceLabel
  }))
  return (
    <section className="content on min-h-full" data-pane="today-playback">
      <div className="vhead">
        <div>
          <h1 className="vh-title text-head font-bold text-ink">今日播放</h1>
          <p className="vh-sub">{loading ? '正在读取…' : `今天听过 ${rows.length} 首`}</p>
        </div>
      </div>
      {rows.length ? (
        <LibraryList
          flow
          songs={rows}
          view="list"
          current={current == null ? null : String(current)}
          selected={null}
          withTime
          withSrc
          locLabel="服务器"
          onSelect={() => {}}
          onPlay={(id) => {
            const index = songs.findIndex((song) => String(song.id) === id)
            if (index >= 0) void usePlayer.getState().playSongs(songs, index)
          }}
        />
      ) : !loading ? (
        <p className="text-ui text-ink-3">今天还没有播放记录。</p>
      ) : null}
    </section>
  )
}

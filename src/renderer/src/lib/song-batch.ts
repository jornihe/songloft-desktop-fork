import { supportsSongPagingAndBatch } from '@shared/compat'
import type { Song } from '@shared/types'
import type { ApiClient } from '@/api/client'
import { getSong, getSongsBatch, SONG_BATCH_LIMIT } from '@/api/endpoints'
import { mapLimit } from './concurrency'

/** 旧服务端逐首读取时给首页和曲库留出并发余量。 */
export const QUEUE_RESTORE_CONCURRENCY = 4

export interface SongReaderOptions<T> {
  fetchSong: (id: number) => Promise<T | null>
  fetchSongs?: (ids: number[]) => Promise<ReadonlyMap<number, T>>
  canBatch?: () => boolean
  isActive: () => boolean
}

export function queueSongSource(
  client: ApiClient,
  getVersion: () => string | null,
  isActive: () => boolean
): SongReaderOptions<Song> {
  return {
    isActive,
    fetchSong: (id) => getSong(client, id),
    // 启动时 /version 可能比首批更晚返回，后面批次可直接切到新接口。
    canBatch: () => supportsSongPagingAndBatch(getVersion()),
    // 队列也显示网易云来源、码率等元数据，playback 精简视图不含这些字段。
    fetchSongs: (ids) => getSongsBatch(client, ids, { view: 'full' })
  }
}

/**
 * 恢复队列和插件点歌共用。调用方按原下标定位当前曲，缺失项必须保留空位；
 * 同一首歌出现多次时也给每个位置独立的对象，延续逐首读取的行为。
 */
export function createSongReader<T extends object>(source: SongReaderOptions<T>) {
  const { fetchSong, isActive } = source
  // 一次恢复中批量接口失败只回退一次，下一次操作仍有机会重试。
  let fetchSongs = source.fetchSongs
  return async (ids: number[]): Promise<(T | null)[]> => {
    const result: (T | null)[] = []
    for (let from = 0; from < ids.length; from += SONG_BATCH_LIMIT) {
      if (!isActive()) return []
      const slice = ids.slice(from, from + SONG_BATCH_LIMIT)
      if (fetchSongs && (source.canBatch?.() ?? true)) {
        const found = await fetchSongs(slice).catch(() => null)
        if (!isActive()) return []
        if (found) {
          for (const id of slice) {
            const song = found.get(id)
            result.push(song ? { ...song } : null)
          }
          continue
        }
        fetchSongs = undefined
      }
      const rows = await mapLimit(slice, QUEUE_RESTORE_CONCURRENCY, async (id) => {
        if (!isActive() || id <= 0) return null
        return fetchSong(id).catch(() => null)
      })
      if (!isActive()) return []
      result.push(...rows)
    }
    return result
  }
}

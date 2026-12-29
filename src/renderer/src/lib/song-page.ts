import { supportsSongPagingAndBatch } from '@shared/compat'
import type { Song, SongQuery } from '@shared/types'
import { ApiError, type ApiClient } from '@/api/client'
import { getSongs, songsTotal } from '@/api/endpoints'
import type { PageContinuation } from './list-prefetch'

/**
 * 游标只适用于按加入时间排序的 /songs。旧版、版本未知、非首屏没有续页游标时
 * 都按已加载条数取下一页；分面和多署名歌手合并后的本地切片不经过这里。
 */
export async function getLibraryPage(
  client: ApiClient,
  version: string | null,
  query: SongQuery,
  offset: number,
  limit: number,
  previous: PageContinuation
): Promise<PageContinuation & { items: Song[] }> {
  const after = offset === 0 ? '' : previous.nextCursor
  if (after != null && query.sort === 'added_at' && supportsSongPagingAndBatch(version)) {
    try {
      const page = await getSongs(client, {
        ...query,
        limit,
        offset: undefined,
        after,
        include_total: after === ''
      })
      const loaded = offset + page.songs.length
      if (page.has_more === false) return { items: page.songs, total: loaded }
      if (page.has_more === true && page.next_cursor && page.next_cursor !== after) {
        // 后续页省略 total，保留首屏总数。若期间有新增，也要让哨兵继续出现。
        return {
          items: page.songs,
          total: Math.max(page.total ?? previous.total, loaded + 1),
          nextCursor: page.next_cursor
        }
      }
      // 部分旧代理会忽略 after。首屏仍可复用，续页则可能重复第一页，必须按 offset 重取。
      if (offset === 0 && page.total != null && page.total >= loaded && !page.has_more) {
        return { items: page.songs, total: page.total }
      }
    } catch (error) {
      // 仅在服务端拒绝游标参数时改用旧接口，网络或授权问题交给原有重试流程。
      if (!(error instanceof ApiError) || ![400, 422].includes(error.status)) throw error
    }
  }
  const page = await getSongs(client, {
    ...query,
    offset,
    limit,
    after: undefined,
    include_total: undefined
  })
  return {
    items: page.songs,
    total: page.total ?? offset + songsTotal(page)
  }
}

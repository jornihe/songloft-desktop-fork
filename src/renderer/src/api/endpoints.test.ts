/**
 * songQuery 的序列化契约单测。
 *
 * 重点钉住 **type 的多值组合**：后端 `/songs` 的 type 参数支持
 * `local、remote、radio 的逗号分隔组合`（swagger 明文），曲库「服务器 · 全部」
 * 档靠 `local,remote` 排掉电台 —— 序列化错了这一档就会混进电台或漏掉一半曲库。
 */

import { describe, expect, it } from 'vitest'

import type { ApiClient } from './client'
import {
  getAllPlaylistSongs,
  getArtistSongs,
  getSongsBatch,
  songQuery,
  songsTotal
} from './endpoints'

describe('songQuery', () => {
  it('type 数组 → 逗号组合透传', () => {
    expect(songQuery({ type: ['local', 'remote'] }).type).toBe('local,remote')
  })

  it('type 单值原样透传', () => {
    expect(songQuery({ type: 'radio' }).type).toBe('radio')
  })

  it("type 为 'all' 或缺省时不带 type 参数（后端视为全部类型）", () => {
    expect(songQuery({ type: 'all' }).type).toBeUndefined()
    expect(songQuery({}).type).toBeUndefined()
  })

  it('type 为空数组时同样不带 type 参数', () => {
    expect(songQuery({ type: [] }).type).toBeUndefined()
  })

  it('其余查询字段照常透传', () => {
    const q = songQuery({
      keyword: '夜航',
      sort: 'title',
      order: 'asc',
      limit: 30,
      offset: 60,
      exclude_playlist_labels: 'none'
    })
    expect(q).toMatchObject({
      keyword: '夜航',
      sort: 'title',
      order: 'asc',
      limit: 30,
      offset: 60,
      exclude_playlist_labels: 'none'
    })
  })

  it("'none' 的 exclude_playlist_labels 有语义，不能被 truthy 判断吞掉", () => {
    expect(songQuery({ exclude_playlist_labels: 'none' }).exclude_playlist_labels).toBe('none')
  })

  it('游标分页：空 after（第一页）与 include_total 都不能被 truthy 判断吞掉', () => {
    expect(songQuery({ after: '', include_total: true })).toMatchObject({
      after: '',
      include_total: 'true'
    })
    expect(songQuery({ after: '2026-12-01T10:00:00Z,17' }).after).toBe('2026-12-01T10:00:00Z,17')
    expect(songQuery({ include_total: false }).include_total).toBe('false')
    expect(songQuery({}).after).toBeUndefined()
    expect(songQuery({ after: '', offset: 0 })).not.toHaveProperty('offset')
    expect(songQuery({}).include_total).toBeUndefined()
  })
})

describe('getAllPlaylistSongs', () => {
  it('按 offset 续页，直到取够 total（946 首 = 500 + 446）', async () => {
    const calls: Array<Record<string, unknown>> = []
    const all = Array.from({ length: 946 }, (_, i) => ({ id: i + 1 }))
    const client = {
      request: async (_path: string, options?: { query?: Record<string, unknown> }) => {
        const q = options?.query ?? {}
        calls.push(q)
        const offset = Number(q.offset ?? 0)
        const limit = Number(q.limit ?? 200)
        return { songs: all.slice(offset, offset + limit), total: all.length }
      }
    } as unknown as ApiClient

    const songs = await getAllPlaylistSongs(client, 7)

    expect(songs.map((s) => s.id)).toEqual(all.map((s) => s.id))
    expect(calls).toHaveLength(2)
    expect(calls[0]).toMatchObject({ limit: 500, offset: 0 })
    expect(calls[1]).toMatchObject({ limit: 500, offset: 500 })
  })

  it('后端 total 报 0 但首页有歌时只取一页，不死循环', async () => {
    let count = 0
    const client = {
      request: async () => {
        count += 1
        return { songs: [{ id: 1 }], total: 0 }
      }
    } as unknown as ApiClient

    const songs = await getAllPlaylistSongs(client, 7)

    expect(songs.map((s) => s.id)).toEqual([1])
    expect(count).toBe(1)
  })

  it('服务端缩小分页时按实收条数续取，并保留排序与搜索条件', async () => {
    const calls: unknown[] = []
    const client = {
      request: async (_path: string, { query }: { query: { offset: number } }) => {
        calls.push(query)
        return { songs: [{ id: query.offset + 1 }], total: 3 }
      }
    } as unknown as ApiClient
    const options = { sort: 'position', order: 'asc', keyword: '现场' } as const
    const songs = await getAllPlaylistSongs(client, 7, options)
    expect(songs.map((s) => s.id)).toEqual([1, 2, 3])
    expect(calls).toEqual([0, 1, 2].map((offset) => ({ ...options, limit: 500, offset })))
  })

  it('歌单中途返回空页时提示重试，不把半份歌单送入播放队列', async () => {
    const client = {
      request: async (_path: string, { query }: { query: { offset: number } }) => ({
        songs: query.offset === 0 ? [{ id: 1 }] : [],
        total: 2
      })
    } as unknown as ApiClient
    await expect(getAllPlaylistSongs(client, 7)).rejects.toThrow('歌单曲目没有加载完整')
  })

  it('切换歌单后不再发起旧歌单的下一页请求', async () => {
    const controller = new AbortController()
    let count = 0
    const client = {
      request: async () => {
        count++
        controller.abort()
        return { songs: [{ id: 1 }], total: 2 }
      }
    } as unknown as ApiClient
    await expect(
      getAllPlaylistSongs(client, 7, { signal: controller.signal })
    ).rejects.toMatchObject({
      name: 'AbortError'
    })
    expect(count).toBe(1)
  })
})

describe('歌曲批量读取', () => {
  it('去重并保留有效 ID，忽略已删除歌曲和未请求的结果', async () => {
    const client = {
      request: async (path: string, options: unknown) => {
        expect(path).toBe('/songs/batch')
        expect(options).toEqual({ method: 'POST', body: { ids: [9, 2, 5], view: 'full' } })
        return { songs: { 2: { id: 2 }, 9: { id: 9 }, 12: { id: 12 } } }
      }
    } as unknown as ApiClient
    const found = await getSongsBatch(client, [9, 0, 2, 5, 2, -1], { view: 'full' })
    expect([...found.keys()]).toEqual([9, 2])
  })

  it('拒绝截断和无效响应，便于调用方回退逐首读取', async () => {
    const client = { request: async () => ({}) } as unknown as ApiClient
    await expect(getSongsBatch(client, [1])).rejects.toThrow()
    await expect(
      getSongsBatch(
        client,
        Array.from({ length: 201 }, (_, i) => i + 1)
      )
    ).rejects.toThrow()
    await expect(getSongsBatch(client, [])).resolves.toEqual(new Map())
  })
})

it('总数缺省时仅估计下界，有精确计数时沿用服务端值', () => {
  expect(songsTotal({ songs: [], has_more: true })).toBe(1)
  expect(songsTotal({ songs: [], total: 43 })).toBe(43)
})

it('艺术家合并按 offset 续页，能处理缺省总数', async () => {
  const client = {
    request: async (_: string, { query }: { query: Record<string, unknown> }) => {
      expect(query.after).toBeUndefined()
      return query.offset === 0
        ? { songs: [{ id: 1 }], has_more: true }
        : { songs: [{ id: 2 }], has_more: false }
    }
  } as unknown as ApiClient
  expect((await getArtistSongs(client, { after: 'old' }, 'Example')).map((s) => s.id)).toEqual([
    1, 2
  ])
})

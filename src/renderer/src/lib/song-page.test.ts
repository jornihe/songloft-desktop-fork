import { describe, expect, it, vi } from 'vitest'
import { ApiError, type ApiClient } from '@/api/client'
import type { SongQuery } from '@shared/types'
import { getLibraryPage } from './song-page'
import { mergePage } from './list-prefetch'

const query: SongQuery = { sort: 'added_at', order: 'desc', type: 'remote', keyword: '测试' }
const version = 'v2.13.17'
const initial = { total: 0 }
const first = { songs: [1, 2], total: 5, has_more: true, next_cursor: 'ts,2' }

function mockApi(...responses: unknown[]) {
  const request = vi.fn(async () => {
    const page = responses.shift()
    if (page instanceof Error) throw page
    return page
  })
  return { request, client: { request } as unknown as ApiClient }
}

describe('服务器曲库分页', () => {
  it('首屏显式传空游标与计数，后续页的长度不覆盖总数，刷新重取已加载范围', async () => {
    const { client, request } = mockApi(
      first,
      { songs: [3, 4], has_more: true, next_cursor: 'ts,4' },
      { songs: [5], has_more: false },
      { songs: [1, 3, 4, 5], has_more: false, total: 4 }
    )
    const a = await getLibraryPage(client, version, query, 0, 2, initial)
    const b = await getLibraryPage(client, version, query, 2, 2, a)
    const c = await getLibraryPage(client, version, query, 4, 2, b)
    const refreshed = await getLibraryPage(client, version, query, 0, 5, c)
    expect([a.total, b.total, c.total, refreshed.total]).toEqual([5, 5, 5, 4])
    expect(mergePage(a.items, b, false)).toEqual({
      items: [1, 2, 3, 4],
      total: 5,
      nextCursor: 'ts,4'
    })
    expect(request).toHaveBeenCalledTimes(4)
    for (const [i, after] of ['', 'ts,2', 'ts,4', ''].entries()) {
      expect(request).toHaveBeenNthCalledWith(
        i + 1,
        '/songs',
        expect.objectContaining({
          query: {
            ...query,
            after,
            include_total: after ? 'false' : 'true',
            limit: i === 3 ? 5 : 2
          }
        })
      )
    }
  })

  it.each(['v2.13.15', 'dev', null])('旧版或未知版本 %s 全程只用 offset', async (old) => {
    const { client, request } = mockApi({ songs: [1, 2], total: 3 }, { songs: [3], total: 3 })
    const a = await getLibraryPage(client, old, query, 0, 2, initial)
    const b = await getLibraryPage(client, old, query, 2, 2, a)
    expect(b.items).toEqual([3])
    for (const i of [0, 1]) {
      expect(request).toHaveBeenNthCalledWith(
        i + 1,
        '/songs',
        expect.objectContaining({ query: { ...query, limit: 2, offset: i * 2 } })
      )
    }
  })

  it('新服务端其他排序仍只传 offset', async () => {
    const { client, request } = mockApi({ songs: [1], total: 1 })
    await getLibraryPage(client, version, { sort: 'title' }, 0, 30, initial)
    expect(request).toHaveBeenCalledWith(
      '/songs',
      expect.objectContaining({ query: { sort: 'title', offset: 0, limit: 30 } })
    )
  })

  it('服务端忽略首屏的游标参数时，沿用返回的总数并用偏移续页', async () => {
    const { client, request } = mockApi({ songs: [1, 2], total: 3 }, { songs: [3], total: 3 })
    const a = await getLibraryPage(client, version, query, 0, 2, initial)
    const b = await getLibraryPage(client, version, query, 2, 2, a)
    expect(b.items).toEqual([3])
    expect(request).toHaveBeenNthCalledWith(
      2,
      '/songs',
      expect.objectContaining({ query: { ...query, limit: 2, offset: 2 } })
    )
  })

  it.each([
    { songs: [1, 2], total: 5 },
    { songs: [3, 4], has_more: true },
    { songs: [3, 4], has_more: true, next_cursor: 'ts,2' },
    new ApiError('不支持游标', 400, '/songs', null)
  ])('游标被忽略、缺失、停滞或被拒绝时，用当前偏移重取且之后不再尝试游标', async (bad) => {
    const { client, request } = mockApi(
      first,
      bad,
      { songs: [3, 4], total: 5 },
      { songs: [5], total: 5 }
    )
    const a = await getLibraryPage(client, version, query, 0, 2, initial)
    const b = await getLibraryPage(client, version, query, 2, 2, a)
    const c = await getLibraryPage(client, version, query, 4, 2, b)
    expect([...a.items, ...b.items, ...c.items]).toEqual([1, 2, 3, 4, 5])
    for (const i of [1, 2]) {
      expect(request).toHaveBeenNthCalledWith(
        i + 2,
        '/songs',
        expect.objectContaining({ query: { ...query, limit: 2, offset: i * 2 } })
      )
    }
  })

  it('网络错误交给原有重试，不擅自重发请求', async () => {
    const { client, request } = mockApi(new ApiError('网络错误', 0, '/songs', null))
    await expect(getLibraryPage(client, version, query, 0, 2, initial)).rejects.toThrow('网络错误')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('刷新丢弃上次续页位置，筛选参数里遗留的 offset 不能和 after 同时发送', async () => {
    const { client, request } = mockApi(first)
    await getLibraryPage(client, version, { ...query, offset: 20 }, 0, 30, {
      total: 25,
      nextCursor: 'ts,20'
    })
    expect(request).toHaveBeenCalledWith(
      '/songs',
      expect.objectContaining({ query: { ...query, after: '', include_total: 'true', limit: 30 } })
    )
  })
})

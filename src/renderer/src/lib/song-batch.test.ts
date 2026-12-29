import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '@/api/client'
import { createSongReader, queueSongSource } from './song-batch'

describe('插件点歌与队列恢复共用的按 ID 读取', () => {
  it('超过 200 首按批读取完整信息，按请求顺序保留重复项和空位', async () => {
    const batches: number[][] = []
    const client = {
      request: async (
        path: string,
        options: { method: string; body: { ids: number[]; view: string } }
      ) => {
        expect(path).toBe('/songs/batch')
        expect(options.method).toBe('POST')
        expect(options.body.view).toBe('full')
        const ids = options.body.ids
        batches.push(ids)
        const songs = Object.fromEntries(ids.filter((id) => id !== 15).map((id) => [id, { id }]))
        return { songs }
      }
    } as unknown as ApiClient
    const read = createSongReader(
      queueSongSource(
        client,
        () => 'v2.13.17',
        () => true
      )
    )
    const ids = Array.from({ length: 200 }, (_, i) => 200 - i).concat(12, 12, 43)
    const rows = await read(ids)
    expect(batches.map((ids) => ids.length)).toEqual([200, 2])
    expect(rows.map((song) => song?.id ?? null)).toEqual(ids.map((id) => (id === 15 ? null : id)))
    expect(rows[200]).not.toBe(rows[201])
  })

  it.each(['v2.13.15', null])('服务端 %s 直接逐首请求，失败的单曲留空', async (version) => {
    const request = vi.fn(async (path: string) => {
      if (path === '/songs/9') throw new Error('404')
      return { id: 1 }
    })
    const read = createSongReader(
      queueSongSource(
        { request } as unknown as ApiClient,
        () => version,
        () => true
      )
    )
    expect(await read([1, 9])).toEqual([{ id: 1 }, null])
    expect(request.mock.calls.map(([path]) => path)).toEqual(['/songs/1', '/songs/9'])
  })

  it('首批开始时还没拿到版本，后续批次可以改走批量接口', async () => {
    let version: string | null = null
    const request = vi.fn(async (path: string) => {
      if (path === '/songs/1') return { id: 1 }
      return { songs: { 2: { id: 2 }, 3: { id: 3 } } }
    })
    const read = createSongReader(
      queueSongSource(
        { request } as unknown as ApiClient,
        () => version,
        () => true
      )
    )
    await read([1])
    version = 'v2.13.17'
    expect(await read([2, 3])).toEqual([{ id: 2 }, { id: 3 }])
    expect(request.mock.calls.map(([path]) => path)).toEqual(['/songs/1', '/songs/batch'])
  })

  it('接口不可用时整批退回逐首，后面各批不重复尝试', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/songs/batch') throw new Error('404')
      return { id: Number(path.split('/').pop()) }
    })
    const read = createSongReader(
      queueSongSource(
        { request } as unknown as ApiClient,
        () => 'v2.13.16',
        () => true
      )
    )
    const ids = Array.from({ length: 201 }, (_, i) => i + 1)
    expect((await read(ids)).map((s) => s?.id)).toEqual(ids)
    expect(request).toHaveBeenCalledTimes(202)
    expect(request.mock.calls[0][0]).toBe('/songs/batch')
  })

  it('切换服务器后丢弃在途结果，不把旧队列交给新服务器', async () => {
    let active = true
    const request = vi.fn(async () => {
      active = false
      return { songs: { 1: { id: 1 } } }
    })
    const read = createSongReader(
      queueSongSource(
        { request } as unknown as ApiClient,
        () => 'v2.13.16',
        () => active
      )
    )
    expect(await read([1])).toEqual([])
    expect(request).toHaveBeenCalledTimes(1)
  })
})

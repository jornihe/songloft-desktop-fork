import { describe, expect, it } from 'vitest'

import type { Song } from '@shared/types'

import {
  HOME_RAIL_LIMIT,
  moreRecentAlbumsQuery,
  pickRecentAlbums,
  recentAddedQuery
} from './home-feeds'

function song(id: number, album: string, title = `song-${id}`): Song {
  return { id, title, album } as Song
}

describe('首页取数口径', () => {
  it('最近加入仅取服务器本地曲目，按加入时间倒序限定候选', () => {
    expect(recentAddedQuery()).toEqual({
      type: 'local',
      sort: 'added_at',
      order: 'desc',
      limit: 30
    })
  })
})

describe('最近加入的专辑去重', () => {
  it('同一专辑只留第一首，顺序沿用候选顺序', () => {
    const picked = pickRecentAlbums([song(1, 'A'), song(2, 'A'), song(3, 'B'), song(4, 'C')])
    expect(picked.map((s) => s.id)).toEqual([1, 3, 4])
  })

  it('最多 6 张，超出候选直接截断', () => {
    const songs = Array.from({ length: 30 }, (_, i) => song(i + 1, `A${i}`))
    const picked = pickRecentAlbums(songs)
    expect(picked).toHaveLength(HOME_RAIL_LIMIT)
    expect(picked.map((s) => s.id)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('忽略无专辑信息的歌，避免跳转到没有名称的专辑', () => {
    const picked = pickRecentAlbums([song(1, ''), song(2, ' '), song(3, '山海')])
    expect(picked.map((s) => s.id)).toEqual([3])
  })

  it('候选不足 6 张时如实返回已有结果，不制造空卡', () => {
    expect(pickRecentAlbums([song(1, 'A'), song(2, 'A')]).map((s) => s.id)).toEqual([1])
    expect(pickRecentAlbums([])).toEqual([])
  })

  it('前 30 首分属 6 张专辑时填满首页', () => {
    // 每张专辑 5 首 → 30 首候选正好 6 张
    const songs = Array.from({ length: 30 }, (_, i) => song(i + 1, `A${Math.floor(i / 5)}`))
    expect(pickRecentAlbums(songs)).toHaveLength(6)
  })
})

describe('最近加入的专辑按需补齐', () => {
  it('已有六张、首屏空白或已到末页时不再请求', () => {
    expect(moreRecentAlbumsQuery(6, 30, 900)).toBeNull()
    expect(moreRecentAlbumsQuery(0, 0, 900)).toBeNull()
    expect(moreRecentAlbumsQuery(2, 21, 21)).toBeNull()
  })

  it('连续导入整张专辑时从下一首补足，最多查看前 80 首', () => {
    expect(moreRecentAlbumsQuery(2, 30, 900)).toEqual({
      ...recentAddedQuery(),
      offset: 30,
      limit: 50
    })
    expect(moreRecentAlbumsQuery(2, 30, 34)).toMatchObject({ offset: 30, limit: 4 })
    expect(moreRecentAlbumsQuery(3, 80, 900)).toBeNull()
  })
})

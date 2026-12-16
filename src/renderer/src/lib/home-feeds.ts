import type { Song, SongQuery } from '@shared/types'

/** 首页专辑与艺术家各展示一行。收藏入口复用歌单摘要，不单独请求收藏歌曲。 */
export const HOME_RAIL_LIMIT = 6

/** 服务端按单曲返回，同专辑可能有多首，按每张五首限定首屏候选。 */
export function recentAddedQuery(): SongQuery {
  return { type: 'local', sort: 'added_at', order: 'desc', limit: HOME_RAIL_LIMIT * 5 }
}

/** 保持加入时间倒序。卡片会按专辑名跳转曲库，缺少专辑名的单曲不能占位。 */
export function pickRecentAlbums(songs: readonly Song[]): Song[] {
  const seen = new Set<string>()
  const albums: Song[] = []
  for (const song of songs) {
    const key = song.album?.trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    albums.push(song)
    if (albums.length >= HOME_RAIL_LIMIT) break
  }
  return albums
}

// 整张专辑导入时，首屏的 30 首可能只有一两张专辑。按需补一次，最多仍取旧版的 80 首。
export function moreRecentAlbumsQuery(
  albumCount: number,
  loaded: number,
  total: number
): SongQuery | null {
  if (albumCount >= HOME_RAIL_LIMIT || loaded <= 0 || loaded >= total || loaded >= 80) return null
  return { ...recentAddedQuery(), offset: loaded, limit: Math.min(total, 80) - loaded }
}

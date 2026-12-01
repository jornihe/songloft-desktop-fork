import { describe, expect, it, vi } from 'vitest'
import { toPlugin } from '@shared/plugin'
import type { Song } from '@shared/types'
import { ApiError, type ApiClient } from './client'
import {
  LEGACY_NETEASE_SOURCE,
  discoverMusicSource,
  getSourceDailyPlaylist,
  getSourceRoamSongs,
  onlineTrackKey,
  prepareMusicSourceTrack,
  searchMusicSource,
  sourceTrackId,
  type MusicSource
} from './music-source'

const provider: MusicSource = {
  entryPath: 'qq-music',
  name: 'QQ 音乐',
  protocol: 'music-source',
  daily: true,
  search: true
}
const track = {
  id: '001Abc42',
  title: '测试歌曲',
  artist: '测试歌手',
  album: '测试专辑',
  cover: '',
  duration: 180
}
const signal = new AbortController().signal

function mockClient() {
  const request = vi.fn<(path: string, options?: unknown) => Promise<unknown>>()
  return { request, client: { request } as unknown as ApiClient }
}

describe('在线音源插件', () => {
  it('按当前提供者取漫游，过滤重复歌曲和别的来源', async () => {
    const { client, request } = mockClient()
    request
      .mockResolvedValueOnce({ songIds: [4, 5, 5, 6] })
      .mockResolvedValueOnce({ id: 5, type: 'remote', plugin_entry_path: provider.entryPath })
      .mockResolvedValueOnce({ id: 6, type: 'remote', plugin_entry_path: 'other' })
    const songs = await getSourceRoamSongs(
      client,
      { ...provider, roam: true },
      [{ id: 4 } as Song],
      signal
    )
    expect(songs.map(({ id }) => id)).toEqual([5])
    expect(request).toHaveBeenNthCalledWith(
      1,
      '/jsplugin/qq-music/music-source/roam',
      expect.objectContaining({ method: 'POST', body: { excludeSongIds: [4] } })
    )
  })

  it('仅接入声明受支持能力的插件，并兼容旧版网易云插件', async () => {
    const { client, request } = mockClient()
    const plugin = toPlugin({
      entry_path: provider.entryPath,
      name: provider.name,
      status: 'active'
    })
    request.mockResolvedValueOnce({ version: 1, search: true, daily: true })
    await expect(discoverMusicSource(client, plugin, signal)).resolves.toEqual(provider)
    request.mockResolvedValueOnce({ version: 2, search: true, daily: true })
    await expect(discoverMusicSource(client, plugin, signal)).resolves.toBeNull()
    const legacy = toPlugin({ entry_path: LEGACY_NETEASE_SOURCE.entryPath, name: '网易云音乐' })
    request.mockRejectedValueOnce(new ApiError('not found', 404, '/music-source', null))
    await expect(discoverMusicSource(client, legacy, signal)).resolves.toEqual(
      LEGACY_NETEASE_SOURCE
    )
  })

  it('按选择的插件请求日推和在线搜索，保留平台自己的曲目 ID', async () => {
    const { client, request } = mockClient()
    request
      .mockResolvedValueOnce({ playlistId: 28 })
      .mockResolvedValueOnce({ songs: [track, track] })
    await expect(getSourceDailyPlaylist(client, provider, signal)).resolves.toBe(28)
    await expect(searchMusicSource(client, provider, '测试', signal)).resolves.toEqual([track])
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      '/jsplugin/qq-music/music-source/daily',
      '/jsplugin/qq-music/music-source/search'
    ])
    expect(request.mock.calls[1]?.[1]).toMatchObject({
      method: 'POST',
      body: { keyword: '测试' },
      serviceLoginError: 'login_required'
    })
    expect(onlineTrackKey({ source: provider, track })).not.toEqual(
      onlineTrackKey({ source: LEGACY_NETEASE_SOURCE, track })
    )
  })

  it('由原插件将搜索结果准备为服务器歌曲，并核对回传的歌曲来源', async () => {
    const { client, request } = mockClient()
    const song = {
      id: 112,
      type: 'remote',
      plugin_entry_path: provider.entryPath,
      source_data: JSON.stringify({ id: track.id })
    } as Song
    request.mockResolvedValueOnce({ songId: song.id }).mockResolvedValueOnce(song)
    await expect(
      prepareMusicSourceTrack(client, { source: provider, track }, signal)
    ).resolves.toBe(song)
    expect(request).toHaveBeenNthCalledWith(
      1,
      '/jsplugin/qq-music/music-source/prepare',
      expect.objectContaining({ body: { id: track.id } })
    )
    expect(sourceTrackId(provider, song)).toBe(track.id)
    expect(sourceTrackId(LEGACY_NETEASE_SOURCE, song)).toBeUndefined()

    request.mockResolvedValueOnce({ songId: song.id }).mockResolvedValueOnce({
      ...song,
      plugin_entry_path: LEGACY_NETEASE_SOURCE.entryPath
    })
    await expect(
      prepareMusicSourceTrack(client, { source: provider, track }, signal)
    ).rejects.toThrow('音源返回了不匹配的歌曲')
  })

  it('旧版网易云保留既有接口，客户端使用统一字符串 ID', async () => {
    const { client, request } = mockClient()
    request
      .mockResolvedValueOnce({ netease: { playlistId: 3 } })
      .mockResolvedValueOnce({ songs: [{ ...track, id: 123 }] })
    await expect(getSourceDailyPlaylist(client, LEGACY_NETEASE_SOURCE, signal)).resolves.toBe(3)
    await expect(searchMusicSource(client, LEGACY_NETEASE_SOURCE, '测试', signal)).resolves.toEqual(
      [{ ...track, id: '123' }]
    )
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      '/jsplugin/daily-recommendation/status',
      '/jsplugin/daily-recommendation/netease/search'
    ])
  })
})

/**
 * 本地元数据的纯函数单测：不碰文件系统，只验证「标签怎么折成我们的字段」。
 * 真正读文件和同名附带文件那部分由 IPC 入口的调用方兜底（失败返回 null）。
 */

import { describe, expect, it } from 'vitest'

import { parseBuffer, TimestampFormat, type IAudioMetadata, type ILyricsTag } from 'music-metadata'

import { parseLyrics } from '@shared/lyric'

import { localDataUrl, lyricsFromTags, sidecarNamesFor, tagsToMeta } from './local-metadata'

describe('localDataUrl', () => {
  it('图片字节转成 data URL，非图片与空数据不给', () => {
    expect(localDataUrl('image/jpeg', new Uint8Array([1, 2, 3]))).toBe(
      'data:image/jpeg;base64,AQID'
    )
    expect(localDataUrl('audio/mpeg', new Uint8Array([1]))).toBeNull()
    expect(localDataUrl('image/png', new Uint8Array())).toBeNull()
  })

  it('超过 2MB 的封面不塞进 IPC', () => {
    expect(localDataUrl('image/png', new Uint8Array(2 * 1024 * 1024 + 1))).toBeNull()
  })
})

describe('lyricsFromTags', () => {
  it('保留第一份带时间码的原始歌词', () => {
    const tags = [
      { text: '[00:01.00]第一句', syncText: [] },
      { text: '[00:02.00]第二句', syncText: [] }
    ] as unknown as ILyricsTag[]
    expect(lyricsFromTags(tags)).toBe('[00:01.00]第一句')
  })

  it('同步帧优先于纯文本，保留毫秒精度', () => {
    const tags = [
      { text: '普通歌词', syncText: [] },
      {
        timeStampFormat: TimestampFormat.milliseconds,
        text: '第一句\n第二句',
        syncText: [
          { text: '第一句', timestamp: 1005 },
          { text: '第二句', timestamp: 61_237 }
        ]
      }
    ] as unknown as ILyricsTag[]
    expect(lyricsFromTags(tags)).toBe('[00:01.005]第一句\n[01:01.237]第二句')
  })

  it('MPEG 帧序号不能直接作为毫秒时间戳', () => {
    const tag = {
      timeStampFormat: TimestampFormat.mpegFrameNumber,
      syncText: [{ text: '第一句', timestamp: 50 }]
    } as ILyricsTag
    expect(lyricsFromTags([tag])).toBe('第一句')
  })

  it('没有歌词帧就是 null', () => {
    expect(lyricsFromTags(undefined)).toBeNull()
    expect(lyricsFromTags([])).toBeNull()
    expect(lyricsFromTags([{ syncText: [] } as unknown as ILyricsTag])).toBeNull()
  })
})

describe('tagsToMeta', () => {
  // 只构造小于 128 字节的单帧标签，帧和标签的大小都只占最后一个字节。
  function id3Tag(id: string, value: string, version = 4): Buffer {
    const body = Buffer.from(value)
    return Buffer.concat([
      Buffer.from('ID3'),
      Buffer.from([version, 0, 0, 0, 0, 0, 10 + body.length]),
      Buffer.from(id),
      Buffer.from([0, 0, 0, body.length, 0, 0]),
      body
    ])
  }

  function parseShortMp3(...tags: Buffer[]): Promise<IAudioMetadata> {
    const frame = Buffer.alloc(417)
    frame.set([0xff, 0xfb, 0x90, 0])
    return parseBuffer(
      Buffer.concat([...tags, frame, frame, frame]),
      { mimeType: 'audio/mpeg' },
      { duration: true }
    )
  }

  it('同版 ID3 连续写入时只保留最后一组歌手，第一位为主唱', async () => {
    const parsed = await parseShortMp3(
      id3Tag('TPE1', '\x03旧署名'),
      id3Tag('TPE1', '\x03主唱\0合唱')
    )
    expect(parsed.common.artists).toEqual(['主唱', '合唱'])
    expect(tagsToMeta('/music/duet.mp3', parsed).artist).toBe('主唱')
  })

  it('从 ID3v2.3 中补零的旧版 TP1 帧读取歌手', async () => {
    const parsed = await parseShortMp3(id3Tag('TP1\0', '\0Artist', 3))
    expect(tagsToMeta('/music/legacy.mp3', parsed).artist).toBe('Artist')
  })

  it('跳过损坏的 FLAC 封面，继续读取后面的歌手标签', async () => {
    const streamInfo = Buffer.alloc(34)
    // 44.1 kHz、双声道、16 位，共 44100 个采样。
    streamInfo.set(Buffer.from('0ac442f00000ac44', 'hex'), 10)
    const artist = Buffer.from('ARTIST=歌手')
    const comments = Buffer.concat([
      Buffer.alloc(4), // 空厂商名
      Buffer.from([1, 0, 0, 0, artist.length, 0, 0, 0]),
      artist
    ])
    const flac = Buffer.concat([
      Buffer.from('fLaC'),
      Buffer.from([0, 0, 0, streamInfo.length]),
      streamInfo,
      Buffer.from([6, 0, 0, 1, 0]), // 图片块只有一个字节
      Buffer.from([0x84, 0, 0, comments.length]),
      comments
    ])
    const parsed = await parseBuffer(flac, { mimeType: 'audio/flac' }, { duration: true })
    expect(tagsToMeta('/music/broken-cover.flac', parsed)).toMatchObject({
      artist: '歌手',
      duration: 1,
      coverDataUrl: null
    })
  })

  it.each(['©lyr', 'LYRICS', 'UNSYNCEDLYRICS', 'WM/Lyrics', 'WM/Lyrics_Synchronised'])(
    '保留 %s 的原始带偏移歌词，忽略其他字段的时间码',
    (id) => {
      const lrc = '[offset:-150]\n[00:00.400]第一句'
      const parsed = {
        native: {
          tags: [
            { id: 'TITLE', value: '[00:01]标题' },
            { id, value: lrc }
          ]
        },
        common: {},
        format: {}
      } as unknown as IAudioMetadata
      expect(tagsToMeta('/music/song', parsed).lyrics).toBe(lrc)
    }
  )

  it('从短 MP3 的 USLT 读出原始偏移、逐字歌词和重复时间戳', async () => {
    const lrc = '[offset:+250]\n[0:01:235]<00:01.235>甲<00:01.567>乙\n[00:03.00][00:04.20]丙'
    const parsed = await parseShortMp3(id3Tag('USLT', '\x03zho\0' + lrc))
    const meta = tagsToMeta('/music/short.mp3', parsed)
    expect(meta.duration).toBeCloseTo((3 * 1152) / 44100, 6)
    expect(meta.lyrics).toBe(lrc)
    const timeline = parseLyrics({ lyric: meta.lyrics ?? '' })
    expect(timeline.synced).toBe(true)
    expect(timeline.offset).toBe(0.25)
    expect(timeline.lines[0].words[1].time).toBeCloseTo(1.317)
    expect(timeline.lines.slice(1).map((line) => line.time)).toEqual([2.75, 3.95])
  })

  it('只抄有值的字段，缺的留 null 给在线补全裁决', () => {
    const parsed = {
      common: {
        title: '夜曲',
        artist: '周杰伦',
        albumArtist: '周杰伦',
        album: '十一月的萧邦',
        genres: ['流行'],
        trackNumber: 5,
        year: 2005,
        picture: [{ format: 'image/jpeg', data: new Uint8Array([1]) }]
      },
      format: { duration: 264.5 }
    } as unknown as IAudioMetadata
    expect(tagsToMeta('/music/夜曲.mp3', parsed)).toMatchObject({
      path: '/music/夜曲.mp3',
      title: '夜曲',
      artist: '周杰伦',
      album: '十一月的萧邦',
      albumArtist: '周杰伦',
      genre: '流行',
      track: 5,
      year: 2005,
      duration: 264.5,
      coverDataUrl: 'data:image/jpeg;base64,AQ==',
      lyrics: null
    })

    const bare = tagsToMeta('/x/a.wav', { common: {}, format: {} } as unknown as IAudioMetadata)
    expect(bare.title).toBeNull()
    expect(bare.artist).toBeNull()
    expect(bare.duration).toBeNull()
    expect(bare.coverDataUrl).toBeNull()
  })
})

describe('sidecarNamesFor', () => {
  it('同名附带文件不带原扩展名，大小写统一小写', () => {
    expect(sidecarNamesFor('/Music/夜曲.FLAC')).toEqual({
      lrc: '夜曲.lrc',
      covers: ['夜曲.jpg', '夜曲.jpeg', '夜曲.png']
    })
  })
})

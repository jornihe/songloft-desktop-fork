import { describe, expect, it } from 'vitest'
import {
  artistIdentityKey,
  artistScriptNames,
  artistSearchNames,
  displayArtistName,
  matchesArtistSearch
} from './artist-names'

describe('verified artist aliases', () => {
  it('uses one library credit for different names of the same band', () => {
    expect(['痛仰', '痛仰乐队', 'Miserable Faith'].map(displayArtistName)).toEqual([
      '痛仰乐队',
      '痛仰乐队',
      '痛仰乐队'
    ])
    expect(displayArtistName('痛仰 & 其他艺人')).toBe('痛仰 & 其他艺人')
  })

  it('searches both Chinese and English credits in either direction', () => {
    expect(artistSearchNames('陈昇')).toContain('Bobby Chen')
    expect(artistSearchNames('bobby chen')).toContain('陈升')
    expect(artistSearchNames('李志淳')).toEqual(['李志淳'])
  })

  it('groups the simplified, traditional, bilingual and English credits for Ryuichi Sakamoto', () => {
    const spellings = [
      '坂本龙一 (Ryuichi Sakamoto)',
      '坂本龍一',
      '坂本龍一（Ryuichi Sakamoto）',
      'Ryuichi Sakamoto'
    ]
    expect(new Set(spellings.map(artistIdentityKey)).size).toBe(1)
    expect(new Set(spellings.map(displayArtistName))).toEqual(new Set(['坂本龙一']))
    expect(artistSearchNames('Ryuichi Sakamoto')).toContain('坂本龍一')
  })

  it('recognizes the same formatting for artists with no verified alias and preserves collaborations', () => {
    expect(artistIdentityKey('罗欣 (Luo Xin)')).toBe(artistIdentityKey('羅欣'))
    expect(artistScriptNames('羅欣')).toContain('罗欣')
    expect(matchesArtistSearch('羅欣 (Luo Xin)', 'Luo Xin')).toBe(true)
    expect(artistIdentityKey('羅欣 (feat. Ana Lee)')).not.toBe(artistIdentityKey('羅欣'))
    expect(artistIdentityKey('罗欣 & Ana Lee')).not.toBe(artistIdentityKey('罗欣'))
    expect(artistIdentityKey('Cloud Nine (Live)')).not.toBe(artistIdentityKey('Cloud Nine'))
  })
})

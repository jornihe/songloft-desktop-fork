import { describe, expect, it } from 'vitest'
import { artistSearchNames, displayArtistName } from './artist-names'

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
})

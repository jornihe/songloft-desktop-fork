import { describe, expect, it } from 'vitest'
import { localDayStart, localWeekStart, nextLocalDay, withinPeriod } from './local-calendar'

describe('首页的本地日期筛选', () => {
  it('今日播放只收本地当天的真实时间戳', () => {
    const start = localDayStart(new Date(2026, 11, 1, 22, 30).getTime())
    const end = nextLocalDay(start)
    expect(start).toBe(new Date(2026, 11, 1, 0).getTime())
    expect(end).toBe(new Date(2026, 11, 2, 0).getTime())
    expect(withinPeriod(start, start, end)).toBe(true)
    expect(withinPeriod(start - 1, start, end)).toBe(false)
    expect(withinPeriod(end, start, end)).toBe(false)
    expect(withinPeriod(undefined, start, end)).toBe(false)
    expect(withinPeriod(Number.NaN, start, end)).toBe(false)
  })

  it('本周从当地周一零点开始，周日仍属于同一周', () => {
    const monday = new Date(2026, 10, 30, 0).getTime()
    expect(localWeekStart(monday)).toBe(monday)
    expect(localWeekStart(new Date(2026, 11, 6, 0).getTime())).toBe(monday)
    expect(localWeekStart(new Date(2026, 11, 7, 0).getTime())).toBe(
      new Date(2026, 11, 7, 0).getTime()
    )
  })
})

import { useEffect, useState } from 'react'

export function localDayStart(now: number): number {
  return new Date(now).setHours(0, 0, 0, 0)
}

function shiftDay(start: number, days: number): number {
  const date = new Date(start)
  return date.setDate(date.getDate() + days)
}

export function localWeekStart(dayStart: number): number {
  const dayOfWeek = new Date(dayStart).getDay()
  return shiftDay(dayStart, -((dayOfWeek + 6) % 7))
}

export function withinPeriod(time: number | undefined, start: number, end: number): time is number {
  return time !== undefined && Number.isFinite(time) && time >= start && time < end
}

export function nextLocalDay(dayStart: number): number {
  return shiftDay(dayStart, 1)
}

export function useLocalDay(): number {
  const [start, setStart] = useState(() => localDayStart(Date.now()))
  useEffect(() => {
    let timer: number
    const update = () => {
      window.clearTimeout(timer)
      const now = Date.now()
      const current = localDayStart(now)
      setStart(current)
      timer = window.setTimeout(update, nextLocalDay(current) - now + 50)
    }
    update()
    window.addEventListener('focus', update)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', update)
    }
  }, [])
  return start
}

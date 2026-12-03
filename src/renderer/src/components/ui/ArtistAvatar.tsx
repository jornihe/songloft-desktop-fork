import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { ApiError, type ApiClient } from '@/api/client'
import { getArtistPortraits, type MusicSource } from '@/api/music-source'
import artistPlaceholder from '@/assets/artist-placeholder.jpg'
import { useAuth } from '@/state/useAuth'
import { CoverImg } from './CoverImg'

type Lookup = (name: string) => Promise<string | undefined>
const ArtistPortraitContext = createContext<Lookup | null>(null)
const PORTRAIT_TTL_MS = 5 * 60_000
const RETRY_DELAYS_MS = [5_000, 15_000] as const

function createLookup(client: ApiClient, source: MusicSource): Lookup {
  const cache = new Map<string, { result: Promise<string | undefined>; expiresAt: number }>()
  const queue = new Map<string, (url?: string) => void>()
  let running = false
  let unavailableUntil = 0

  const flush = async () => {
    if (running) return
    running = true
    while (queue.size) {
      const batch = [...queue].slice(0, 6)
      const names = batch.map(([name]) => name)
      for (const name of names) queue.delete(name)

      let portraits: Map<string, string> | undefined
      if (Date.now() >= unavailableUntil) {
        try {
          portraits = await getArtistPortraits(client, source, names)
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) {
            unavailableUntil = Date.now() + RETRY_DELAYS_MS[1]
          }
        }
      }
      for (const [name, resolve] of batch) {
        const url = portraits?.get(name)
        const entry = cache.get(name)
        if (entry) {
          entry.expiresAt = Date.now() + (url ? PORTRAIT_TTL_MS : RETRY_DELAYS_MS[0])
        }
        resolve(url)
      }
    }
    running = false
  }

  return (name) => {
    const cached = cache.get(name)
    if (cached && Date.now() < cached.expiresAt) return cached.result
    if (Date.now() < unavailableUntil) return Promise.resolve(undefined)
    const result = new Promise<string | undefined>((resolve) => queue.set(name, resolve))
    cache.set(name, { result, expiresAt: Infinity })
    queueMicrotask(() => void flush())
    return result
  }
}

export function ArtistAvatarProvider({
  source,
  children
}: {
  source?: MusicSource
  children: ReactNode
}) {
  const client = useAuth((s) => s.client)
  const lookup = useMemo(
    () => (client && source?.artistPortraits ? createLookup(client, source) : null),
    [client, source]
  )
  return <ArtistPortraitContext.Provider value={lookup}>{children}</ArtistPortraitContext.Provider>
}

export function ArtistAvatar({
  name,
  width,
  className
}: {
  name: string
  width: number
  className: string
}) {
  const lookup = useContext(ArtistPortraitContext)
  const target = useRef<HTMLSpanElement>(null)
  const [portrait, setPortrait] = useState<{ name: string; lookup: Lookup; url: string }>()
  const artist = name.trim()
  const url = portrait?.name === artist && portrait.lookup === lookup ? portrait.url : undefined

  useEffect(() => {
    const element = target.current
    if (!lookup || !element || !artist || artist.length > 100) return
    let visible = false
    let loading = false
    let retries = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => {
      if (!visible || loading) return
      loading = true
      void lookup(artist).then((nextUrl) => {
        loading = false
        if (!visible) return
        if (nextUrl) {
          setPortrait({ name: artist, lookup, url: nextUrl })
        } else if (retries < RETRY_DELAYS_MS.length) {
          timer = setTimeout(load, RETRY_DELAYS_MS[retries++])
        }
      })
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const nextVisible = entries.at(-1)?.isIntersecting ?? false
        if (visible === nextVisible) return
        visible = nextVisible
        clearTimeout(timer)
        retries = 0
        load()
      },
      { rootMargin: '160px 0px' }
    )
    observer.observe(element)
    return () => {
      visible = false
      clearTimeout(timer)
      observer.disconnect()
    }
  }, [artist, lookup])

  return (
    <span
      ref={target}
      aria-hidden="true"
      data-artist-avatar
      className={`bg-surface-2 text-ink-3 relative grid shrink-0 place-items-center overflow-hidden rounded-full ${className}`}
    >
      <img
        src={artistPlaceholder}
        alt=""
        className="absolute inset-0 h-full w-full object-cover"
        draggable={false}
        data-artist-placeholder
      />
      {url ? <CoverImg raw={url} width={width} loading="eager" /> : null}
    </span>
  )
}

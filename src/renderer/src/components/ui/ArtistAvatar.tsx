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
import { useAuth } from '@/state/useAuth'
import { CoverImg } from './CoverImg'
import { Icon } from './Icon'

type Lookup = (name: string) => Promise<string | undefined>
const ArtistPortraitContext = createContext<Lookup | null>(null)

function createLookup(client: ApiClient, source: MusicSource): Lookup {
  const cache = new Map<string, Promise<string | undefined>>()
  const queue = new Map<string, (url?: string) => void>()
  let running = false
  let available = true

  const flush = async () => {
    if (running) return
    running = true
    while (queue.size) {
      const batch = [...queue].slice(0, 6)
      const names = batch.map(([name]) => name)
      for (const name of names) queue.delete(name)

      let portraits: Map<string, string> | undefined
      if (available) {
        try {
          portraits = await getArtistPortraits(client, source, names)
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) available = false
        }
      }
      for (const [name, resolve] of batch) resolve(portraits?.get(name))
    }
    running = false
  }

  return (name) => {
    const cached = cache.get(name)
    if (cached) return cached
    if (!available) return Promise.resolve(undefined)
    const result = new Promise<string | undefined>((resolve) => queue.set(name, resolve))
    cache.set(name, result)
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
    let mounted = true
    const load = () => {
      void lookup(artist).then((url) => {
        if (mounted && url) setPortrait({ name: artist, lookup, url })
      })
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect()
        load()
      }
    })
    observer.observe(element)
    return () => {
      mounted = false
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
      <Icon name="i-user" className="h-1/3 max-h-9 w-1/3 max-w-9" />
      {url ? <CoverImg raw={url} width={width} /> : null}
    </span>
  )
}

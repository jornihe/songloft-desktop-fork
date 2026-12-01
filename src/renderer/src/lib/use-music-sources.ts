import { useEffect, useState } from 'react'
import type { ApiClient } from '@/api/client'
import { canAdvertiseMusicSource, discoverMusicSource, type MusicSource } from '@/api/music-source'
import { useAuth } from '@/state/useAuth'
import { usePlugins } from '@/state/usePlugins'

const EMPTY: MusicSource[] = []

export type MusicSourceChoice = {
  sources: MusicSource[]
  source?: MusicSource
  select: (id: string) => void
}

export function useMusicSources(): MusicSourceChoice {
  const client = useAuth((s) => (s.status === 'authenticated' ? s.client : null))
  const baseUrl = useAuth((s) => s.baseUrl) ?? ''
  const username = useAuth((s) => s.username) ?? ''
  const plugins = usePlugins((s) => s.plugins)
  const loadedFor = usePlugins((s) => s.loadedFor)
  const [discovery, setDiscovery] = useState<{ client: ApiClient; list: MusicSource[] }>()
  const [choice, setChoice] = useState<{ account: string; id: string }>()
  const account = client ? 'songloft.music-source.' + JSON.stringify([baseUrl, username]) : ''

  useEffect(() => {
    const store = usePlugins.getState()
    if (client && store.loadedFor !== baseUrl && !store.loading)
      void store.load().catch(() => undefined)
  }, [client, baseUrl, loadedFor])

  useEffect(() => {
    if (!client || loadedFor !== baseUrl) return
    const controller = new AbortController()
    void Promise.all(
      plugins
        .filter(canAdvertiseMusicSource)
        .map((plugin) => discoverMusicSource(client, plugin, controller.signal))
    )
      .then((sources) => {
        if (!controller.signal.aborted) {
          const list = sources.filter((source): source is MusicSource => source !== null)
          setDiscovery({ client, list })
        }
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [client, baseUrl, loadedFor, plugins])

  // Enabling, disabling or removing a plugin takes effect before discovery completes again.
  const sources =
    client && discovery?.client === client
      ? discovery.list.filter((source) =>
          plugins.some(
            (plugin) => plugin.status === 'active' && plugin.entryPath === source.entryPath
          )
        )
      : EMPTY
  const preferred =
    choice?.account === account ? choice.id : account ? localStorage.getItem(account) : null
  const source = preferred
    ? sources.find((entry) => entry.entryPath === preferred)
    : sources.length === 1
      ? sources[0]
      : undefined
  return {
    sources,
    source,
    select(id) {
      if (!account || !sources.some((entry) => entry.entryPath === id)) return
      localStorage.setItem(account, id)
      setChoice({ account, id })
    }
  }
}

import type { MusicSourceChoice } from '@/lib/use-music-sources'

export function MusicSourceSelect({ sources, source, select }: MusicSourceChoice) {
  if (!sources.length || (sources.length === 1 && source)) return null
  return (
    <select
      aria-label="在线音源"
      className="bg-surface-2 text-ink border-line h-7 max-w-full rounded-ctl border px-2 text-label"
      value={source?.entryPath ?? ''}
      onChange={(event) => select(event.target.value)}
    >
      {!source ? (
        <option value="" disabled>
          选择在线音源
        </option>
      ) : null}
      {sources.map((entry) => (
        <option key={entry.entryPath} value={entry.entryPath}>
          {entry.name}
        </option>
      ))}
    </select>
  )
}

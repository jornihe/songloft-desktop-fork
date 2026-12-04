import { foldScript, simplifyScript } from '@shared/s2t'

// Verified variants of the same credit. The first entry is the display name.
const aliases = [
  ['陈升', 'Bobby Chen', '陈昇', '陳升', '陳昇'],
  ['痛仰乐队', '痛仰', '痛仰樂隊', '痛苦的信仰', 'Miserable Faith'],
  ['阿VON', '阿VAN', '陈世隆', '陳世隆'],
  ['新宝岛康乐队', '新寶島康樂隊', 'New Formosa Entertainment Troupe'],
  ['黄连煜', '黃連煜', '黄连熤', '黃連熤'],
  ['坂本龙一', '坂本龍一', 'Ryuichi Sakamoto', '坂本龙一 (Ryuichi Sakamoto)']
]

export function artistNameKey(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

const hanName = /^[\p{Script=Han}々・·\s]+$/u
const latinWord = "[\\p{Script=Latin}][\\p{Script=Latin}\\p{Mark}.'’–-]*"
const bilingualCredit = new RegExp(`^(.+?)\\s*\\((${latinWord}(?:\\s+${latinWord})+)\\)$`, 'u')

function creditName(name: string): string {
  const normalized = name.normalize('NFKC').trim()
  const match = bilingualCredit.exec(normalized)
  if (!match || !hanName.test(match[1].trim()) || !/\p{Script=Han}/u.test(match[1]))
    return name.trim()
  // Collaboration and version labels are meaningful parts of the credit.
  if (
    /(?:^|\s)(?:feat|ft|featuring|and|with|vs|x|live|version|remix|tribute|cover)\.?(?=\s|$)/iu.test(
      match[2]
    )
  ) {
    return name.trim()
  }
  return match[1].trim()
}

function foldedName(name: string): string {
  return foldScript(artistNameKey(name))
}

const groups = new Map(
  aliases.flatMap((group) => group.map((name) => [foldedName(creditName(name)), group] as const))
)

export function displayArtistName(name: string): string {
  const credit = creditName(name)
  return groups.get(foldedName(credit))?.[0] ?? credit
}

export function artistIdentityKey(name: string): string {
  return foldedName(displayArtistName(name))
}

/** Spellings to pass to a server that stores exact credits. */
export function artistScriptNames(name: string): string[] {
  const credit = creditName(name)
  const folded = foldScript(credit)
  return [...new Set([credit, folded, simplifyScript(folded)].filter(Boolean))]
}

export function artistSearchNames(name: string): string[] {
  const credit = creditName(name)
  const group = groups.get(foldedName(credit))
  const seen = new Set([artistNameKey(name)])
  return [
    name,
    ...(group ?? (name.trim() !== credit ? artistScriptNames(credit) : [])).filter((alias) => {
      const key = artistNameKey(alias)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  ]
}

/** Match formatted credits in artist-specific searches without changing other facet searches. */
export function matchesArtistSearch(name: string, query: string): boolean {
  const key = artistIdentityKey(name)
  return (
    foldedName(name).includes(foldedName(query)) ||
    artistSearchNames(query).some((term) => key.includes(artistIdentityKey(term)))
  )
}

// Verified variants of the same credit. The first entry is the display name.
const aliases = [
  ['陈升', 'Bobby Chen', '陈昇', '陳升', '陳昇'],
  ['痛仰乐队', '痛仰', '痛仰樂隊', '痛苦的信仰', 'Miserable Faith'],
  ['阿VON', '阿VAN', '陈世隆', '陳世隆'],
  ['新宝岛康乐队', '新寶島康樂隊', 'New Formosa Entertainment Troupe'],
  ['黄连煜', '黃連煜', '黄连熤', '黃連熤']
]

export function artistNameKey(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

const groups = new Map(
  aliases.flatMap((group) => group.map((name) => [artistNameKey(name), group] as const))
)

export function displayArtistName(name: string): string {
  return groups.get(artistNameKey(name))?.[0] ?? name
}

export function artistSearchNames(name: string): string[] {
  const key = artistNameKey(name)
  return [name, ...(groups.get(key) ?? []).filter((alias) => artistNameKey(alias) !== key)]
}

/**
 * 「扩展管理」与「扩展商店」共用的更新事实映射。
 *
 * 管理页过去只认后端 `/jsplugins/{id}/check-update`，而那个接口依赖插件包内的
 * `updateUrl`：从订阅源 / GitHub 发现装上的包通常没有这个字段，于是明明商店里写着
 * 「有新版本」，管理页却永远说「已是最新版」。这里把商店已经算好的 `hasUpdate`
 * （后端按版本号比较，见服务端 resolveInstallState / discoveryInstallState）落成
 * 按**已安装插件数字 id** 索引的更新表，两页从此看同一份事实。
 *
 * 后端的已装版本可能已过期，用当前插件列表复核版本后再合并来源。
 */

import { comparePluginVersions } from '@shared/github-discovery'
import type { JSPlugin } from '@shared/plugin'

import type { StoreExt } from './extensions'

export interface PluginUpdateInfo {
  /** 可升级到的版本（远端版本） */
  version: string
  /**
   * 更新从哪来：
   * · self     = 插件自带 updateUrl，走后端 `/jsplugins/{id}/update`；
   * · registry = 订阅源条目，走 `/jsplugins/registry/install`（带 source_url 解析私有源 token）；
   * · github   = GitHub 发现条目，同样走 registry/install，但下载要走 GitHub 加速代理。
   */
  source: 'self' | 'registry' | 'github'
  /** 升级要用的包地址（self 走后端自带逻辑，不需要它） */
  downloadUrl?: string
  /** 私有源身份：后端按它取已保存的 token */
  sourceUrl?: string
  /** GitHub 加速代理前缀（仅 github 条目） */
  githubProxy?: string
  /** GitHub 仓库数字 id：升级成功后写回 githubInstalls 的凭据 */
  githubRepoId?: number
}

export type PluginUpdateMap = Record<number, PluginUpdateInfo>

/** 远端必须比已装版本新。无法比较的非标准版本沿用来源结论，相同文本则直接排除。 */
export function updateBeatInstalled(remote: string, installed: string): boolean {
  const version = remote.trim()
  const current = installed.trim()
  if (!version || version === current) return false
  const comparison = comparePluginVersions(version, current)
  return comparison == null || comparison > 0
}

/**
 * 商店行 → 更新表。
 *
 * ★ 用 `entryPath` 对回本机插件：后端保证同一时刻一个入口只装一个插件，商店每一行
 *   的 `installed` 又是后端按「入口 + 身份」判过的，所以这里的匹配不会把冲突条目
 *   （installed=false）误认成本机插件的更新。
 * ★ 商店行缺少版本 / 没标 installed / 本机找不到对应插件，一律跳过 —— 宁可少提示一次，
 *   也不要给用户一个点下去必失败的「可更新」。
 */
export function updatesFromStoreRows(
  rows: readonly StoreExt[],
  installed: readonly JSPlugin[],
  options: { githubProxy?: string } = {}
): PluginUpdateMap {
  const byEntry = new Map<string, JSPlugin>()
  for (const plugin of installed) {
    if (plugin.entryPath) byEntry.set(plugin.entryPath, plugin)
  }
  let result: PluginUpdateMap = {}
  for (const row of rows) {
    if (!row.hasUpdate || !row.installed || !row.entryPath || !row.version) continue
    const plugin = byEntry.get(row.entryPath)
    if (!plugin || !updateBeatInstalled(row.version, plugin.version)) continue
    const source = row.sourceKind === 'github' ? 'github' : 'registry'
    const info: PluginUpdateInfo = {
      version: row.version,
      source,
      downloadUrl: row.downloadUrl || undefined,
      sourceUrl: row.sourceUrl || undefined,
      githubProxy: source === 'github' ? options.githubProxy || undefined : undefined,
      githubRepoId: source === 'github' ? row.githubRepoId : undefined
    }
    result = mergePluginUpdates(result, { [plugin.id]: info })
  }
  return result
}

/**
 * 合并两份更新表：版本更高者胜；版本相同或认不出来时保留先到的那份，避免商店与
 * 注册表两条线反复刷新时徽标上的版本号来回跳。
 */
export function mergePluginUpdates(
  base: PluginUpdateMap,
  incoming: PluginUpdateMap
): PluginUpdateMap {
  const result: PluginUpdateMap = { ...base }
  for (const [key, info] of Object.entries(incoming)) {
    const id = Number(key)
    const current = result[id]
    if (!current) {
      result[id] = info
      continue
    }
    const comparison = comparePluginVersions(info.version, current.version)
    if (comparison != null && comparison > 0) result[id] = info
  }
  return result
}

/** 已卸载或已升到目标版本时，其他来源缓存的旧徽标也应消失。 */
export function prunePluginUpdates(
  map: PluginUpdateMap,
  installed: readonly JSPlugin[]
): PluginUpdateMap {
  const versions = new Map(installed.map((plugin) => [plugin.id, plugin.version]))
  const result: PluginUpdateMap = {}
  for (const [key, info] of Object.entries(map)) {
    const version = versions.get(Number(key))
    if (version !== undefined && updateBeatInstalled(info.version, version))
      result[Number(key)] = info
  }
  return result
}

/** 自带源刷新后只覆盖它自己的旧记录，不能用「无更新」抹掉商店查到的新版。 */
export function selfPluginUpdate(
  id: number,
  version: string,
  installedVersion: string,
  updates: PluginUpdateMap = {}
): PluginUpdateMap {
  const available = updateBeatInstalled(version, installedVersion)
  if (updates[id]?.source === 'self') {
    const next = { ...updates }
    if (available) next[id] = { version, source: 'self' }
    else delete next[id]
    return next
  }
  return available ? mergePluginUpdates(updates, { [id]: { version, source: 'self' } }) : updates
}

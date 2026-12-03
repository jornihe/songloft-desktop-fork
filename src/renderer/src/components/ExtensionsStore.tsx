import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './ui/Icon'
import { ExtIcon } from './ui/ExtIcon'
import { Select, type SelectOption } from './ui/Select'
import { ExtDetailModal } from './ExtDetailModal'
import { RegistrySourcesModal, type GithubSourceDraft } from './RegistrySourcesModal'
import { Tooltip } from './ui/Tooltip'
import {
  permDesc,
  toneOf,
  type InstalledExt,
  type RegistrySource,
  type StoreExt
} from '@/lib/extensions'
import { discoveryToStoreExt, registryToStoreExt } from '@/lib/plugin-view'
import { DISCOVERY_FAILURE_TEXT, discoveryNote } from '@/lib/github-view'
import { mergeStoreEntries } from '@/lib/store-merge'
import { GITHUB_DISCOVERY_NAME } from '@shared/ipc'
import {
  comparePluginVersions,
  discoveryInstallState,
  discoveryRowKey,
  matchesDiscoveryCardKeyword,
  matchesDiscoveryKeyword,
  rankDiscoveryPlugins,
  type GithubDiscoveryPlugin
} from '@shared/github-discovery'
import {
  getPluginRegistries,
  installFromRegistry,
  refreshRegistry,
  updatePluginRegistries,
  type RegistrySource as ApiRegistrySource
} from '@/api/plugins'
import {
  getGithubDiscoveryToken,
  getGithubProxy,
  setGithubDiscoveryToken,
  setGithubProxy
} from '@/api/endpoints'
import { useAuth } from '@/state/useAuth'
import { useGithubDiscovery } from '@/state/useGithubDiscovery'
import { usePluginUpdates } from '@/state/usePluginUpdates'
import { usePlugins } from '@/state/usePlugins'
import { useSettings } from '@/state/useSettings'
import { toast } from '@/state/useToasts'

const SEARCH =
  'ext-search [&_.icon]:h-3 [&_.icon]:w-3 bg-surface border-line border-solid border flex h-[26px] items-center gap-1.5 outline-none px-2.5 rounded-md text-ui transition-all'

/** 服务端分页大小（与 refreshRegistry / GitHub 每页核对数对齐） */
const PAGE_SIZE = 20
const UPDATE_CHECK_MS = 5 * 60 * 1000
const GITHUB_SOURCE_ID = 'github'

/** 骨架屏占位卡宽度预设：名称/描述行逐卡抖动，避免整屏占位一模一样 */
const SKELS = [
  { n: '44%', d: '88%' },
  { n: '58%', d: '72%' },
  { n: '36%', d: '94%' },
  { n: '50%', d: '64%' },
  { n: '42%', d: '80%' },
  { n: '62%', d: '86%' },
  { n: '38%', d: '70%' },
  { n: '54%', d: '92%' },
  { n: '46%', d: '58%' },
  { n: '40%', d: '78%' },
  { n: '56%', d: '84%' },
  { n: '34%', d: '66%' }
]

const ALL_SOURCES: RegistrySource = {
  id: 'all',
  name: '全部订阅源',
  desc: '聚合所有已启用的源',
  enabled: true
}

/** GitHub 发现是来源下拉里的第三类东西：不是订阅源，不发往 /jsplugins/registry/* */
const GITHUB_SOURCE: RegistrySource = {
  id: GITHUB_SOURCE_ID,
  name: GITHUB_DISCOVERY_NAME,
  desc: '按 topic 搜 GitHub 上的社区插件',
  enabled: true,
  special: 'github'
}

function actionOf(e: StoreExt) {
  if (e.conflict) return { label: '入口冲突', icon: 'i-alert', installable: false }
  if (e.incompatible) return { label: '版本不兼容', icon: 'i-alert', installable: false }
  if (e.hasUpdate && e.downloadUrl) return { label: '更新', icon: 'i-refresh', installable: true }
  if (e.installed || e.hasUpdate) return { label: '已安装', icon: 'i-check', installable: false }
  return { label: '安装', icon: 'i-download', installable: true }
}

function StoreAction({
  entry,
  busy,
  onInstall
}: {
  entry: StoreExt
  busy: boolean
  onInstall: (entry: StoreExt) => void
}) {
  const action = actionOf(entry)
  if (!action.installable) {
    const installed = action.icon === 'i-check'
    return (
      <span className={installed ? 'ext-btn primary pointer-events-none' : 'ext-badge flex-none'}>
        <Icon name={action.icon} className={installed ? undefined : 'h-3 w-3'} />
        {action.label}
      </span>
    )
  }
  return (
    <button
      className={entry.hasUpdate ? 'ext-btn update' : 'ext-btn primary'}
      disabled={busy}
      aria-busy={busy}
      onClick={() => onInstall(entry)}
    >
      <Icon name={action.icon} />
      {busy ? `${action.label}中…` : action.label}
    </button>
  )
}

/**
 * 统一卡片：订阅源条目与 GitHub 发现条目走同一份 JSX，只有专有字段条件渲染。
 * 详情页与安装也从这一层共用同一个 StoreExt，保证两种来源的操作口径不漂移。
 */
function StoreCard({
  e,
  installing,
  onInstall,
  onOpen
}: {
  e: StoreExt
  installing: boolean
  onInstall: (e: StoreExt) => void
  onOpen: (id: string) => void
}) {
  return (
    <div
      className="ext-card"
      onClick={(ev) => {
        if ((ev.target as HTMLElement).closest('button, a')) return
        onOpen(e.id)
      }}
    >
      <div className="ext-card-top">
        <ExtIcon icon={e.icon} source="store" name={e.name} tone={e.tone ?? toneOf(e.entryPath)} />
        <div className="ext-card-title">
          <Tooltip content={e.name}>
            <span className="ext-card-name">{e.name}</span>
          </Tooltip>
          <span className="ext-card-ver">v{e.version}</span>
        </div>
        <StoreAction entry={e} busy={installing} onInstall={onInstall} />
      </div>
      <p className="ext-card-desc">{e.desc || '暂无描述'}</p>
      <div className="ext-card-tags">
        <span className={`ext-badge${e.sourceKind === 'github' ? ' accent' : ''}`}>{e.source}</span>
        {e.stars != null ? (
          <Tooltip content="GitHub Stars">
            <span className="ext-badge star">
              <Icon name="i-star" className="h-[9px] w-[9px]" />
              {e.stars}
            </span>
          </Tooltip>
        ) : null}
        {e.permissions?.length ? (
          <Tooltip
            content={e.permissions
              .map((p) => (permDesc[p] ? `${p}（${permDesc[p]}）` : p))
              .join('\n')}
          >
            <span className="ext-badge perm">权限 {e.permissions.length}</span>
          </Tooltip>
        ) : null}
      </div>
      {e.conflict && e.conflictWith ? (
        <div className="text-danger text-micro">已被 {e.conflictWith} 占用</div>
      ) : null}
      <div className="ext-card-foot">
        <span className="truncate">{[e.author, e.repository].filter(Boolean).join(' · ')}</span>
        {e.homepage && e.homepage !== e.releaseUrl ? (
          <a
            className="link"
            href={e.homepage}
            target="_blank"
            rel="noreferrer"
            onClick={(ev) => ev.stopPropagation()}
          >
            主页
          </a>
        ) : null}
        {e.releaseUrl ? (
          <a
            className="link"
            href={e.releaseUrl}
            target="_blank"
            rel="noreferrer"
            onClick={(ev) => ev.stopPropagation()}
          >
            发布
          </a>
        ) : null}
      </div>
    </div>
  )
}

function toUiSource(source: ApiRegistrySource): RegistrySource {
  return {
    id: source.url,
    name: source.name,
    desc: source.token ? '私有订阅源' : '公开订阅源',
    url: source.url,
    enabled: source.enabled,
    token: source.token,
    tokenTail: source.token ? source.token.slice(-4) : undefined,
    match: source.name
  }
}

/**
 * 扩展商店：订阅源走 `/jsplugins/registry/refresh`，GitHub 发现走主进程
 * `github:discover`（逐仓库核对清单与 release），两条共用同一份卡片、详情与安装。
 * 安装统一走 `/jsplugins/registry/install`（冲突需确认后覆盖），没有本地 mock。
 */
export function ExtensionsStore({ active, onBack }: { active: boolean; onBack: () => void }) {
  const client = useAuth((s) => s.client)
  const backendVersion = useAuth((s) => s.backendVersion)
  const installed = usePlugins((s) => s.plugins)
  const pluginsLoaded = usePlugins((s) => s.loaded)
  const patchSettings = useSettings((s) => s.patch)
  const githubEnabled = useSettings((s) => s.settings.githubDiscovery.enabled)
  const githubInstalls = useSettings((s) => s.settings.githubInstalls)
  const { discover: discoverGithub } = useGithubDiscovery()
  const {
    discover: discoverGithubSide,
    loading: sideLoading,
    failure: sideFailure
  } = useGithubDiscovery()

  const [githubToken, setGithubToken] = useState('')
  const [githubProxy, setGithubProxyValue] = useState('')
  const [githubNote, setGithubNote] = useState('')
  /** 已核对过的 GitHub 条目（原始模型）：无关键词浏览建立，搜索时在本地按清单身份再比一遍。
   *  GitHub 的仓库搜索只认仓库名/描述/README，认不出清单里的插件名 —— 没有这份集合，
   *  照卡片上的名字搜就一个都搜不到。 */
  const [knownGithub, setKnownGithub] = useState<GithubDiscoveryPlugin[]>([])
  /** 订阅源那一半的分页列表。GitHub 结果单独存，合并只在渲染时算 —— 这样翻页不会把
   *  GitHub 那一截顶到第二页中间，它始终是整个列表的末尾 */
  const [registryEntries, setRegistryEntries] = useState<StoreExt[]>([])
  const [discovered, setDiscovered] = useState<GithubDiscoveryPlugin[]>([])
  /** registryEntries 的镜像：分页追加时用它算 hasMore，避免把 registryEntries.length 塞进
   *  loadPage 依赖造成「加载 → 回调变 → 回到第一页重拉」的死循环 */
  const entriesRef = useRef<StoreExt[]>([])
  const discoveredRef = useRef<GithubDiscoveryPlugin[]>([])
  const [registryTotal, setRegistryTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [warnings, setWarnings] = useState<string[]>([])
  const [keyword, setKeyword] = useState('')
  const [search, setSearch] = useState('')
  const [sourceId, setSourceId] = useState('all')
  const [sources, setSources] = useState<RegistrySource[]>([ALL_SOURCES])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [installingId, setInstallingId] = useState<string | null>(null)
  const installingRef = useRef(false)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [srcModal, setSrcModal] = useState(false)
  const reqRef = useRef(0)

  const sourceList = useMemo(
    () => [ALL_SOURCES, GITHUB_SOURCE, ...sources.filter((s) => s.id !== 'all')],
    [sources]
  )
  const activeSource = sourceList.find((s) => s.id === sourceId) ?? ALL_SOURCES
  const sourceOpts: SelectOption<string>[] = sourceList.map((s) => ({
    value: s.id,
    label:
      s.id === GITHUB_SOURCE_ID && !githubEnabled
        ? `${s.name}（已停用）`
        : s.enabled
          ? s.name
          : `${s.name}（已停用）`,
    desc: s.desc
  }))
  const isGithub = sourceId === GITHUB_SOURCE_ID
  const isAll = sourceId === 'all'
  const sourceUrl = isGithub || isAll ? '' : (activeSource.url ?? '')
  const sourceToken = isGithub || isAll ? '' : (activeSource.token ?? '')

  const toDiscoveryCards = useCallback(
    (plugins: readonly GithubDiscoveryPlugin[]) =>
      plugins.map((plugin) =>
        discoveryToStoreExt(
          plugin,
          discoveryInstallState({
            plugin,
            installed,
            hostVersion: backendVersion ?? '',
            installs: githubInstalls
          })
        )
      ),
    [installed, backendVersion, githubInstalls]
  )

  const { entries, githubCount } = useMemo(() => {
    if (isGithub) return { entries: toDiscoveryCards(discovered), githubCount: 0 }
    const installedByPath = new Map(installed.map((plugin) => [plugin.entryPath, plugin]))
    const registry = registryEntries.map((entry) => {
      if (!pluginsLoaded) return entry
      const plugin = installedByPath.get(entry.entryPath)
      if (plugin) {
        const comparison = comparePluginVersions(entry.version, plugin.version)
        if (!entry.installed || comparison === null || comparison > 0) return entry
        return { ...entry, installedVersion: plugin.version, hasUpdate: false }
      }
      return {
        ...entry,
        installed: false,
        installedVersion: undefined,
        hasUpdate: false,
        conflict: false
      }
    })
    const matching = !isAll
      ? []
      : rankDiscoveryPlugins(knownGithub, search).filter(
          (plugin) => !search || matchesDiscoveryKeyword(plugin, search)
        )
    return mergeStoreEntries(registry, toDiscoveryCards(matching))
  }, [
    isGithub,
    isAll,
    discovered,
    registryEntries,
    installed,
    pluginsLoaded,
    knownGithub,
    search,
    toDiscoveryCards
  ])
  const total = registryTotal + githubCount

  /*
   * 商店已经算好的 has_update 回填管理页那张共享表：GitHub 发现不在管理页主动全量扫
   * （一页就是几十个请求），逛过商店就够了。这里是**并入**而非整档替换 —— 商店分页加载，
   * 此刻只看到第一页，不能把管理页全量扫出来的其它更新抹掉。
   */
  useEffect(() => {
    if (loading || !client || entries.length === 0) return
    usePluginUpdates.getState().applyStoreRows(entries, usePlugins.getState().plugins, githubProxy)
  }, [entries, loading, client, githubProxy])

  /** 普通请求读取一页。后台刷新一次读回当前页数，保留滚动位置。 */
  const loadPage = useCallback(
    async (target: number, { append = false, force = false, quiet = false } = {}) => {
      const api = useAuth.getState().client
      if (!api) {
        setError('尚未连接服务器')
        setLoading(false)
        return
      }
      const req = reqRef.current + 1
      reqRef.current = req
      const current = () => req === reqRef.current && useAuth.getState().client === api
      if (!quiet) {
        if (append) setLoadingMore(true)
        else {
          setLoading(true)
          setLoadingMore(false)
        }
        setError(null)
      }
      const start = quiet ? 1 : target
      try {
        if (isGithub) {
          const next = append ? [...discoveredRef.current] : []
          for (let p = start; p <= target; p++) {
            const res = await discoverGithub({
              page: p,
              search,
              proxy: githubProxy,
              token: githubToken,
              force
            })
            if (!current() || (quiet && installingRef.current)) return
            if (!res.ok) throw new Error(res.message)
            if (quiet && res.page.incomplete) return
            const rows = rankDiscoveryPlugins(res.page.plugins, search).filter(
              (plugin) => !search || matchesDiscoveryCardKeyword(plugin, search)
            )
            next.push(...rows)
            const more = res.page.nextPage != null && rows.length > 0
            if (p < target && more) continue
            discoveredRef.current = next
            setDiscovered(next)
            setRegistryTotal(res.page.total)
            setPage(p)
            setHasMore(more)
            setWarnings([])
            setGithubNote(discoveryNote(res.page))
            break
          }
        } else {
          const next = append ? [...entriesRef.current] : []
          for (let p = start; p <= target; p++) {
            const res = await refreshRegistry(api, {
              page: p,
              pageSize: PAGE_SIZE,
              search,
              sourceUrl,
              sourceToken,
              githubProxy,
              force: force && p === start
            })
            if (!current() || (quiet && installingRef.current)) return
            if (quiet && res.warnings.length && !res.plugins.length) return
            next.push(...res.plugins.map(registryToStoreExt))
            const more = res.plugins.length > 0 && p * PAGE_SIZE < res.total
            if (p < target && more) continue
            entriesRef.current = next
            setRegistryEntries(next)
            setRegistryTotal(res.total)
            setPage(res.page)
            setHasMore(more)
            setWarnings(res.warnings)
            setGithubNote('')
            break
          }
        }
        setError(null)
      } catch (e: unknown) {
        if (current() && !quiet) setError(e instanceof Error ? e.message : '商店列表加载失败')
      } finally {
        if (current() && !quiet) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [search, sourceUrl, sourceToken, isGithub, githubProxy, githubToken, discoverGithub]
  )

  // GitHub 发现的凭据在服务端、开关在本机设置：Token 不回填到界面，只留末尾四位给弹窗显示
  useEffect(() => {
    if (!client) {
      setGithubToken('')
      setGithubProxyValue('')
      return
    }
    let alive = true
    Promise.all([getGithubDiscoveryToken(client), getGithubProxy(client)])
      .then(([token, proxy]) => {
        if (alive) {
          setGithubToken(token)
          setGithubProxyValue(proxy)
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [client])

  // 订阅源（真设置项）。切换账号时重读，URL 本身就是身份
  useEffect(() => {
    if (!client) {
      setSources([ALL_SOURCES])
      return
    }
    let alive = true
    getPluginRegistries(client)
      .then((list) => {
        if (alive) setSources([ALL_SOURCES, ...list.map(toUiSource)])
      })
      .catch(() => {
        if (alive) setSources([ALL_SOURCES])
      })
    return () => {
      alive = false
    }
  }, [client])

  // 输入防抖：订阅源那一半由后端按 search 过滤，发现那一半再本地复核卡片上的字
  useEffect(() => {
    const t = setTimeout(() => setSearch(keyword.trim()), 300)
    return () => clearTimeout(t)
  }, [keyword])

  // 关键词 / 订阅源变化 → 回到第一页重拉
  useEffect(() => {
    void loadPage(1)
    return () => {
      reqRef.current++
    }
  }, [client, sourceId, search, loadPage])

  // 「全部订阅源」无论有没有关键词都要问 GitHub：把核对过的条目累积进已知集合，
  // 搜索时就能在本地按**清单里的插件名 / 入口 / 作者 / owner-repo**再匹配一遍 ——
  // GitHub 的仓库搜索只认仓库名/描述/README，照卡片上的名字搜它一句都匹配不上。
  // 请求失败不清空已知集合：本地命中照样能出现在结果里（匿名限流时尤其重要）。
  // 被订阅源开关关掉时这一档不参与聚合（单独选中「GitHub 发现」仍可看）。
  const sideRequest = useRef(0)
  const loadGithubSide = useCallback(
    async ({ force = false, quiet = false } = {}) => {
      const id = sideRequest.current + 1
      sideRequest.current = id
      const res = await discoverGithubSide(
        { page: 1, search, proxy: githubProxy, token: githubToken, force },
        quiet
      )
      if (id !== sideRequest.current || !res.ok) return
      const fresh = rankDiscoveryPlugins(res.page.plugins, search)
      setKnownGithub((prev) => {
        const byKey = new Map(prev.map((plugin) => [discoveryRowKey(plugin), plugin]))
        for (const plugin of fresh) byKey.set(discoveryRowKey(plugin), plugin)
        return [...byKey.values()]
      })
    },
    [search, githubProxy, githubToken, discoverGithubSide]
  )
  useEffect(() => {
    if (!isAll || !client || !githubEnabled) {
      setKnownGithub([])
      return
    }
    void loadGithubSide()
    return () => {
      sideRequest.current++
    }
  }, [isAll, client, githubEnabled, loadGithubSide])

  useEffect(() => {
    if (!active || !client || loading || loadingMore) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden' || installingRef.current) return
      void loadPage(page, { quiet: true })
      if (isAll && githubEnabled && !sideLoading) void loadGithubSide({ quiet: true })
    }, UPDATE_CHECK_MS)
    return () => window.clearInterval(timer)
  }, [
    active,
    client,
    loading,
    loadingMore,
    loadPage,
    page,
    isAll,
    githubEnabled,
    sideLoading,
    loadGithubSide
  ])

  const sentinelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinelRef.current
    if (!el || !hasMore || loading || loadingMore) return
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) void loadPage(page + 1, { append: true })
      },
      { rootMargin: '0px 0px 200px 0px' }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [hasMore, loading, loadingMore, page, loadPage])

  const doInstall = async (e: StoreExt) => {
    const api = useAuth.getState().client
    if (!api || installingRef.current || !actionOf(e).installable) return
    const fromGithub = e.sourceKind === 'github'
    const operation = e.hasUpdate ? '更新' : '安装'
    installingRef.current = true
    setInstallingId(e.id)
    try {
      const result = await installFromRegistry(api, {
        downloadUrl: e.downloadUrl ?? '',
        // GitHub release 是公开资产：source_url 必须留空，否则后端会按私有源去查 token
        sourceUrl: fromGithub ? '' : e.sourceUrl || sourceUrl,
        githubProxy: fromGithub ? githubProxy : undefined
      })
      if (!result.success || result.failed) {
        throw new Error(result.results[0]?.error || result.message || `${operation}失败`)
      }
      if (useAuth.getState().client !== api) return
      if (fromGithub && e.githubRepoId != null) {
        // 装上的包里多半没有 download_url / updateUrl，这条记录是下次认出同源的唯一凭据
        await patchSettings({
          githubInstalls: {
            ...useSettings.getState().settings.githubInstalls,
            [e.entryPath]: { repositoryId: e.githubRepoId, version: e.version }
          }
        })
      }
      if (useAuth.getState().client !== api) return
      const installedPlugin = result.results.find((item) => item.success)?.plugin
      if (installedPlugin && e.hasUpdate) usePlugins.getState().applyUpdated(installedPlugin)
      await usePlugins.getState().load()
      if (useAuth.getState().client !== api) return
      const plugin = usePlugins.getState().plugins.find((item) => item.entryPath === e.entryPath)
      if (!plugin) throw new Error('服务端尚未返回已安装扩展')
      if (e.hasUpdate && comparePluginVersions(e.version, plugin.version) === 1) {
        throw new Error(`服务端仍在使用 v${plugin.version}`)
      }
      const next = entriesRef.current.map((row) =>
        row.id === e.id
          ? {
              ...row,
              installed: true,
              installedVersion: plugin.version,
              hasUpdate: comparePluginVersions(row.version, plugin.version) === 1
            }
          : row
      )
      entriesRef.current = next
      setRegistryEntries(next)
      usePluginUpdates.getState().clearUpdate(plugin.id)
      toast(`已${operation}「${e.name}」 v${plugin.version}`, 'success')
    } catch (err: unknown) {
      if (useAuth.getState().client === api) {
        toast(`${operation}失败`, 'error', err instanceof Error ? err.message : undefined)
      }
    } finally {
      installingRef.current = false
      setInstallingId(null)
    }
  }

  /** 商店条目 → 详情弹窗数据：ExtDetailModal 吃 InstalledExt 形状 */
  const toDetail = (e: StoreExt): InstalledExt => ({
    id: e.id,
    name: e.name,
    version: e.version,
    author: e.author,
    desc: e.desc,
    entryPath: e.entryPath,
    status: 'active',
    tone: e.tone ?? toneOf(e.entryPath),
    source: e.repository ? `${e.source} · ${e.repository}` : e.source,
    homepage: e.homepage || e.releaseUrl,
    permissions: e.permissions ?? [],
    minHostVersion: e.minHostVersion,
    update: e.hasUpdate ? e.version : undefined
  })
  const detail = entries.find((e) => e.id === detailId) ?? null

  /** 保存订阅源：URL 源整表 PUT（URL 变化即换源），GitHub 发现另写本地开关 + 服务端凭据 */
  const saveSources = async (
    next: RegistrySource[],
    github: GithubSourceDraft
  ): Promise<boolean> => {
    const api = useAuth.getState().client
    if (!api) return false
    const prevId = sourceId
    try {
      const saved = await updatePluginRegistries(
        api,
        next
          .filter((s) => s.id !== 'all' && !s.special)
          .map((s) => ({
            url: s.url ?? '',
            name: s.name,
            enabled: s.enabled,
            token: s.token ?? ''
          }))
      )
      if (github.enabled !== githubEnabled) {
        await patchSettings({ githubDiscovery: { enabled: github.enabled } })
      }
      if (github.clearToken || github.token) {
        setGithubToken(await setGithubDiscoveryToken(api, github.token))
      }
      if (github.proxy != null && github.proxy !== githubProxy) {
        await setGithubProxy(api, github.proxy)
        setGithubProxyValue(github.proxy)
      }
      const ui = [ALL_SOURCES, ...saved.map(toUiSource)]
      setSources(ui)
      const stillThere =
        prevId === 'all' || prevId === GITHUB_SOURCE_ID || ui.some((s) => s.id === prevId)
      setSourceId(stillThere ? prevId : 'all')
      toast('订阅源已保存', 'success')
      return true
    } catch (err: unknown) {
      toast('订阅源保存失败', 'error', err instanceof Error ? err.message : undefined)
      return false
    }
  }

  const reload = () => {
    void loadPage(1, { force: true })
    if (isAll && githubEnabled) void loadGithubSide({ force: true })
  }
  const card = (e: StoreExt) => (
    <StoreCard
      key={e.id}
      e={e}
      installing={installingId === e.id}
      onInstall={(item) => void doInstall(item)}
      onOpen={setDetailId}
    />
  )

  return (
    <div className="flex flex-1 flex-col gap-3 mt-3">
      <div className="flex flex-none items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Tooltip content="返回扩展管理">
            <button
              className="ext-icobtn border-line border-solid border grid h-8 w-8 place-items-center rounded-md"
              onClick={onBack}
            >
              <Icon name="i-back" />
            </button>
          </Tooltip>
          <div>
            <div className="text-ink text-head font-bold tracking-[.2px]">扩展商店</div>
            <div className="text-ink-3 mt-0.5 text-ui">
              {loading
                ? `正在从 ${activeSource.name} 读取扩展…`
                : `安装与更新都在服务端完成 · ${activeSource.name} · 共 ${total} 个`}
            </div>
          </div>
        </div>
        <div className="flex flex-none gap-1.5">
          <Tooltip content="重新读取商店列表">
            <button className="ext-btn" disabled={loading} onClick={reload}>
              <Icon name="i-refresh" />
              刷新
            </button>
          </Tooltip>
          <Tooltip content="管理商店订阅源">
            <button className="ext-btn" onClick={() => setSrcModal(true)}>
              <Icon name="i-gear" />
              订阅源
            </button>
          </Tooltip>
        </div>
      </div>

      <div className="flex flex-none items-center gap-2">
        <div className={`${SEARCH} flex-1`}>
          <Icon name="i-search" className="text-ink-3" />
          <input
            className="bg-transparent border-0 flex-1 min-w-0 outline-none placeholder:text-ink-3 text-ink"
            type="search"
            placeholder="搜索扩展…"
            value={keyword}
            onChange={(ev) => setKeyword(ev.target.value)}
          />
        </div>
        <Select value={sourceId} options={sourceOpts} onChange={setSourceId} label="筛选订阅源" />
      </div>

      {warnings.length ? (
        <div className="text-danger text-label" role="status">
          {warnings.join('；')}
        </div>
      ) : null}
      {githubNote ? (
        <div className="text-ink-3 text-label" role="status">
          {githubNote}
        </div>
      ) : null}
      {githubCount > 0 ? (
        <Tooltip content="按「入口 + 名称」与订阅源结果去重：重复的保留订阅源那条，其余接在列表末尾">
          <div className="text-ink-3 w-fit text-label" role="status">
            已合并 GitHub 发现 {githubCount} 个（已去重，列在末尾）
          </div>
        </Tooltip>
      ) : null}
      {isAll && sideLoading ? (
        <div className="text-ink-3 text-label" role="status">
          正在读取 GitHub 发现…
        </div>
      ) : null}
      {isAll && sideFailure ? (
        <div className="text-ink-3 text-label" role="status">
          GitHub 发现未能并入：{DISCOVERY_FAILURE_TEXT[sideFailure]}
        </div>
      ) : null}
      {error ? (
        <div className="text-ink-3 flex flex-1 flex-col items-center justify-center gap-1.5 text-center">
          <Icon name="i-alert" className="text-danger h-6 w-6" />
          <div className="text-ui">商店加载失败</div>
          <div className="text-label">{error}</div>
          <button className="ext-btn mt-1" onClick={reload}>
            重试
          </button>
        </div>
      ) : loading ? (
        <div className="ext-grid flex-1 content-start pb-1" aria-hidden>
          {SKELS.map((w, i) => (
            <div className="ext-card ext-skel" key={i}>
              <div className="ext-card-top">
                <div className="ext-skel-b h-[30px] w-[30px] rounded-ctl" />
                <div className="ext-card-title">
                  <div className="ext-skel-b h-[11px]" style={{ width: w.n }} />
                  <div className="ext-skel-b h-[10px] w-[30px]" />
                </div>
              </div>
              <div className="ext-skel-b h-[10px] w-full" />
              <div className="ext-skel-b h-[10px]" style={{ width: w.d }} />
              <div className="ext-card-tags">
                <div className="ext-skel-b h-[17px] w-[62px] rounded-full" />
                <div className="ext-skel-b h-[17px] w-[44px] rounded-full" />
              </div>
              <div className="ext-card-foot">
                <div className="ext-skel-b h-[9px] w-[58px]" />
                <div className="ext-skel-b h-[9px] w-[20px]" />
              </div>
            </div>
          ))}
        </div>
      ) : entries.length === 0 ? (
        <div className="text-ink-3 flex flex-1 flex-col items-center justify-center gap-1.5 text-center">
          <Icon name="i-store" className="text-ink-3 h-6 w-6" />
          <div className="text-ui">
            {keyword
              ? isGithub
                ? 'GitHub 上没有匹配的插件'
                : '没有匹配的扩展'
              : '商店里还没有扩展'}
          </div>
          <div className="text-label">
            {keyword
              ? isGithub
                ? '换个关键词，或在「订阅源」里检查 Token / 代理'
                : '换个关键词试试，也可以按入口名搜（如 miot）'
              : '点右上角「订阅源」添加一个源'}
          </div>
        </div>
      ) : (
        <div className="ext-grid flex-1 content-start pb-1">
          {entries.map(card)}
          {hasMore ? (
            <div ref={sentinelRef} className="col-span-full h-px" />
          ) : entries.length > PAGE_SIZE ? (
            <div className="text-ink-3 col-span-full pb-2.5 pt-1 text-center text-label">
              已加载全部 {total} 个
            </div>
          ) : null}
          {loadingMore ? (
            <div className="text-ink-3 col-span-full pb-2.5 pt-1 text-center text-label">
              正在加载下一页…
            </div>
          ) : null}
        </div>
      )}

      {detail ? (
        <ExtDetailModal
          ext={toDetail(detail)}
          onClose={() => setDetailId(null)}
          actions={
            <StoreAction
              entry={detail}
              busy={installingId === detail.id}
              onInstall={(entry) => void doInstall(entry)}
            />
          }
        />
      ) : null}
      {srcModal ? (
        <RegistrySourcesModal
          sources={sources}
          github={{
            enabled: githubEnabled,
            tokenTail: githubToken ? githubToken.slice(-4) : undefined,
            proxy: githubProxy
          }}
          onSave={saveSources}
          onClose={() => setSrcModal(false)}
        />
      ) : null}
    </div>
  )
}

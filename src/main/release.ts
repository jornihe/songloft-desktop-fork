/**
 * 客户端（桌面端自身）的更新检查。
 *
 * **查 + 下载，但不装**，这是刻意的：桌面端由安装包 / 包管理器分发，应用替自己换二进制一旦
 * 半路失败（下载中断、目录不可写、替换到一半），用户手上就剩一个跑不起来的东西，而且没有
 * 回滚 —— AppImage 那套自更新正是「先删掉旧文件，再移入新文件」。所以这里只回答「有没有新
 * 版本」，把安装包下到本机，装交给系统安装程序（见 update-download.ts）。
 *
 * 放在主进程有三个具体理由：
 *   1. 渲染层不该直连第三方（它连后端都要走封装好的 ApiClient）；
 *   2. 主进程没有 CORS 限制 —— 打包态页面源是 file://，Origin 为 null；
 *   3. GitHub 接口要求带 User-Agent，而渲染层改不了这个头（forbidden header）。
 */

import { app } from 'electron'

import type { ClientUpdateCheck, ClientUpdateProxies } from '@shared/ipc'
import { REPO_RELEASES_URL, REPO_SLUG, REPO_URL } from '@shared/links'
import { pickUpdateAsset, type ClientUpdateAsset } from '@shared/update'

import { getStream, noteProxyFallback, readText, routesFor, type NetRoute } from './net-path'
import { planProxies } from './proxy'

/** 查一次的上限。连不上 GitHub 时默认要等很久，界面会一直停在「正在检查」 */
const TIMEOUT_MS = 8000
const CACHE_MS = 5 * 60 * 1000
const GITHUB_ORIGIN = new URL(REPO_URL).origin
let cachedCheck: { until: number; result: ClientUpdateCheck } | undefined
let pendingCheck: Promise<ClientUpdateCheck> | undefined

/** 把失败讲成一句能看懂的话：403 / 404 的原因与「网络不通」完全不是一回事 */
function describeStatus(status: number): string {
  if (status === 403 || status === 429) return 'GitHub 暂时限制了更新请求，请稍后重试'
  return `GitHub 返回了 HTTP ${status}`
}

interface ReleasePayload {
  tag_name?: string
  html_url?: string
  published_at?: string
  assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>
}

/**
 * 这份 release 挂了哪些资产。
 *
 * 只收「有名字 + 有下载地址」的项：GitHub 在资产还没传完时会给出缺字段的记录，
 * 拿它去下载只会得到一个 404。
 */
export function releaseAssets(payload: ReleasePayload): ClientUpdateAsset[] {
  const assets: ClientUpdateAsset[] = []
  for (const item of payload.assets ?? []) {
    if (!item.name || !item.browser_download_url) continue
    assets.push({ name: item.name, size: item.size ?? 0, url: item.browser_download_url })
  }
  return assets
}

/**
 * 走某一条通路查一次 latest release。
 *
 * 仓库没有正式 Release 时 GitHub 返回 404，客户端据此显示无发布记录。
 */
async function fetchLatest(route: NetRoute): Promise<ReleasePayload | null> {
  const target = `https://api.github.com/repos/${REPO_SLUG}/releases/latest`

  let response: Awaited<ReturnType<typeof getStream>>['response']
  try {
    ;({ response } = await getStream(target, route, {
      timeoutMs: TIMEOUT_MS,
      headers: {
        Accept: 'application/vnd.github+json',
        // GitHub 的 API 要求带 UA（渲染层改不了这个头，见文件头第 3 条）
        'User-Agent': `songloft-desktop/${app.getVersion()}`
      }
    }))
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    // 带上 cause：给界面看的是那句话，排查时原始错误（DNS / 证书 / 代理）不能丢
    throw new Error(
      `检查更新失败：${
        timedOut ? `超过 ${TIMEOUT_MS / 1000} 秒没有响应` : '连不上 GitHub'
      }。可以直接到发布页看`,
      { cause: error }
    )
  }

  if (response.statusCode !== 200) {
    // 顺手把响应体读掉：GitHub 的错误说明在里面，而且不读会让连接一直挂着
    await readText(response).catch(() => '')
    if (response.statusCode === 404) return null
    throw new Error(`检查更新失败：${describeStatus(response.statusCode)}`)
  }

  const text = await readText(response)
  try {
    const data = JSON.parse(text) as ReleasePayload
    if (typeof data.tag_name !== 'string' || !data.tag_name) throw new Error()
    return data
  } catch {
    throw new Error('检查更新失败：GitHub 返回的内容无法解析')
  }
}

/** 站点版 latest 仍由 GitHub 选择正式 Release。只读取本仓库的精确标签和下载路径。 */
async function fetchWebsiteLatest(route: NetRoute): Promise<ReleasePayload | null> {
  async function readPage(url: string) {
    const { request, response } = await getStream(url, route, {
      timeoutMs: TIMEOUT_MS,
      headers: { Accept: 'text/html', 'User-Agent': `songloft-desktop/${app.getVersion()}` }
    })
    if (response.statusCode !== 200) {
      request.abort()
      if (response.statusCode === 404) return null
      throw new Error(describeStatus(response.statusCode))
    }
    return readText(response, { stallMs: TIMEOUT_MS })
  }
  const page = await readPage(`${REPO_RELEASES_URL}/latest`)
  if (page === null) return null
  const canonical = /<meta\s+property="og:url"\s+content="([^"]+)"/i.exec(page)?.[1]
  const tagPrefix = `/${REPO_SLUG}/releases/tag/`
  const release = canonical ? new URL(canonical, REPO_URL) : null
  const tag = release?.pathname.slice(tagPrefix.length)
  if (
    release?.origin !== GITHUB_ORIGIN ||
    !release.pathname.startsWith(tagPrefix) ||
    !tag ||
    !/^v?\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?$/.test(tag)
  ) {
    throw new Error('GitHub 发布页暂时无法读取')
  }
  const assetPage = await readPage(`${REPO_RELEASES_URL}/expanded_assets/${tag}`)
  if (assetPage === null) throw new Error('GitHub 发布页的安装包列表暂时无法读取')
  const assets: NonNullable<ReleasePayload['assets']> = []
  const downloadPrefix = `/${REPO_SLUG}/releases/download/${tag}/`
  for (const [, href] of assetPage.matchAll(/<a\b[^>]*\shref="([^"]+)"/gi)) {
    const path = href.startsWith(GITHUB_ORIGIN) ? href.slice(GITHUB_ORIGIN.length) : href
    if (!path.startsWith(downloadPrefix)) continue
    const name = path.slice(downloadPrefix.length)
    if (!/^[\w.-]+$/.test(name)) continue
    assets.push({ name, browser_download_url: `${GITHUB_ORIGIN}${path}` })
  }
  return { tag_name: tag, html_url: release.href, assets }
}

function toCheck(data: ReleasePayload): ClientUpdateCheck {
  return {
    latestTag: data.tag_name ?? '',
    latestUrl: data.html_url ?? '',
    publishedAt: data.published_at ?? '',
    asset: pickUpdateAsset(releaseAssets(data), {
      platform: process.platform,
      arch: process.arch,
      appImage: Boolean(process.env.APPIMAGE)
    })
  }
}

/**
 * 查 GitHub 上的最新 release。
 *
 * `proxies` 是服务端设置里那两项代理（「GitHub 加速代理」与「HTTP 代理」）。先按它们走一条
 * 通路，失败再直连重试一次 —— 代理配在服务器上、客户端未必连得到，而「查不到新版本」不该
 * 是这种配置差异的结果。实际走了哪条由 `route` 如实回报，界面据此说明。
 */
export function checkClientUpdate(
  proxies: ClientUpdateProxies = { githubProxy: '', httpProxy: '' }
): Promise<ClientUpdateCheck> {
  if (cachedCheck && Date.now() < cachedCheck.until) return Promise.resolve(cachedCheck.result)
  pendingCheck ??= checkUncached(proxies)
    .then((result) => {
      cachedCheck = { until: Date.now() + CACHE_MS, result }
      return result
    })
    .finally(() => {
      pendingCheck = undefined
    })
  return pendingCheck
}

async function checkUncached(proxies: ClientUpdateProxies): Promise<ClientUpdateCheck> {
  const plan = await planProxies(proxies)
  if (plan.httpProxyUnreachable) {
    noteProxyFallback('服务端配的 HTTP 代理在本机连不上（TCP 探活失败）')
  }

  const routes = routesFor(plan)

  let apiNotFound = false
  for (const [index, route] of routes.entries()) {
    try {
      const data = await fetchLatest(route)
      if (data) return toCheck(data)
      if (index === routes.length - 1) apiNotFound = true
    } catch {
      // 配置的那条通路没通就落到直连 —— 只在日志里记一笔，界面不为它占一行字
      if (index === 0 && routes.length > 1) noteProxyFallback('配置的代理通路没连上')
    }
  }
  for (const [index, route] of routes.entries()) {
    try {
      const data = await fetchWebsiteLatest(route)
      if (data) return toCheck(data)
      if (apiNotFound && index === routes.length - 1) return toCheck({})
    } catch {
      // 部分加速代理只支持 API。发布网页也会尝试直连。
    }
  }
  throw new Error('暂时无法读取 GitHub 发布信息。请稍后重试或打开发布页查看。')
}

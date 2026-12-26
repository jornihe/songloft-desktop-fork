/**
 * 给发往 Songloft 后端的 API 请求补上客户端版本头。
 *
 * ★ 为什么不在渲染层的 `ApiClient` 里加（推荐方案原话是「统一请求头」）：
 *   开发态页面源是 `http://localhost:5273`，自定义头会触发 CORS 预检；而后端
 *   `AllowedHeaders` 只放行 `Accept / Authorization / Content-Type`，加上
 *   `X-Client-Version` 会让开发态所有请求在预检阶段就失败。打包态 `file://`
 *   不发 Origin、不预检，但开发态一样不能坏。
 *   主进程的 `onBeforeSendHeaders` 发生在预检之后，Chromium 不会再拿它去预检，
 *   两种形态都安全（已实测）。
 */

import { app, session } from 'electron'

export const CLIENT_VERSION_HEADER = 'X-Client-Version'

type Servers = readonly { url: string }[]

/** 校验已配置服务器的来源和部署子路径，避免同名 API 或重定向把版本带给第三方。 */
export function isServerApiUrl(url: string, servers: Servers): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    if (!parsed.pathname.includes('/api/v1/')) return false
    return servers.some((server) => {
      try {
        const base = new URL(server.url)
        return (
          parsed.origin === base.origin &&
          parsed.pathname.startsWith(base.pathname.replace(/\/+$/, '') + '/api/v1/')
        )
      } catch {
        return false
      }
    })
  } catch {
    return false
  }
}

export function installClientVersionHeader(getServers: () => Servers): void {
  const version = app.getVersion()
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const requestHeaders = { ...details.requestHeaders }
    for (const key of Object.keys(requestHeaders)) {
      if (key.toLowerCase() === CLIENT_VERSION_HEADER.toLowerCase()) delete requestHeaders[key]
    }
    if (details.method !== 'OPTIONS' && isServerApiUrl(details.url, getServers())) {
      requestHeaders[CLIENT_VERSION_HEADER] = version
    }
    callback({ requestHeaders })
  })
}

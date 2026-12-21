import { afterEach, expect, it, vi } from 'vitest'
import { ApiClient } from './client'
import {
  checkPluginUpdate,
  installFromRegistry,
  listPlugins,
  refreshRegistry,
  updateAllPlugins,
  updatePlugin
} from './plugins'

function makeClient() {
  return new ApiClient('https://songloft.example', {
    onAuthLost: () => {},
    onTokens: () => {}
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('刷新扩展商店时保留配置的 GitHub 代理', async () => {
  const client = makeClient()
  const request = vi.spyOn(client, 'request').mockResolvedValue({ plugins: [], total: 0 })

  await refreshRegistry(client, { githubProxy: 'https://proxy.example' })

  expect(request).toHaveBeenCalledWith(
    '/jsplugins/registry/refresh',
    expect.objectContaining({
      method: 'POST',
      body: expect.objectContaining({ github_proxy: 'https://proxy.example' })
    })
  )
})

it.each([
  ['商店刷新', 60_000, (client: ApiClient) => refreshRegistry(client)],
  ['检查更新', 60_000, (client: ApiClient) => checkPluginUpdate(client, 7)],
  [
    '商店安装',
    120_000,
    (client: ApiClient) =>
      installFromRegistry(client, { downloadUrl: 'https://example.org/pkg.zip' })
  ],
  ['单个更新', 120_000, (client: ApiClient) => updatePlugin(client, 7)],
  ['批量更新', 120_000, (client: ApiClient) => updateAllPlugins(client)],
  ['普通插件列表', 15_000, listPlugins]
] as const)('%s 的网络请求使用 %i 毫秒超时', async (_, ms, run) => {
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ plugin: { id: 7 } }))
  vi.stubGlobal('fetch', fetchMock)

  await run(makeClient())

  expect(timeout).toHaveBeenCalledExactlyOnceWith(ms)
  expect(fetchMock).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ signal: timeout.mock.results[0].value })
  )
})

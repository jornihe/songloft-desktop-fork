import { expect, it, vi } from 'vitest'
import { ApiClient } from './client'
import { refreshRegistry } from './plugins'

it('waits for the server registry deadline and sends the configured GitHub proxy', async () => {
  const client = new ApiClient('https://songloft.example', {
    onAuthLost: () => {},
    onTokens: () => {}
  })
  const request = vi.spyOn(client, 'request').mockResolvedValue({ plugins: [], total: 0 })

  await refreshRegistry(client, { githubProxy: 'https://proxy.example' })

  expect(request).toHaveBeenCalledWith(
    '/jsplugins/registry/refresh',
    expect.objectContaining({
      method: 'POST',
      timeoutMs: 35_000,
      body: expect.objectContaining({ github_proxy: 'https://proxy.example' })
    })
  )
})

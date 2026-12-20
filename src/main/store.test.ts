import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ConfigStore } from './store'

const paths = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({ app: { getPath: () => paths.userData } }))

beforeEach(async () => {
  paths.userData = await mkdtemp(join(tmpdir(), 'songloft-store-'))
})

afterEach(async () => {
  vi.useRealTimers()
  await rm(paths.userData, { recursive: true, force: true })
})

describe('ConfigStore 合并设置写入', () => {
  it('固定扩展正在落盘时保存页面，内存和磁盘都保留两项改动', async () => {
    const store = new ConfigStore()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    store.patchSettings({ pinnedExtensions: ['lyric-plus'] })
    // 同步触发写入定时器，真实文件 I/O 要到下一个事件循环才会完成。
    vi.runOnlyPendingTimers()
    const next = store.patchSettings({ lastPane: 'library' })
    vi.runOnlyPendingTimers()
    vi.useRealTimers()

    await vi.waitFor(() => expect(new ConfigStore().getSettings().lastPane).toBe('library'))
    expect(next.pinnedExtensions).toEqual(['lyric-plus'])
    expect(new ConfigStore().getSettings().pinnedExtensions).toEqual(['lyric-plus'])
  })

  it('没有待写改动时从磁盘合并另一实例已保存的设置', () => {
    const first = new ConfigStore()
    const second = new ConfigStore()
    first.patchSettings({ pinnedExtensions: ['lyric-plus'] })
    first.flushSync()
    second.patchSettings({ lastPane: 'library' })
    second.flushSync()

    expect(new ConfigStore().getSettings()).toMatchObject({
      pinnedExtensions: ['lyric-plus'],
      lastPane: 'library'
    })
  })
})

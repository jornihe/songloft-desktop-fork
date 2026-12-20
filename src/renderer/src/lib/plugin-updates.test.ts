import { describe, expect, it } from 'vitest'

import type { JSPlugin } from '@shared/plugin'

import type { StoreExt } from './extensions'
import {
  mergePluginUpdates,
  prunePluginUpdates,
  selfPluginUpdate,
  updateBeatInstalled,
  updatesFromStoreRows
} from './plugin-updates'

const plugin = (id: number, entryPath: string, version = '1.0.0'): JSPlugin => ({
  id,
  name: `插件${id}`,
  version,
  description: '',
  author: 'tester',
  homepage: '',
  license: '',
  entryPath,
  main: 'main.js',
  minHostVersion: '',
  permissions: [],
  icon: '',
  updateUrl: '',
  downloadUrl: '',
  renderEngine: '',
  status: 'active',
  filePath: '',
  createdAt: '',
  updatedAt: ''
})

const row = (over: Partial<StoreExt> = {}): StoreExt => ({
  id: 'row',
  name: '插件',
  version: '2.0.0',
  author: 'tester',
  desc: '',
  entryPath: 'demo',
  source: '社区源',
  installed: true,
  hasUpdate: true,
  ...over
})

describe('updateBeatInstalled', () => {
  it.each([
    ['1.2.4', '1.2.3', true],
    ['1.2.2', '1.2.3', false],
    ['v1.2.3', '1.2.3', false],
    ['1.2.3', 'v1.2.3.0', false],
    ['2026.12.3.10', '2026.12.3.9', true],
    ['2026.12.3.1', '2026.12.3.2', false],
    ['  v1.2.3 ', '1.2.3', false],
    [' ', '1.2.3', false],
    ['dev', 'dev', false],
    ['1.2.3', 'dev', true],
    ['1.2.3', '', true]
  ] as const)('远端 %s，已装 %s，是否保留更新提示 %s', (remote, installed, expected) => {
    expect(updateBeatInstalled(remote, installed)).toBe(expected)
  })
})

describe('updatesFromStoreRows', () => {
  it('订阅源条目按 entryPath 落到本机插件，并带上升级参数', () => {
    const updates = updatesFromStoreRows(
      [
        row({
          version: '2.0.0',
          downloadUrl: 'https://example.com/demo.zip',
          sourceUrl: 'https://example.com/registry.json'
        })
      ],
      [plugin(7, 'demo', '1.0.0')]
    )
    expect(updates[7]).toEqual({
      version: '2.0.0',
      source: 'registry',
      downloadUrl: 'https://example.com/demo.zip',
      sourceUrl: 'https://example.com/registry.json',
      githubProxy: undefined,
      githubRepoId: undefined
    })
  })

  it('GitHub 条目保留代理与仓库 id，供升级后回填来源', () => {
    const updates = updatesFromStoreRows(
      [row({ sourceKind: 'github', version: '3.1.0', githubRepoId: 42 })],
      [plugin(7, 'demo')],
      { githubProxy: 'https://ghfast.top/' }
    )
    expect(updates[7]).toMatchObject({
      version: '3.1.0',
      source: 'github',
      githubProxy: 'https://ghfast.top/',
      githubRepoId: 42
    })
  })

  it('没装 / 没说有更新 / 本机找不到入口的行都不进表', () => {
    const installed = [plugin(7, 'demo')]
    expect(updatesFromStoreRows([row({ installed: false })], installed)).toEqual({})
    expect(updatesFromStoreRows([row({ hasUpdate: false })], installed)).toEqual({})
    expect(updatesFromStoreRows([row({ entryPath: 'another' })], installed)).toEqual({})
    expect(updatesFromStoreRows([row({ version: '' })], installed)).toEqual({})
  })

  it('后端记录已过期，按实际已装版本排除同版和更旧的包', () => {
    const installed = [plugin(7, 'demo', '2.0.0')]
    const stale = { installedVersion: '1.0.0', hasUpdate: true }
    expect(updatesFromStoreRows([row(stale)], installed)).toEqual({})
    expect(updatesFromStoreRows([row({ ...stale, version: '1.9.9' })], installed)).toEqual({})
    expect(updatesFromStoreRows([row({ ...stale, version: '2.0.1' })], installed)[7]?.version).toBe(
      '2.0.1'
    )
  })
})

describe('mergePluginUpdates', () => {
  it('更高版本胜出，同版本保留先到的那份', () => {
    const base = { 7: { version: '2.0.0', source: 'registry' as const } }
    expect(mergePluginUpdates(base, { 7: { version: '2.1.0', source: 'self' } })[7]?.version).toBe(
      '2.1.0'
    )
    expect(mergePluginUpdates(base, { 7: { version: '1.9.0', source: 'self' } })[7]).toBe(base[7])
    expect(mergePluginUpdates(base, { 7: { version: '2.0.0', source: 'self' } })[7]).toBe(base[7])
  })

  it('剪枝只留仍在本机装着的插件', () => {
    const updates = {
      7: { version: '2.0.0', source: 'registry' as const },
      8: { version: '1.1.0', source: 'github' as const }
    }
    expect(prunePluginUpdates(updates, [plugin(7, 'demo')])).toEqual({ 7: updates[7] })
    expect(prunePluginUpdates(updates, [plugin(7, 'demo', 'v2.0.0')])).toEqual({})
  })

  it('自带更新源只保留比已装版本新的包，下一次无更新时撤掉旧提示', () => {
    const updates = selfPluginUpdate(7, '2.0.0', '1.0.0')
    expect(updates).toEqual({ 7: { version: '2.0.0', source: 'self' } })
    expect(selfPluginUpdate(7, '', '1.0.0', updates)).toEqual({})
    expect(selfPluginUpdate(7, 'v1.0.0', '1.0.0', updates)).toEqual({})
    expect(selfPluginUpdate(7, '0.9.0', '1.0.0')).toEqual({})
  })

  it('自带源没有更新时，其他来源和其他插件的更新不受影响', () => {
    const updates = {
      7: { version: '2.0.0', source: 'registry' as const },
      8: { version: '1.1.0', source: 'self' as const }
    }
    expect(selfPluginUpdate(7, '1.0.0', '1.0.0', updates)).toEqual(updates)
    expect(selfPluginUpdate(8, '', '1.0.0', updates)).toEqual({ 7: updates[7] })
  })
})

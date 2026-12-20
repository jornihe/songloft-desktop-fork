import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { comparePluginVersions } from '@shared/github-discovery'
import { isDisplayable, type JSPlugin } from '@shared/plugin'
import type { ApiClient } from '@/api/client'
import { useAuth } from '@/state/useAuth'
import { usePluginUpdates } from '@/state/usePluginUpdates'
import { useOrderedPlugins, usePlugins } from '@/state/usePlugins'
import { useSettings } from '@/state/useSettings'
import { toast } from '@/state/useToasts'
import { getGithubProxy } from '@/api/endpoints'
import type { InstalledExt } from '@/lib/extensions'
import { updateBeatInstalled, type PluginUpdateInfo } from '@/lib/plugin-updates'
import { pluginToInstalledExt } from '@/lib/plugin-view'
import { togglePlugin, uninstallPlugin } from '@/lib/plugin-actions'
import {
  checkPluginUpdate,
  cleanupPluginStorage,
  installFromRegistry,
  refreshRegistry,
  updatePlugin,
  uploadPlugin
} from '@/api/plugins'
import { ExtensionsManage } from './ExtensionsManage'
import { ExtensionsStore } from './ExtensionsStore'

const UPDATE_CHECK_MS = 5 * 60 * 1000

function availableUpdate(plugin: JSPlugin, info: PluginUpdateInfo | undefined) {
  if (!info || (info.source !== 'self' && !info.downloadUrl)) return undefined
  return updateBeatInstalled(info.version, plugin.version) ? info : undefined
}

/** 检查过程中切服、卸载或升级的插件不能再接受旧响应。 */
function stillInstalled(api: ApiClient, plugin: JSPlugin) {
  const { client, baseUrl } = useAuth.getState()
  const { plugins, loadedFor } = usePlugins.getState()
  if (client !== api || loadedFor !== baseUrl) return false
  return plugins.some(
    (p) => p.id === plugin.id && p.entryPath === plugin.entryPath && p.version === plugin.version
  )
}

export function ExtensionsPane({
  active,
  showManagement = false,
  onOpenExtension,
  onShowSection
}: {
  active: boolean
  showManagement?: boolean
  onOpenExtension: (id: string) => void
  onShowSection: () => void
}) {
  const [view, setView] = useState<'manage' | 'store'>('manage')
  useEffect(() => {
    if (showManagement) setView('manage')
  }, [showManagement])
  const show = (next: 'manage' | 'store') => {
    setView(next)
    onShowSection()
  }

  // ── 已装扩展：唯一事实源是 usePlugins（/jsplugins + plugin-order + keep-alive）。
  // 管理卡片与打开入口共用插件状态。
  const plugins = useOrderedPlugins()
  const keepAlive = usePlugins((s) => s.keepAlive)
  const storeLoading = usePlugins((s) => s.loading)
  const storeError = usePlugins((s) => s.error)
  const baseUrl = useAuth((s) => s.baseUrl)
  const updates = usePluginUpdates((s) => (s.loadedFor === baseUrl ? s.updates : undefined))
  const [installAction, setInstallAction] = useState<{
    id: string
    kind: 'update' | 'reinstall'
  } | null>(null)
  const installLock = useRef(false)
  const client = useAuth((s) => s.client)
  const authStatus = useAuth((s) => s.status)
  const loading = storeLoading || (authStatus === 'booting' && active)
  const error = authStatus === 'unauthenticated' && !client ? '尚未连接服务器' : storeError

  const load = useCallback(async () => {
    if (!useAuth.getState().client) return
    try {
      await usePlugins.getState().load()
    } catch {
      // store 已保存 error，界面据此渲染重试入口
    }
  }, [])
  const scanUpdates = useCallback(async (force = false) => {
    const api = useAuth.getState().client
    if (!api || installLock.current) return
    const proxy = await getGithubProxy(api).catch(() => '')
    if (useAuth.getState().client !== api || installLock.current) return
    const { plugins: installed, loadedFor } = usePlugins.getState()
    if (loadedFor !== useAuth.getState().baseUrl) return
    const updates = usePluginUpdates.getState()
    await Promise.allSettled([
      updates.refreshRegistryUpdates(api, { force, githubProxy: proxy }),
      ...installed
        .filter((plugin) => plugin.updateUrl)
        .map(async (plugin) => {
          const result = await checkPluginUpdate(api, plugin.id, proxy)
          if (installLock.current || !stillInstalled(api, plugin)) return
          updates.applySelfUpdate(
            plugin.id,
            result.hasUpdate ? result.remoteVersion : '',
            plugin.version
          )
        })
    ])
  }, [])
  useEffect(() => {
    if (!active || !client || view !== 'manage') return
    let watching = true
    void load().then(() => {
      if (watching) void scanUpdates()
    })
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void scanUpdates()
    }, UPDATE_CHECK_MS)
    return () => {
      watching = false
      window.clearInterval(timer)
    }
  }, [active, client, view, load, scanUpdates])

  const toExt = useCallback(
    (p: JSPlugin): InstalledExt =>
      pluginToInstalledExt(p, {
        pinned: keepAlive.includes(p.entryPath),
        update: availableUpdate(p, updates?.[p.id])?.version
      }),
    [keepAlive, updates]
  )
  const exts = useMemo(() => plugins.map(toExt), [plugins, toExt])
  const pluginById = (id: string) => plugins.find((plugin) => String(plugin.id) === id) ?? null
  const canOpen = useMemo(
    () => new Set(plugins.filter(isDisplayable).map((plugin) => String(plugin.id))),
    [plugins]
  )
  const onToggle = (id: string, enabled: boolean) => {
    const p = pluginById(id)
    if (p) togglePlugin(p, enabled)
  }
  const onTogglePin = (id: string) => {
    const p = pluginById(id)
    if (!p) return
    void usePlugins
      .getState()
      .setKeepAlive(p.entryPath, !keepAlive.includes(p.entryPath))
      .catch((e: unknown) =>
        toast('常驻设置失败', 'error', e instanceof Error ? e.message : undefined)
      )
  }
  const onMove = (from: number, to: number) => {
    const next = plugins.map((p) => p.entryPath)
    const [moved] = next.splice(from, 1)
    if (!moved) return
    next.splice(to, 0, moved)
    void usePlugins
      .getState()
      .setOrder(next)
      .catch((e: unknown) =>
        toast('排序保存失败', 'error', e instanceof Error ? e.message : undefined)
      )
  }
  const onCheckUpdate = (id: string) => {
    const p = pluginById(id)
    const api = useAuth.getState().client
    if (!p || !api) return
    const isCurrent = () => !installLock.current && stillInstalled(api, p)
    const check = async () => {
      const store = usePluginUpdates.getState()
      const proxy = await getGithubProxy(api).catch(() => '')
      if (!isCurrent()) return
      if (p.updateUrl) {
        const result = await checkPluginUpdate(api, p.id, proxy)
        if (!isCurrent()) return
        store.applySelfUpdate(p.id, result.hasUpdate ? result.remoteVersion : '', p.version)
      } else {
        await store.refreshRegistryUpdates(api, {
          force: true,
          githubProxy: proxy
        })
        if (!isCurrent()) return
        const error = usePluginUpdates.getState().error
        if (error) throw new Error(error)
      }
      const info = availableUpdate(p, usePluginUpdates.getState().updates[p.id])
      toast(info ? `「${p.name}」有新版 v${info.version}` : `「${p.name}」已是最新版`)
    }
    void check().catch((e: unknown) => {
      if (isCurrent()) toast('检查更新失败', 'error', e instanceof Error ? e.message : undefined)
    })
  }
  const installUpdate = async (api: ApiClient, plugin: JSPlugin, info: PluginUpdateInfo) => {
    const isCurrent = () => useAuth.getState().client === api
    if (!isCurrent()) return
    let version = info.version
    if (info.source === 'self') {
      const updated = await updatePlugin(api, plugin.id)
      if (!isCurrent()) return
      usePlugins.getState().applyUpdated(updated)
      version = updated.version
    } else {
      if (!info.downloadUrl) throw new Error('找不到扩展更新包')
      const result = await installFromRegistry(api, {
        downloadUrl: info.downloadUrl,
        sourceUrl: info.sourceUrl,
        githubProxy: info.githubProxy
      })
      if (!result.success || result.failed) {
        throw new Error(result.message || result.results[0]?.error || '更新失败')
      }
      if (!isCurrent()) return
      if (info.source === 'github' && info.githubRepoId != null) {
        const { settings, patch } = useSettings.getState()
        await patch({
          githubInstalls: {
            ...settings.githubInstalls,
            [plugin.entryPath]: { repositoryId: info.githubRepoId, version }
          }
        })
      }
      if (!isCurrent()) return
      await usePlugins.getState().load()
      if (!isCurrent()) return
      const refreshed = usePlugins.getState().plugins.find((p) => p.entryPath === plugin.entryPath)
      if (!refreshed) throw new Error('服务器尚未返回更新后的扩展')
      version = refreshed.version
    }
    if (!isCurrent()) return
    if (comparePluginVersions(info.version, version) === 1) {
      throw new Error(`服务器仍在使用 v${version}`)
    }
    usePluginUpdates.getState().clearUpdate(plugin.id)
    return version
  }
  const performInstall = async (run: () => Promise<void>, failure: string) => {
    if (installLock.current) return
    installLock.current = true
    try {
      await run()
    } catch (e: unknown) {
      toast(failure, 'error', e instanceof Error ? e.message : undefined)
    } finally {
      installLock.current = false
      setInstallAction(null)
    }
  }
  const onUpdate = (id: string) => {
    const p = pluginById(id)
    const api = useAuth.getState().client
    if (!p || !api) return
    const info = availableUpdate(p, usePluginUpdates.getState().updates[p.id])
    if (!info) return
    void performInstall(async () => {
      setInstallAction({ id, kind: 'update' })
      const version = await installUpdate(api, p, info)
      if (version) toast(`「${p.name}」已更新至 v${version}`, 'success')
    }, '更新失败')
  }
  const onUpdateAll = () => {
    const api = useAuth.getState().client
    if (!api) return
    void performInstall(async () => {
      let done = 0
      for (const plugin of plugins) {
        const info = availableUpdate(plugin, usePluginUpdates.getState().updates[plugin.id])
        if (!info) continue
        setInstallAction({ id: String(plugin.id), kind: 'update' })
        if (await installUpdate(api, plugin, info)) done++
      }
      if (useAuth.getState().client === api) toast(`已更新 ${done} 个扩展`, 'success')
    }, '批量更新失败')
  }
  const onReinstall = async (id: string) => {
    const plugin = pluginById(id)
    const api = useAuth.getState().client
    if (!plugin || !api) return
    await performInstall(async () => {
      setInstallAction({ id, kind: 'reinstall' })
      if (plugin.updateUrl) {
        const updated = await updatePlugin(api, plugin.id, { force: true })
        if (useAuth.getState().client !== api) return
        usePlugins.getState().applyUpdated(updated)
      } else {
        const page = await refreshRegistry(api, { search: plugin.entryPath, pageSize: 50 })
        const source = page.plugins.find(
          (item) =>
            item.installed &&
            !item.conflict &&
            item.entryPath === plugin.entryPath &&
            item.downloadUrl
        )
        if (useAuth.getState().client !== api) return
        if (!source) {
          toast('找不到这个扩展的安装源', 'error', '可在此页用「上传插件」选择安装包重新安装。')
          return
        }
        const result = await installFromRegistry(api, {
          downloadUrl: source.downloadUrl,
          sourceUrl: source.sourceUrl
        })
        if (!result.success) throw new Error(result.results[0]?.error || '服务器未完成安装')
        await load()
      }
      if (useAuth.getState().client !== api) return
      usePluginUpdates.getState().clearUpdate(plugin.id)
      toast('扩展已重新安装', 'success')
    }, '重新安装失败')
  }
  const onUninstall = (id: string) => {
    const p = pluginById(id)
    if (!p) return
    void uninstallPlugin(p)
  }
  const onUpload = (file: File) => {
    const api = useAuth.getState().client
    if (!api) return
    void uploadPlugin(api, file)
      .then((res) => {
        if (res.success > 0) toast(`已安装 ${res.success} 个扩展包`, 'success')
        if (res.failed > 0)
          toast(
            `${res.failed} 个扩展包安装失败`,
            'error',
            res.results.find((r) => !r.success)?.error
          )
        return load()
      })
      .catch((e: unknown) => toast('上传失败', 'error', e instanceof Error ? e.message : undefined))
  }
  const onCleanup = () => {
    const api = useAuth.getState().client
    if (!api) return
    void cleanupPluginStorage(api)
      .then((res) => toast(res.message || `已清理 ${res.cleaned} 个残留`, 'success'))
      .catch((e: unknown) => toast('清理失败', 'error', e instanceof Error ? e.message : undefined))
  }

  return (
    <div className="flex min-w-0 flex-col" data-pane="extensions">
      {view === 'store' ? (
        <ExtensionsStore onBack={() => show('manage')} />
      ) : (
        <ExtensionsManage
          exts={exts}
          loading={loading}
          error={error}
          onToggle={onToggle}
          canOpen={canOpen}
          onOpenExtension={onOpenExtension}
          onTogglePin={onTogglePin}
          onMove={onMove}
          onCheckUpdate={onCheckUpdate}
          onUpdate={onUpdate}
          onUpdateAll={onUpdateAll}
          onUninstall={onUninstall}
          onReinstall={(id) => void onReinstall(id)}
          installAction={installAction}
          onUpload={onUpload}
          onRefresh={() => void load().then(() => scanUpdates(true))}
          onCleanup={onCleanup}
          onOpenStore={() => show('store')}
        />
      )}
    </div>
  )
}

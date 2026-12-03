import { useCallback, useEffect, useMemo, useState } from 'react'
import { isDisplayable, type JSPlugin } from '@shared/plugin'
import type { ApiClient } from '@/api/client'
import { useAuth } from '@/state/useAuth'
import { usePluginUpdates } from '@/state/usePluginUpdates'
import { useOrderedPlugins, usePlugins } from '@/state/usePlugins'
import { useSettings } from '@/state/useSettings'
import { toast } from '@/state/useToasts'
import type { InstalledExt } from '@/lib/extensions'
import type { PluginUpdateInfo } from '@/lib/plugin-updates'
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
  const updates = usePluginUpdates((s) => s.updates)
  const [reinstalling, setReinstalling] = useState<string | null>(null)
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
  useEffect(() => {
    if (!active || !client) return
    void load().then(() => {
      if (useAuth.getState().client === client) {
        return usePluginUpdates
          .getState()
          .refreshRegistryUpdates(client, usePlugins.getState().plugins)
      }
    })
  }, [active, client, load])

  const toExt = useCallback(
    (p: JSPlugin): InstalledExt =>
      pluginToInstalledExt(p, {
        pinned: keepAlive.includes(p.entryPath),
        update: updates[p.id]?.version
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
    const check = async () => {
      const store = usePluginUpdates.getState()
      if (p.updateUrl) {
        const result = await checkPluginUpdate(api, p.id)
        if (useAuth.getState().client !== api) return
        if (result.hasUpdate) store.applySelfUpdate(p.id, result.remoteVersion)
      } else {
        await store.refreshRegistryUpdates(api, usePlugins.getState().plugins, { force: true })
        if (useAuth.getState().client !== api) return
        const error = usePluginUpdates.getState().error
        if (error) throw new Error(error)
      }
      const info = usePluginUpdates.getState().updates[p.id]
      toast(info ? `「${p.name}」有新版 v${info.version}` : `「${p.name}」已是最新版`)
    }
    void check().catch((e: unknown) =>
      toast('检查更新失败', 'error', e instanceof Error ? e.message : undefined)
    )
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
      if (isCurrent()) await load()
    }
    if (!isCurrent()) return
    usePluginUpdates.getState().clearUpdate(plugin.id)
    return version
  }
  const onUpdate = (id: string) => {
    const p = pluginById(id)
    const api = useAuth.getState().client
    if (!p || !api) return
    const info = usePluginUpdates.getState().updates[p.id]
    if (!info) return
    void installUpdate(api, p, info)
      .then((version) => {
        if (version) toast(`「${p.name}」已更新至 v${version}`, 'success')
      })
      .catch((e: unknown) => toast('更新失败', 'error', e instanceof Error ? e.message : undefined))
  }
  const onUpdateAll = () => {
    const api = useAuth.getState().client
    if (!api) return
    const run = async () => {
      let done = 0
      for (const [id, info] of Object.entries(usePluginUpdates.getState().updates)) {
        const plugin = pluginById(id)
        if (plugin && (await installUpdate(api, plugin, info))) done++
      }
      if (useAuth.getState().client === api) toast(`已更新 ${done} 个扩展`, 'success')
    }
    void run().catch((e: unknown) =>
      toast('批量更新失败', 'error', e instanceof Error ? e.message : undefined)
    )
  }
  const onReinstall = async (id: string) => {
    const plugin = pluginById(id)
    const api = useAuth.getState().client
    if (!plugin || !api || reinstalling) return
    setReinstalling(id)
    try {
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
    } catch (error) {
      toast('重新安装失败', 'error', error instanceof Error ? error.message : undefined)
    } finally {
      setReinstalling(null)
    }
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
        <ExtensionsStore active={active} onBack={() => show('manage')} />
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
          reinstalling={reinstalling}
          onUpload={onUpload}
          onRefresh={() => void load()}
          onCleanup={onCleanup}
          onOpenStore={() => show('store')}
        />
      )}
    </div>
  )
}

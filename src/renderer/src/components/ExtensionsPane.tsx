import { useCallback, useEffect, useMemo, useState } from 'react'
import { isDisplayable, type JSPlugin } from '@shared/plugin'
import { useAuth } from '@/state/useAuth'
import { useOrderedPlugins, usePlugins } from '@/state/usePlugins'
import { toast } from '@/state/useToasts'
import type { InstalledExt } from '@/lib/extensions'
import { pluginToInstalledExt } from '@/lib/plugin-view'
import { togglePlugin, uninstallPlugin } from '@/lib/plugin-actions'
import {
  checkPluginUpdate,
  cleanupPluginStorage,
  installFromRegistry,
  refreshRegistry,
  updateAllPlugins,
  updatePlugin,
  uploadPlugin
} from '@/api/plugins'
import { ExtensionsManage } from './ExtensionsManage'
import { ExtensionsStore } from './ExtensionsStore'

export function ExtensionsPane({
  active,
  onOpenExtension,
  onShowSection
}: {
  active: boolean
  onOpenExtension: (id: string) => void
  onShowSection: () => void
}) {
  const [view, setView] = useState<'manage' | 'store'>('manage')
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
  const [updates, setUpdates] = useState<Record<number, string>>({})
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
    if (active && client) void load()
  }, [active, client, load])

  const toExt = useCallback(
    (p: JSPlugin): InstalledExt =>
      pluginToInstalledExt(p, {
        pinned: keepAlive.includes(p.entryPath),
        update: updates[p.id]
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
    void checkPluginUpdate(api, p.id)
      .then((res) => {
        if (res.hasUpdate) {
          setUpdates((prev) => ({ ...prev, [p.id]: res.remoteVersion }))
          toast(`「${p.name}」有新版 v${res.remoteVersion}`)
        } else {
          toast(`「${p.name}」已是最新版`)
        }
      })
      .catch((e: unknown) =>
        toast('检查更新失败', 'error', e instanceof Error ? e.message : undefined)
      )
  }
  const onUpdate = (id: string) => {
    const p = pluginById(id)
    const api = useAuth.getState().client
    if (!p || !api) return
    void updatePlugin(api, p.id)
      .then((updated) => {
        usePlugins.getState().applyUpdated(updated)
        setUpdates((prev) => {
          const next = { ...prev }
          delete next[p.id]
          return next
        })
        toast(`「${p.name}」已更新至 v${updated.version}`, 'success')
      })
      .catch((e: unknown) => toast('更新失败', 'error', e instanceof Error ? e.message : undefined))
  }
  const onUpdateAll = () => {
    const api = useAuth.getState().client
    if (!api) return
    void updateAllPlugins(api)
      .then((res) => {
        toast(`已更新 ${res.updated} 个扩展，跳过 ${res.skipped} 个`, 'success')
        setUpdates({})
        return load()
      })
      .catch((e: unknown) =>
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
      setUpdates((prev) => {
        const next = { ...prev }
        delete next[plugin.id]
        return next
      })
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

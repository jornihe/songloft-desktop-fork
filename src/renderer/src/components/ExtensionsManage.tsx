import { useRef, useState } from 'react'
import { Switch } from '@headlessui/react'
import { toggleExtensionPin, useExtensionPins } from '@/state/extension-pins'
import type { InstalledExt } from '@/lib/extensions'
import { Icon } from './ui/Icon'
import { ExtIcon } from './ui/ExtIcon'
import { Tooltip } from './ui/Tooltip'
import { ExtDetailModal } from './ExtDetailModal'
import { ConfirmDialog } from './ConfirmDialog'

export function ExtensionsManage({
  exts,
  loading,
  error,
  canOpen,
  onOpenExtension,
  onToggle,
  onTogglePin,
  onMove,
  onCheckUpdate,
  onUpdate,
  onUpdateAll,
  onUninstall,
  onReinstall,
  installAction,
  onUpload,
  onRefresh,
  onCleanup,
  onOpenStore
}: {
  exts: InstalledExt[]
  loading: boolean
  error: string | null
  canOpen: ReadonlySet<string>
  onOpenExtension: (id: string) => void
  onToggle: (id: string, enabled: boolean) => void
  onTogglePin: (id: string) => void
  onMove: (from: number, to: number) => void
  onCheckUpdate: (id: string) => void
  onUpdate: (id: string) => void
  onUpdateAll: () => void
  onUninstall: (id: string) => void
  onReinstall: (id: string) => void
  installAction: { id: string; kind: 'update' | 'reinstall' } | null
  onUpload: (file: File) => void
  onRefresh: () => void
  onCleanup: () => void
  onOpenStore: () => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const dragIndex = useRef<number | null>(null)
  const pins = useExtensionPins()
  const [detailId, setDetailId] = useState<string | null>(null)
  const [confirmCleanup, setConfirmCleanup] = useState(false)
  const detail = exts.find((entry) => entry.id === detailId) ?? null
  const enabledCount = exts.filter((entry) => entry.status !== 'disabled').length
  const pendingUpdates = exts.filter((entry) => entry.update).length
  const toggle = (id: string) =>
    onToggle(id, exts.find((entry) => entry.id === id)?.status === 'disabled')
  const togglePin = onTogglePin
  const checkUpdate = (id: string) => {
    if (exts.find((entry) => entry.id === id)?.update) onUpdate(id)
    else onCheckUpdate(id)
  }

  return (
    <div className="flex flex-1 flex-col gap-3 mt-3 pb-2.5">
      {/* 页头：标题 + 统计副标题；右上角「扩展商店」是商店的唯一入口，与商店页头
          左上角的「扩展管理」互为原路返回（一进一出都在同一个角上） */}
      <div className="flex flex-none items-start justify-between gap-3">
        <div>
          <div className="text-ink-3 mt-0.5 text-ui">
            {loading
              ? '正在读取已安装扩展…'
              : exts.length > 0
                ? `${exts.length} 个已安装 · ${enabledCount} 个启用中`
                : '还没有安装扩展'}
          </div>
        </div>
        <button className="ext-btn primary" onClick={onOpenStore}>
          <Icon name="i-store" />
          扩展商店
        </button>
      </div>

      {/* 工具栏按语义分两组：左 = 「喂进来的」（上传添加 + 全部更新待办），
          右 = 「收尾用的」（刷新 + 清理卸载残留）——清理是破坏性动作，
          弹性空隙把它推离左侧高频操作区，且放最末殿后；刷新是低频查错，居右符合列表页惯例 */}
      <div className="flex flex-none items-center gap-1.5">
        <button className="ext-btn" onClick={() => fileRef.current?.click()}>
          <Icon name="i-upload" />
          上传插件
        </button>
        {/* 没有待更新就灰着：按钮亮不亮本身就是「有没有更新」的状态指示 */}
        <Tooltip content={pendingUpdates ? `${pendingUpdates} 个扩展有可用更新` : '没有可用的更新'}>
          <button
            className="ext-btn"
            disabled={pendingUpdates === 0 || installAction !== null}
            onClick={onUpdateAll}
          >
            <Icon name="i-refresh" />
            全部更新
          </button>
        </Tooltip>
        <span className="flex-1"></span>
        <Tooltip content="重新读取已安装列表">
          <button className="ext-btn" disabled={loading} onClick={onRefresh}>
            <Icon name="i-refresh" />
            刷新
          </button>
        </Tooltip>
        <Tooltip content="移除已卸载扩展遗留的数据">
          <button className="ext-btn" onClick={() => setConfirmCleanup(true)}>
            <Icon name="i-trash" />
            清理卸载残留
          </button>
        </Tooltip>
        {/* 选文件必须由点击直接触发：input 常挂、只看不见；清空 value 让同一文件可重选 */}
        <input
          ref={fileRef}
          type="file"
          hidden
          accept=".zip"
          onChange={(ev) => {
            const file = ev.target.files?.[0]
            ev.target.value = '' // 同一文件可重选
            if (file) onUpload(file)
          }}
        />
      </div>

      {error ? (
        <div className="text-ink-3 flex flex-1 flex-col items-center justify-center gap-1.5 text-center">
          <Icon name="i-alert" className="text-danger h-6 w-6" />
          <div className="text-ui">扩展列表加载失败</div>
          <div className="text-label">{error}</div>
          <button className="ext-btn mt-1" onClick={onRefresh}>
            重试
          </button>
        </div>
      ) : exts.length === 0 && !loading ? (
        <div className="text-ink-3 flex flex-1 flex-col items-center justify-center gap-1.5 text-center">
          <Icon name="i-puzzle" className="text-ink-3 h-6 w-6" />
          <div className="text-ui">还没有安装扩展</div>
          <div className="text-label">右上角「扩展商店」里能直接装，也可以上传本地插件包</div>
        </div>
      ) : (
        <div className="ext-grid flex-1 content-start">
          {exts.map((entry, index) => {
            const enabled = entry.status !== 'disabled'
            const isPinned = pins.includes(entry.entryPath)
            const operation = installAction?.id === entry.id ? installAction.kind : null
            const update = operation ? operation === 'update' : Boolean(entry.update)
            return (
              <article
                key={entry.id}
                data-extension-card={entry.entryPath}
                className="ext-card ext-installed-card"
                draggable
                onDragStart={(event) => {
                  dragIndex.current = index
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('text/plain', entry.name)
                }}
                onDragOver={(event) => {
                  if (dragIndex.current !== null) event.preventDefault()
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  const from = dragIndex.current
                  dragIndex.current = null
                  if (from !== null && from !== index) onMove(from, index)
                }}
                onDragEnd={() => {
                  dragIndex.current = null
                }}
              >
                <div className="ext-card-top">
                  <ExtIcon
                    icon={entry.icon}
                    name={entry.name}
                    tone={entry.tone}
                    source="installed"
                  />
                  <div className="ext-card-title">
                    <span className="ext-card-name" title={entry.name}>
                      {entry.name}
                    </span>
                    <span className="ext-card-ver">v{entry.version}</span>
                  </div>
                  <Tooltip content={enabled ? '禁用' : '启用'}>
                    <Switch
                      checked={enabled}
                      aria-label={entry.name + ' 启用状态'}
                      onChange={(value) => onToggle(entry.id, value)}
                      className={enabled ? 'switch on' : 'switch'}
                    />
                  </Tooltip>
                </div>
                {entry.desc ? (
                  <p className="ext-card-desc" title={entry.desc}>
                    {entry.desc}
                  </p>
                ) : null}
                {entry.status === 'error' ? (
                  <div className="ext-card-tags">
                    <span className="ext-badge warn">运行异常</span>
                  </div>
                ) : null}
                <div className="ext-card-foot">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canOpen.has(entry.id) ? (
                      <button
                        className="ext-btn"
                        aria-label={'打开扩展：' + entry.name}
                        onClick={() => onOpenExtension(entry.id)}
                      >
                        打开
                      </button>
                    ) : null}
                    <button
                      className="ext-btn"
                      aria-label={'扩展详情：' + entry.name}
                      onClick={() => setDetailId(entry.id)}
                    >
                      详情
                    </button>
                    <button
                      type="button"
                      className={update ? 'ext-btn update' : 'ext-btn'}
                      aria-label={(update ? '更新扩展：' : '重装扩展：') + entry.name}
                      title={entry.update ? `更新至 v${entry.update}` : undefined}
                      aria-busy={operation !== null}
                      disabled={installAction !== null}
                      onClick={() => (update ? onUpdate(entry.id) : onReinstall(entry.id))}
                    >
                      {operation === 'update'
                        ? '更新中…'
                        : operation === 'reinstall'
                          ? '重装中…'
                          : update
                            ? '更新'
                            : '重装'}
                    </button>
                    <button
                      type="button"
                      className="ext-btn danger"
                      disabled={operation !== null}
                      aria-label={'卸载扩展：' + entry.name}
                      onClick={() => onUninstall(entry.id)}
                    >
                      卸载
                    </button>
                  </div>
                  {canOpen.has(entry.id) || isPinned ? (
                    <Tooltip content={isPinned ? '取消固定' : '固定到工具栏'}>
                      <button
                        className="extension-tool extension-pin"
                        type="button"
                        aria-label={'固定到工具栏：' + entry.name}
                        aria-pressed={isPinned}
                        onClick={() => toggleExtensionPin(entry.entryPath)}
                      >
                        <Icon name="i-pin" />
                      </button>
                    </Tooltip>
                  ) : null}
                </div>
              </article>
            )
          })}
        </div>
      )}

      {detail ? (
        <ExtDetailModal
          ext={detail}
          onClose={() => setDetailId(null)}
          actions={
            <>
              <button className="ext-btn" onClick={() => toggle(detail.id)}>
                <Icon name="i-switch" />
                {detail.status === 'disabled' ? '启用' : '禁用'}
              </button>
              <button className="ext-btn" onClick={() => togglePin(detail.id)}>
                <Icon name="i-pin" />
                常驻运行
                {detail.pinned ? <Icon name="i-check" /> : null}
              </button>
              <button
                className="ext-btn"
                disabled={installAction !== null}
                onClick={() => checkUpdate(detail.id)}
              >
                <Icon name={detail.update ? 'i-download' : 'i-refresh'} />
                {detail.update ? `更新至 v${detail.update}` : '检查更新'}
              </button>
              {/* 卸载先收起详情，确认弹窗再问一次；真删仍在确认回调里 */}
              <button
                className="ext-btn danger"
                disabled={installAction?.id === detail.id}
                onClick={() => {
                  setDetailId(null)
                  onUninstall(detail.id)
                }}
              >
                <Icon name="i-trash" />
                卸载
              </button>
            </>
          }
        />
      ) : null}
      {confirmCleanup ? (
        <ConfirmDialog
          title="清理卸载残留"
          content="请确认是否清理已卸载扩展残留的数据？清理后无法恢复！"
          confirmLabel="清理"
          danger
          onConfirm={() => {
            onCleanup()
            setConfirmCleanup(false)
          }}
          onClose={() => setConfirmCleanup(false)}
        />
      ) : null}
    </div>
  )
}

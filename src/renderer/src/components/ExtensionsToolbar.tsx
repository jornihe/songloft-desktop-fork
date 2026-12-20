import { useEffect } from 'react'
import { Popover, PopoverButton, PopoverPanel, Switch } from '@headlessui/react'
import { isDisplayable } from '@shared/plugin'
import { pluginToInstalledExt } from '@/lib/plugin-view'
import { togglePlugin } from '@/lib/plugin-actions'
import { useAuth } from '@/state/useAuth'
import { toggleExtensionPin, useExtensionPins } from '@/state/extension-pins'
import { useOrderedPlugins, usePlugins } from '@/state/usePlugins'
import { ExtIcon } from './ui/ExtIcon'
import { Icon } from './ui/Icon'
import { Tooltip } from './ui/Tooltip'

/** webview 内的点击不会冒泡到宿主。仅在菜单展开时监听，并把焦点留给插件页。 */
function CloseOnFocusLeave({ close }: { close: (target: HTMLElement) => void }) {
  useEffect(() => {
    // 传入非聚焦目标，避免把焦点抢回按钮或再次触发 webview 的异步聚焦。
    const dismiss = () => close(document.body)
    const onFocus = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && event.target.tagName === 'WEBVIEW') {
        dismiss()
      }
    }
    document.addEventListener('focus', onFocus, true)
    window.addEventListener('blur', dismiss)
    return () => {
      document.removeEventListener('focus', onFocus, true)
      window.removeEventListener('blur', dismiss)
    }
  }, [close])
  return null
}

export function ExtensionsToolbar({
  onOpen,
  onMusic,
  onBackToExtensions,
  activeId
}: {
  onOpen: (id: string) => void
  onMusic?: () => void
  onBackToExtensions?: () => void
  activeId?: string | null
}) {
  const client = useAuth((state) => state.client)
  const plugins = useOrderedPlugins()
  const loading = usePlugins((state) => state.loading)
  const error = usePlugins((state) => state.error)
  const pins = useExtensionPins()

  useEffect(() => {
    if (client)
      void usePlugins
        .getState()
        .load()
        .catch(() => undefined)
  }, [client])

  const entries = plugins.map((plugin) => ({
    plugin,
    entry: pluginToInstalledExt(plugin),
    canOpen: isDisplayable(plugin)
  }))
  const pinned = pins.flatMap((id) => entries.find(({ entry }) => entry.entryPath === id) ?? [])
  const menuEntries = [...pinned, ...entries.filter(({ entry }) => !pins.includes(entry.entryPath))]

  return (
    <div className="extension-toolbar">
      <div className="extension-pins" aria-label="已固定扩展">
        {pinned
          .filter(({ canOpen }) => canOpen)
          .slice(0, 5)
          .map(({ entry }) => {
            const returnToMusic = entry.id === activeId ? onMusic : undefined
            return (
              <Tooltip key={entry.entryPath} content={returnToMusic ? '返回音乐' : entry.name}>
                <button
                  className="extension-tool"
                  type="button"
                  aria-current={returnToMusic ? 'page' : undefined}
                  aria-label={
                    returnToMusic ? `返回音乐：${entry.name}` : `打开已固定扩展：${entry.name}`
                  }
                  onClick={returnToMusic ?? (() => onOpen(entry.id))}
                >
                  <ExtIcon
                    icon={entry.icon}
                    name={entry.name}
                    tone={entry.tone}
                    source="installed"
                    size={18}
                  />
                </button>
              </Tooltip>
            )
          })}
      </div>
      {onBackToExtensions ? (
        <Tooltip content="返回扩展">
          <button
            className="extension-tool"
            type="button"
            aria-label="返回扩展"
            onClick={onBackToExtensions}
          >
            <Icon name="i-back" />
          </button>
        </Tooltip>
      ) : null}
      <Popover className="relative">
        <Tooltip content="扩展">
          <PopoverButton className="extension-tool" type="button" aria-label="打开扩展菜单">
            <Icon name="i-puzzle" />
          </PopoverButton>
        </Tooltip>
        <PopoverPanel className="extension-popover" aria-label="扩展菜单">
          {({ close }) => (
            <>
              <CloseOnFocusLeave close={close} />
              <div className="extension-popover-heading">扩展</div>
              <div className="extension-popover-list">
                {menuEntries.map(({ plugin, entry, canOpen }) => {
                  const isPinned = pins.includes(entry.entryPath)
                  const enabled = plugin.status !== 'inactive'
                  return (
                    <div className="extension-popover-item" key={entry.entryPath}>
                      <button
                        className="extension-launch"
                        type="button"
                        disabled={!canOpen}
                        aria-label={`打开扩展：${entry.name}`}
                        onClick={() => {
                          close()
                          onOpen(entry.id)
                        }}
                      >
                        <ExtIcon
                          icon={entry.icon}
                          name={entry.name}
                          tone={entry.tone}
                          source="installed"
                          size={18}
                        />
                        <span className="truncate">{entry.name}</span>
                      </button>
                      <Tooltip content={isPinned ? '取消固定' : '固定到工具栏'}>
                        <button
                          className="extension-tool extension-pin"
                          type="button"
                          aria-label={`固定到工具栏：${entry.name}`}
                          aria-pressed={isPinned}
                          disabled={!canOpen && !isPinned}
                          onClick={() => toggleExtensionPin(entry.entryPath)}
                        >
                          <Icon name="i-pin" />
                        </button>
                      </Tooltip>
                      <Switch
                        checked={enabled}
                        className={enabled ? 'switch on' : 'switch'}
                        aria-label={`${entry.name} 启用状态`}
                        onChange={(value) => togglePlugin(plugin, value)}
                      />
                    </div>
                  )
                })}
                {!menuEntries.length ? (
                  <p className="text-ink-3 px-2 py-1.5 text-label">
                    {loading ? '正在读取扩展…' : error || '没有已安装的扩展'}
                  </p>
                ) : null}
              </div>
              {onMusic ? (
                <div className="extension-popover-actions">
                  <button
                    className="extension-launch"
                    type="button"
                    onClick={() => {
                      close()
                      onMusic()
                    }}
                  >
                    <Icon name="i-home" />
                    返回音乐
                  </button>
                </div>
              ) : null}
            </>
          )}
        </PopoverPanel>
      </Popover>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import { NETEASE_PLUGIN } from '@/api/netease'
import { isLynxPlugin, PLUGIN_PARTITION, pluginPageUrl, type JSPlugin } from '@shared/plugin'
import type { Song } from '@shared/types'
import { getSong } from '@/api/endpoints'
import {
  authTokenScript,
  handlePluginHostCall,
  pluginPlayerState,
  type PluginHostContext,
  type PluginHostRequest
} from '@/lib/plugin-host-bridge'
import {
  registerExtensionView,
  reportExtensionMedia,
  syncExtensionFocus,
  unregisterExtensionView
} from '@/state/audio-focus'
import { usePlayer } from '@/state/usePlayer'
import { useExtensionRuntime, usePlugins } from '@/state/usePlugins'
import { useAuth } from '@/state/useAuth'
import { Icon } from './ui/Icon'
import { ExtensionsToolbar } from './ExtensionsToolbar'
import { TitlebarHomeButton } from './TitlebarHomeButton'
import { Tooltip } from './ui/Tooltip'

/** 宿主桥：guest → 宿主只走 console 通道（preload 被主进程移除，见 windows.ts） */
const HOST_CALL_MARKER = '__SONGLOFT_PLUGIN_HOST_CALL__'

/**
 * 注入 guest 的桥接脚本。
 *
 * ★ 只读地包一层 `window.postMessage`：Lynx 回退页的 shim 把 hostCall 发到
 *   `window.parent.postMessage`，而 webview 的 guest 是顶层文档（parent === window），
 *   所以在这里就能截到，再借 console 送回宿主。
 * ★ 回程**不用** postMessage：shim 只收来自 iframe parent 的消息（它判了 event.source），
 *   guest 自己发的会被丢掉。直接对 `<lynx-view>` 调 `sendGlobalEvent` 才送得进去。
 * ★ `<lynx-view>` 由 web-core 异步创建；先排队，等元素出现再 flush，超时就丢弃，
 *   不让一个没渲染成功的插件把队列一直挂着。
 */
const BRIDGE_SCRIPT = `(() => {
  if (window.__songloftHostBridge) return
  var original = window.postMessage.bind(window)
  window.postMessage = function (message, targetOrigin, transfer) {
    if (message && typeof message === 'object' && message.type === 'songloft-host-call') {
      try { console.log('${HOST_CALL_MARKER}' + JSON.stringify(message)) } catch (_) {}
    }
    return original(message, targetOrigin, transfer)
  }
  var pending = []
  var timer = null
  var view = function () { return document.getElementById('plugin-view') }
  function enqueue(fn) {
    pending.push(fn)
    if (timer) return
    timer = setInterval(function () {
      var lv = view()
      if (!lv) return
      clearInterval(timer); timer = null
      for (var i = 0; i < pending.length; i++) {
        try { pending[i](lv) } catch (_) {}
      }
      pending = []
    }, 120)
    setTimeout(function () {
      if (timer) { clearInterval(timer); timer = null; pending = [] }
    }, 10000)
  }
  window.__songloftHostBridge = {
    push: function (event, data) {
      enqueue(function (lv) {
        lv.sendGlobalEvent('SongloftPluginBridge.push', [{ event: event, data: JSON.stringify(data) }])
      })
    },
    reply: function (callId, result) {
      enqueue(function (lv) {
        lv.sendGlobalEvent('SongloftPluginBridge.hostReply', [{ callId: callId, result: JSON.stringify(result) }])
      })
    },
    theme: function (theme) {
      enqueue(function (lv) {
        lv.globalProps = Object.assign({}, lv.globalProps || {}, { theme: theme })
      })
    }
  }
})()`

type WebviewEl = HTMLElement & {
  executeJavaScript?: (script: string) => Promise<unknown>
  insertCSS?: (css: string) => Promise<string>
  isLoading?: () => boolean
  /** Electron webview 元素方法：静音这一格 guest（不动播放状态，也不卸载页面） */
  setAudioMuted?: (muted: boolean) => void
}

/** 宿主桥的依赖接真 store：播放器取当前快照，歌曲按 id 从后端补 */
const pluginHostContext: PluginHostContext = {
  getPlayer: () => usePlayer.getState(),
  resolveSongs: async (ids) => {
    const client = useAuth.getState().client
    if (!client) return []
    const rows = await Promise.all(ids.map((id) => getSong(client, id).catch(() => null)))
    return rows.filter((row): row is Song => row !== null)
  }
}

/** 状态变更的节流键：与原 renderer 同款，不含 currentTime（进度有专门的订阅） */
function playerSignature(state: ReturnType<typeof usePlayer.getState>): string {
  const song = state.currentSong()
  return [state.cursor, state.playing, song?.id ?? '', state.playMode, state.queue.length].join('|')
}

const runScript = (view: WebviewEl | null, script: string) => {
  const promise = view?.executeJavaScript?.(script)
  void promise?.catch(() => {})
}

const pushPlayerState = (view: WebviewEl | null) => {
  const json = JSON.stringify(pluginPlayerState(usePlayer.getState()))
  runScript(view, `window.__songloftHostBridge?.push('playerState', ${JSON.stringify(json)})`)
}

const pushTheme = (view: WebviewEl | null) => {
  const theme = document.documentElement.dataset.mode === 'dark' ? 'dark' : 'light'
  runScript(view, `window.__songloftHostBridge?.theme(${JSON.stringify(theme)})`)
}

/** tab 显示优先级：常驻(0) > 运行中(1)。数值越小越靠前，空间不足时从队尾
 *  （低优先级）开始收纳进折叠菜单。停用 / 异常在进 tab 前就已被过滤掉 */
function PluginWebView({ plugin }: { plugin: JSPlugin }) {
  const accessToken = useAuth((state) => state.accessToken)
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const viewRef = useRef<HTMLElement | null>(null)
  const runtime = useExtensionRuntime(plugin.entryPath)
  /**
   * 插件页 URL：**只在挂载那一次算**（useState 初值）。
   *
   * ★ `<webview src>` 的属性一变就会导航 —— 跟 `key` 变是同一件事，都是把页面推倒重来。
   *   从前它写在 `useMemo` 里、依赖 `theme` / `accessToken`：换一次明暗、token 到期刷新
   *   一次，用户正在用的扩展就白屏重载一次（插件页 HTML 是 no-cache，每次都是真冷启动）。
   *   这两条现在各有自己的「不重载」通道：
   *     · 主题 → 既有桥接推送（pushTheme + globalProps.theme，见下面的 MutationObserver）
   *     · token → authTokenScript 注入 localStorage（见 lib/plugin-host-bridge）
   *
   * ★ 「要不要换页」由调用处给的 key 决定（插件 / 版本 / 服务器），不是这里的依赖数组。
   *   用 useState 而非 useMemo 还挡住另一种意外：列表刷新时 `plugin` 会换引用，
   *   useMemo 会重算并把「当时最新的 token」拼进 URL —— 那同样是偷偷重载一次。
   *
   * ★ theme / token 只做首帧初值：URL 里的 token 会被后端 auth-bridge 读进 localStorage
   *   后自己清掉，之后以注入为准。
   */
  const [src] = useState(() => {
    const { baseUrl, accessToken: initialToken } = useAuth.getState()
    const theme = document.documentElement.dataset.mode === 'dark' ? 'dark' : 'light'
    const url = pluginPageUrl(plugin, { baseUrl: baseUrl ?? '', accessToken: initialToken, theme })
    if (!url) return ''
    /*
     * 插件换了包就换一个 URL：主进程收到列表签名变化后会清插件会话缓存，但那是异步的；
     * 带上版本/更新时间后，即使清缓存稍慢一步，这一跳也不会命中旧 bundle。
     */
    const stamp = `${plugin.id}:${plugin.version}:${plugin.updatedAt ?? ''}`
    return `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(stamp)}`
  })
  // 渲染模式只由后端声明决定；空串按普通 webview 处理（与 shared/plugin 的判定同源）
  const renderEngine = isLynxPlugin(plugin) ? 'lynx' : 'webview'
  const compactNetease = plugin.entryPath === NETEASE_PLUGIN && renderEngine === 'webview'

  useEffect(() => {
    setState('loading')
  }, [src, attempt])

  useEffect(() => {
    const element = viewRef.current
    if (!element || !src) return
    const view = element as WebviewEl
    const ready = () => {
      runScript(view, BRIDGE_SCRIPT)
      if (compactNetease) {
        void view.insertCSS?.('html { zoom: 0.85; }').catch(() => {})
      }
    }
    const done = () => {
      setState('ready')
      runScript(view, BRIDGE_SCRIPT)
      pushTheme(view)
      /*
       * 页面就绪时 store 里的 token 可能已经比 URL 上那份新（加载期间刷新过）：
       * 补一次最新值，别让插件用着挂载瞬间的旧 token 去发第一批请求。
       */
      const tokenScript = authTokenScript(useAuth.getState().accessToken)
      if (tokenScript) runScript(view, tokenScript)
      pushPlayerState(view)
      /*
       * ★ 相位对齐：音乐正在放的时候新打开一个扩展，页面首帧只会看到一份 playerState，
       *   不会自己知道该让路 —— 少了这一下，扩展一加载就会和音乐一起响（见 state/audio-focus）。
       */
      syncExtensionFocus(plugin.entryPath)
    }
    /*
     * 扩展页的媒体起停（guest 级事件，与扩展自己怎么写页面无关）：
     *   · 起播 → 记进运行时状态，并告诉焦点分发「扩展开始出声了」（音乐在放就由它让路）；
     *   · 暂停/放完 → 只登记状态。**不**据此恢复音乐：后起者胜，没有「扩展停了自动续播」这回事。
     */
    const onMediaStart = () => {
      usePlugins.getState().setRuntime(plugin.entryPath, { playing: true })
      reportExtensionMedia(true)
    }
    const onMediaPause = () => {
      usePlugins.getState().setRuntime(plugin.entryPath, { playing: false })
      reportExtensionMedia(false)
    }
    const fail = (event: Event) => {
      // -3 = ERR_ABORTED：换页/重登导致的导航取消，不是真的失败
      if ((event as Event & { errorCode?: number }).errorCode === -3) return
      setState('error')
    }
    const gone = () => setState('error')
    const onConsole = (event: Event) => {
      const message = (event as Event & { message?: string }).message ?? ''
      if (!message.startsWith(HOST_CALL_MARKER)) return
      let req: PluginHostRequest
      try {
        req = JSON.parse(message.slice(HOST_CALL_MARKER.length)) as PluginHostRequest
      } catch {
        return
      }
      void handlePluginHostCall(req, pluginHostContext).then((reply) => {
        const callId = JSON.stringify(req.id ?? null)
        const result = JSON.stringify(JSON.stringify(reply))
        runScript(view, `window.__songloftHostBridge?.reply(${callId}, ${result})`)
      })
    }
    // 先登记元素，焦点分发才能在相位变化时找到它（推送时机在 dom-ready 之后，见 done）
    registerExtensionView(plugin.entryPath, view)
    view.addEventListener('dom-ready', ready)
    view.addEventListener('did-finish-load', done)
    view.addEventListener('did-fail-load', fail)
    view.addEventListener('render-process-gone', gone)
    view.addEventListener('console-message', onConsole)
    view.addEventListener('media-started-playing', onMediaStart)
    view.addEventListener('media-paused', onMediaPause)
    // 极快返回时事件可能早于 effect 挂上：兜底查一次（只把 loading 翻成 ready）
    const timer = window.setTimeout(() => {
      if (view.isLoading?.() === false) setState((prev) => (prev === 'loading' ? 'ready' : prev))
    }, 600)
    return () => {
      window.clearTimeout(timer)
      view.removeEventListener('dom-ready', ready)
      view.removeEventListener('did-finish-load', done)
      view.removeEventListener('did-fail-load', fail)
      view.removeEventListener('render-process-gone', gone)
      view.removeEventListener('console-message', onConsole)
      view.removeEventListener('media-started-playing', onMediaStart)
      view.removeEventListener('media-paused', onMediaPause)
      /*
       * 注销 + 清运行时：切扩展 / 关掉这个页面之后，那个 webview 就没了，
       * 「它还在不在出声」这件事没有意义了。留着会在扩展侧栏留下一个假的「播放中」。
       */
      unregisterExtensionView(plugin.entryPath)
      usePlugins.getState().clearRuntime(plugin.entryPath)
    }
    // plugin.entryPath 在组件生命周期里恒定（调用处的 key 保证换插件必然重挂），
    // 列进依赖只是为了让 lint 看得见「这里用的是谁的 entryPath」。
  }, [src, attempt, plugin.entryPath, compactNetease])

  /*
   * token 刷新走注入、不走重载：auth-bridge 写入的那个 localStorage 键就是插件 SDK 的
   * token 源，每次请求都重读（见 lib/plugin-host-bridge 的 authTokenScript）。只在页面
   * 就绪后注入 —— 加载中 executeJavaScript 会静默失败，而 done() 那边已经补过一次。
   */
  useEffect(() => {
    if (state !== 'ready') return
    const script = authTokenScript(accessToken)
    if (script) runScript(viewRef.current as WebviewEl | null, script)
  }, [state, accessToken])

  /*
   * 手动静音：静的是这一格 guest（不动播放状态，也不卸载页面）。
   * webview 重建后新元素默认不静音，所以 state 进 ready 时也要重新落一次。
   *
   * ★ 必须等 `ready` 才调：`setAudioMuted` 内部要取 webContentsId，而 guest 在
   *   `dom-ready` 之前还没 attach —— 提前调用会**抛异常**（不是静默失败），
   *   整个扩展面会因此被 React 卸载掉（实测：点开扩展页直接白屏）。
   *   try/catch 是给 attach 与 state 之间的最后一段窗口兜底。
   */
  useEffect(() => {
    if (state !== 'ready') return
    const view = viewRef.current as WebviewEl | null
    if (!view?.setAudioMuted) return
    try {
      view.setAudioMuted(runtime.muted)
    } catch {
      /* guest 尚未 attach 完：下一次进 ready 会重新落 */
    }
  }, [runtime.muted, state])

  // 播放状态变化才推，进度不进签名（原 renderer 同款节流）
  useEffect(() => {
    let previous = playerSignature(usePlayer.getState())
    return usePlayer.subscribe((next) => {
      const signature = playerSignature(next)
      if (signature === previous) return
      previous = signature
      pushPlayerState(viewRef.current as WebviewEl | null)
    })
  }, [])

  // 主题变化走 DOM 属性（换肤改的是 documentElement 上的 data-mode）
  useEffect(() => {
    const observer = new MutationObserver(() => pushTheme(viewRef.current as WebviewEl | null))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode'] })
    return () => observer.disconnect()
  }, [])

  // 铺满整个内容区：不带圆角/边框（圆角会在四角露出底色，看起来像残留 padding）
  const shell = 'bg-surface relative h-full min-h-[430px] overflow-hidden'
  if (!src) {
    return (
      <div className={shell} data-render-engine={renderEngine}>
        <div
          className="plugin-view-overlay absolute inset-0 grid place-items-center"
          data-state="error"
        >
          <div className="text-ink-3 text-ui">此插件没有可打开的页面</div>
        </div>
      </div>
    )
  }

  return (
    <div className={shell}>
      {/* allowpopups 必须落成 **attribute**：Electron 的 webview 在 attach 时读属性，
          而 React 19 对 custom element 的布尔 prop 走 property 赋值，DOM 上不留痕迹。
          传字符串（非空即开）才真正生效。 */}
      <webview
        key={`${src}#${attempt}`}
        ref={viewRef}
        src={src}
        partition={PLUGIN_PARTITION}
        // allowpopups 必须落成 **attribute**：Electron 的 webview 在 attach 时读属性，
        // 而 React 19 对这个布尔 prop 走 property 赋值，DOM 上不留痕迹（探针实测）。
        // 传字符串再断回 boolean：运行时是字符串，React 才会把它渲染成属性。
        allowpopups={'true' as unknown as boolean}
        data-render-engine={renderEngine}
        className="h-full w-full"
      />
      {state !== 'ready' ? (
        <div
          className="plugin-view-overlay bg-surface-2 absolute inset-0 grid place-items-center"
          data-state={state}
        >
          {state === 'loading' ? (
            <div className="text-ink-3 flex flex-col items-center gap-2 text-ui">
              <span className="border-line border-t-accent h-5 w-5 animate-spin rounded-full border-2" />
              正在加载插件页面…
            </div>
          ) : (
            <div className="text-ink-3 flex flex-col items-center gap-2 text-ui">
              <div>插件页面加载失败</div>
              <button className="ext-btn" onClick={() => setAttempt((n) => n + 1)}>
                重试
              </button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}

export function ExtendedMode({
  active = false,
  onHome,
  onGotoNormal,
  onBackToExtensions,
  selectedId,
  onOpenExtension
}: {
  active?: boolean
  onHome: () => void
  onGotoNormal: () => void
  onBackToExtensions: () => void
  selectedId: string | null
  onOpenExtension: (id: string) => void
}) {
  const server = useAuth((state) => state.baseUrl)
  const selectedPlugin = usePlugins((state) =>
    state.plugins.find((plugin) => String(plugin.id) === selectedId)
  )
  useEffect(() => {
    if (active && selectedPlugin?.status === 'inactive') onGotoNormal()
  }, [active, selectedPlugin?.status, onGotoNormal])

  return (
    // ★ 原型这里自己画的是整张 .win 卡片（设计稿里一屏一个窗体）；
    //   真实应用外面已经有一层 .win，所以只留「铺满内容面」的职责。
    <div className="bg-surface flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="win-topbar titlebar items-center bg-surface border-line border-b flex gap-1.5 h-11 relative px-3.5 py-0">
        <TitlebarHomeButton onHome={onHome} />
        <button
          type="button"
          className="ext-btn [-webkit-app-region:no-drag]"
          onClick={onBackToExtensions}
        >
          <Icon name="i-back" />
          返回扩展
        </button>
        <div aria-hidden className="titlebar-gap flex-1 self-stretch" />
        {active ? (
          <ExtensionsToolbar
            activeId={selectedId}
            onOpen={onOpenExtension}
            onMusic={onGotoNormal}
          />
        ) : null}
        <div className="win-ctrls [&_.icon]:h-[13px] [&_.icon]:w-[13px] [&_button.close:hover]:bg-[#E5534B] [&_button.close:hover]:text-white [&_button:hover]:bg-surface-2 [&_button]:text-ink-2 [&_button]:grid [&_button]:h-6 [&_button]:place-items-center [&_button]:rounded-ctl [&_button]:w-6 items-center flex gap-0.5 ml-0.5">
          <Tooltip content="最小化">
            <button onClick={() => void window.songloft.window.minimize()}>
              <Icon name="i-min" />
            </button>
          </Tooltip>
          <Tooltip content="最大化">
            <button onClick={() => void window.songloft.window.toggleMaximize()}>
              <Icon name="i-max" />
            </button>
          </Tooltip>
          <Tooltip content="关闭">
            <button className="close" onClick={() => void window.songloft.window.close()}>
              <Icon name="i-close" />
            </button>
          </Tooltip>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 bg-surface-2">
          {selectedPlugin?.status === 'active' ? (
            <PluginWebView
              key={`${server}:${selectedPlugin.id}:${selectedPlugin.version}:${selectedPlugin.updatedAt}`}
              plugin={selectedPlugin}
            />
          ) : (
            <div className="text-ink-3 grid h-full place-items-center text-ui">扩展不可用</div>
          )}
        </div>
      </div>
    </div>
  )
}

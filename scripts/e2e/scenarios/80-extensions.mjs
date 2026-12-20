/**
 * 扩展面：管理 / 商店 / 订阅源 / 扩展页 webview。
 *
 * 断言口径：
 *   · 管理页卡片来自插件列表、顺序和状态；
 *   · 更新入口只在管理页高亮，安装成功后恢复「重装」，商店卡片保留「已安装」；
 *   · 管理卡片可以打开对应扩展的详情；
 *   · 订阅源弹窗里 GitHub 发现那张卡的 Token 不能回填（只显示「已配置（末尾 WXYZ）」）；
 *   · 扩展页是 <webview>（独立进程），判据是「挂上了 + 蒙层撤了」，只判挂上会漏掉一直转圈。
 */

import { atLeast, containsAll, equals, exactly, excludes } from '../lib/assert.mjs'

const openPluginMenu = (id) => ({
  id,
  title: '在插件页打开扩展菜单',
  cdpClick: '[aria-label="打开扩展菜单"]',
  expect: { extensionMenus: exactly(1), pluginWebviews: exactly(1) }
})

export default {
  id: '80-extensions',
  title: '扩展面：管理 / 商店 / 扩展页',
  reset: 'reload',
  steps: [
    {
      id: 'extensions-menu',
      title: '从顶栏打开扩展菜单',
      run: "window.__t.clickLabel('打开扩展菜单')",
      expect: { surface: exactly('native'), extensionMenus: exactly(1) }
    },
    {
      id: 'pin-extension',
      title: '固定「歌词补全」到扩展入口前',
      run: "window.__t.clickLabel('固定到工具栏：歌词补全')",
      probe: "window.__t.vis('[aria-label=打开已固定扩展：歌词补全]').length",
      expect: { probe: exactly(1) }
    },
    {
      id: 'settings-open',
      title: '进入设置',
      run: "window.__t.clickIcon('i-gear')",
      expect: { setTitle: exactly('设置') }
    },
    {
      id: 'extensions-manage',
      title: '切到扩展面：管理页三个插件',
      run: "window.__t.click('.set-nav button.n', '扩展')",
      timeoutMs: 12000,
      expect: {
        surface: exactly('native'),
        extCards: exactly(3),
        extNames: containsAll('电台时光机', '歌词补全', '豆瓣标签'),
        extBadges: containsAll('v2.0.1', 'v1.2.0', 'v0.9.3', '运行异常')
      }
    },
    {
      /*
       * 社区源插件包里没有 updateUrl，管理页过去只认单插件检查接口，永远看不到更新；
       * 注册表的 has_update 回填共享表，歌词补全卡片应在「重装」位置显示「更新」。
       * 注册表是异步拉的，断言靠轮询等到它出现（不是靠前面的 manage 步骤顺带命中）。
       */
      id: 'manage-update-action',
      title: '只有真实升级的歌词补全显示高亮更新，同版本的豆瓣标签保留重装',
      timeoutMs: 15000,
      probe: `({
        updates: window.__t.vis('[data-extension-card] button.update').map(b => b.getAttribute('aria-label')),
        reinstall: window.__t.textOf('[aria-label="重装扩展：豆瓣标签"]')
      })`,
      expect: { updates: equals('更新扩展：歌词补全'), reinstall: exactly('重装') }
    },
    {
      id: 'manage-detail',
      title: '从管理卡片打开豆瓣标签详情',
      run: "window.__t.clickLabel('扩展详情：豆瓣标签')",
      expect: {
        modals: exactly(1),
        modalText: containsAll('豆瓣标签', 'v0.9.3', '检查更新')
      }
    },
    {
      id: 'manage-detail-close',
      title: 'Esc 关闭扩展详情',
      run: "window.__t.key('Escape')",
      expect: { modals: exactly(0) }
    },
    {
      id: 'self-update-detail',
      title: '自带更新源也复核版本',
      run: "window.__t.clickLabel('扩展详情：电台时光机')",
      expect: { modalText: containsAll('电台时光机', '检查更新') }
    },
    {
      id: 'self-update-check',
      title: '手动检查同版本时提示已是最新版',
      run: "window.__t.clickIn('.exd-dialog', 'button', '检查更新')",
      probe: `window.__t.textOf('[aria-label="提示消息"]')`,
      expect: { probe: containsAll('「电台时光机」已是最新版') }
    },
    {
      id: 'self-update-close',
      title: '关闭自带更新源详情',
      run: "window.__t.key('Escape')",
      expect: { modals: exactly(0) }
    },
    {
      id: 'manage-update-complete',
      title: '通过 mock 升级歌词补全，版本刷新后按钮恢复重装',
      run: "window.__t.clickLabel('更新扩展：歌词补全')",
      probe: `window.__t.textOf('[aria-label="重装扩展：歌词补全"]:enabled')`,
      expect: { extBadges: containsAll('v1.3.0'), probe: exactly('重装') }
    },
    {
      id: 'extensions-store',
      title: '插件商店：安装入口与状态',
      run: "window.__t.click('button', '扩展商店')",
      timeoutMs: 15000,
      expect: {
        storeCards: exactly(4),
        storeNames: containsAll('封面墙', '歌词补全', '豆瓣标签', '专辑墙'),
        storeActions: containsAll('安装', '已安装', '入口冲突')
      }
    },
    {
      id: 'store-installed-state',
      title: '商店维持已安装状态',
      probe: "window.__t.vis('.ext-card button.update').length",
      expect: { probe: exactly(0) }
    },
    {
      id: 'store-detail-same-version',
      title: '商店详情过滤注册表误报的同版本更新',
      run: "window.__t.click('.ext-card', '豆瓣标签')",
      probe: "window.__t.texts('.exd-dialog .ext-badge')",
      expect: { modalText: containsAll('豆瓣标签', '已安装'), probe: excludes('可更新') }
    },
    {
      id: 'store-detail-close',
      title: '关闭商店详情',
      run: "window.__t.key('Escape')",
      expect: { modals: exactly(0) }
    },
    {
      id: 'store-refresh-preserves-list',
      title: '订阅源暂时无法连接时保留已显示的商店卡片',
      run: "window.__t.clickLabel('刷新扩展列表')",
      probe: "window.__t.texts('[role=status]')",
      expect: {
        storeCards: exactly(4),
        storeNames: containsAll('封面墙', '歌词补全'),
        probe: containsAll('部分扩展未能刷新')
      }
    },
    {
      id: 'source-menu',
      title: '来源下拉：全部 → GitHub 发现 → 各 URL 源',
      run: "window.__t.clickLabel('筛选订阅源')",
      probe: "window.__t.texts('.sel-pop .sel-opt .sel-lb')",
      expect: {
        probe: containsAll('全部订阅源', 'GitHub 发现', '官方源', '私有源')
      }
    },
    {
      id: 'source-menu-close',
      title: 'Esc 收起来源下拉',
      run: "window.__t.key('Escape')",
      expect: { menus: exactly(0) }
    },
    {
      id: 'registries',
      title: '订阅源弹窗：GitHub 卡 + 两个 URL 源',
      run: "window.__t.click('button', '订阅源')",
      timeoutMs: 12000,
      expect: {
        modals: exactly(1),
        modalTitles: containsAll('管理订阅源'),
        modalText: containsAll('GitHub 发现', '已配置', 'WXYZ', '官方源', '私有源')
      }
    },
    {
      id: 'registries-close',
      title: '取消关闭订阅源弹窗',
      run: "window.__t.click('.rsm-dialog button', '取消')",
      expect: { modals: exactly(0) }
    },
    {
      id: 'plugin-page',
      title: '打开「歌词补全」：webview 挂上且蒙层撤掉',
      run: "window.__t.clickLabel('打开已固定扩展：歌词补全')",
      timeoutMs: 20000,
      expect: {
        pluginWebviews: exactly(1),
        pluginOverlays: exactly(0)
      }
    },
    openPluginMenu('menu-before-guest'),
    {
      id: 'menu-guest-click',
      title: '真实点击 webview，菜单收起且插件页保留',
      cdpClick: 'webview',
      expect: { extensionMenus: exactly(0), pluginWebviews: exactly(1) }
    },
    openPluginMenu('menu-before-blur'),
    {
      id: 'menu-window-blur',
      title: '模拟窗口失焦，菜单收起且插件页保留',
      run: "window.dispatchEvent(new Event('blur')); 'OK'",
      expect: { extensionMenus: exactly(0), pluginWebviews: exactly(1) }
    },
    openPluginMenu('menu-before-host'),
    {
      id: 'manage-keeps-page',
      title: '一次点击宿主的返回按钮，同时收起菜单并保留扩展页',
      cdpClick: '[aria-label="返回扩展"]',
      timeoutMs: 8000,
      expect: {
        extensionMenus: exactly(0),
        extCards: exactly(3),
        /* 挂在 DOM 里（1），但不在可见面里（0）—— 证明是「切显隐」而不是「卸载重建」 */
        pluginWebviewsAll: exactly(1),
        pluginWebviews: exactly(0)
      }
    },
    {
      id: 'reopen-page',
      title: '再点回同一扩展：页面仍在，立刻可见',
      run: "window.__t.clickLabel('打开已固定扩展：歌词补全')",
      timeoutMs: 8000,
      expect: {
        pluginWebviews: exactly(1),
        pluginOverlays: exactly(0)
      }
    },
    {
      id: 'back-native',
      title: '再次点击已打开的固定扩展，返回音乐',
      run: "window.__t.clickLabel('返回音乐：歌词补全')",
      expect: { surface: exactly('native'), navs: atLeast(5) }
    }
  ]
}

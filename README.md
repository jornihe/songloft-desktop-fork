# SongLoft Desktop · jornihe 版

把服务器曲库、在线音源和这台电脑的音乐放在一个桌面播放器里。打开首页就能看到日推和常听歌单，搜到的歌可以直接加入当前歌单，也可以加入独立的远程队列，再选择音箱或电视。

[Windows x64 下载](https://github.com/jornihe/songloft-desktop-fork/releases/download/v2.0.26/Songloft-Desktop-2.0.26-windows-x64.exe) · [Apple 芯片 Mac 下载](https://github.com/jornihe/songloft-desktop-fork/releases/download/v2.0.26/Songloft-Desktop-2.0.26-macos-arm64.dmg) · [v2.0.26 发布说明](https://github.com/jornihe/songloft-desktop-fork/releases/tag/v2.0.26)

想在桌面端听网易云的每日推荐或私人漫游，可以先安装网易云音乐插件。 [插件介绍与安装](#网易云音乐插件)

![SongLoft 深色首页，展示每日推荐、本地日推、最近收藏、今日播放和常听歌单](docs/preview/home.png)

> 界面图来自本分支运行中的程序，使用演示曲库。封面图片来自 [The Met 公版馆藏](https://www.metmuseum.org/hubs/open-access)。

## 首页、搜索和漫游

- **打开就能选今天听什么。** 首页有「每日推荐」「本地日推」「最近收藏」和「今日播放」。「最近收藏」显示本周收藏的歌曲，「今日播放」显示当天播放过的歌。首页和侧栏的常听歌单按近 30 天的播放记录更新。最近加入的专辑和常听艺术家各有一排封面，窄窗口可以自动换行。
- **常用入口随手可达。** 点击左上角的 SongLoft 标志返回首页。侧栏有独立的「电台」页，可切换「全部电台」和「收藏电台」。曲库、歌单、电台和最近播放的主要操作都放在页头右上角。
- **选择一次在线音源。** 顶栏搜索会同时查服务器曲库和所选在线音源。首页日推和漫游也使用同一个选择。网易云音乐扩展可提供搜索、日推和私人漫游。其他音源可以通过相同的接口接入。 [音源插件接口](docs/music-source-plugins.md)
- **一键漫游。** 点侧栏「漫游」，直接打开播放界面并播放所选音源的推荐。播到队尾会自动获取下一批，返回后可再次点「漫游」继续听。

## 网易云音乐插件

扫码接入网易云音乐后，个人歌单可同步到 SongLoft。把「在线音源」设为网易云音乐，首页可以看日推，顶栏可以搜歌，侧栏点「漫游」就直接播放。插件还能为首页和曲库提供艺人头像。小爱音箱点播需要另外启用「智能音箱」插件。 [插件项目与界面预览](https://github.com/jornihe/songloft-netease-music#readme)

1. 用客户端连接 **SongLoft 服务端 2.13.13 或以上版本**，在「扩展管理」打开「扩展商店」，切换到「GitHub 发现」搜索并安装「网易云音乐」。
2. 也可以下载 `songloft-netease-music.jsplugin.zip`，在「扩展管理 → 上传插件」里选择该 ZIP 安装。 [直接下载最新版插件](https://github.com/jornihe/songloft-netease-music/releases/latest/download/songloft-netease-music.jsplugin.zip) · [插件发布页](https://github.com/jornihe/songloft-netease-music/releases/latest)
3. 打开已安装的「网易云音乐」，扫码登录后，在客户端把「在线音源」设为网易云音乐。

## 曲库和歌单

![曲库的搜索框、浏览分类和来源筛选](docs/preview/library.png)

- 曲库的搜索框在上方，浏览分类和来源筛选并排。可以按单曲、专辑、艺术家、年代、曲风和地区浏览。「服务器」是 NAS 或服务器上的文件，「网络」是插件音源，「本地」是这台电脑打开的文件。「我的收藏」也有来源筛选，并可按艺术家、年代、曲风和地区分类。
- 艺术家列表会合并已核实的别名，搜索任一署名都能找到对应曲目。艺术家头像从支持该功能的音源获取，加载失败会自动重试。
- 顶栏的在线搜索结果和曲库使用同样的歌曲表格。音源提供格式和码率时，会在结果里一并显示。
- 搜索结果和播放栏的「＋」可直接选择「加入当前歌单」或「加入远程播放队列」。「当前歌单」优先取正在浏览的歌单，也可取正在播放的歌单。
- 在歌单详情点「收藏歌单」，整张歌单就会出现在「歌单 → 我的收藏」里。从外部导入或同步的歌单可在「导入与同步」找到。侧栏的「我的收藏」可以单独浏览已收藏的歌曲。

## 远程播放

![远程播放的输出设备、临时队列、已推送歌单和歌曲列表](docs/preview/remote-playback.png)

- 搜到的单曲可以加入临时队列，也可以从歌单详情推送整张歌单。选好列表后，再选择局域网 DLNA 设备或智能音箱插件提供的直推设备。
- 远程播放页可以控制上一首、播放／暂停、下一首和停止。临时队列和已推送歌单中实际播过的歌曲，会出现在这里的「最近播放」。
- 在远程列表右键一首歌，可以选「从这首播放」。临时队列支持移除单曲，已推送歌单也能从远程播放页单独移除。

## 播放器

![以播放键为中心左右排布封面和歌词的展开播放器](docs/preview/full-player.png)

- 底栏右侧集中放置投送、加歌、桌面歌词和播放队列。投送面板与队列在同一个位置打开，可从投送面板切回「本机播放」。使用已配置的智能音箱插件时，支持的网易云曲目可从「音箱播放」直推当前一首。
- 展开播放器时，以播放键将窗口平分。封面和歌词分别在左右两侧居中，歌词区与封面上下齐平。同步歌词、纯音乐提示和暂无歌词使用同一位置和字号。
- 桌面歌词是独立小窗，首次打开优先居中放在播放键正下方，空间不足时自动调整到可见位置。

## 顶栏扩展快捷入口

点右上角的拼图图标，就能在当前页面查看已安装扩展。每个扩展的名称、图钉和开关排在同一行，打开、固定、启用或停用都能从这个菜单完成。

![顶栏扩展快捷菜单展开后的插件列表、图钉和启用开关](docs/preview/extension-shortcuts.png)

- **打开。** 点已启用且提供页面的扩展名称，即可打开。
- **固定。** 点图钉把常用扩展放到顶栏，下次可以直接点图标打开。
- **启用或停用。** 点右侧开关，当前状态在列表里一眼可见。

打开「扩展管理」会自动检查已安装的插件。查到新版时，卡片底部的「重装」会变成高亮的「更新」，更新完成后恢复「重装」。在这里也可以批量更新和卸载插件。从插件页面可点「返回扩展」回到管理页。 [扩展管理界面](docs/preview/extensions.png)

在「设置 → 关于 → 版本与更新」可以为服务端和客户端选择「检查更新」「禁止更新」或「自动更新」。自动更新时，两端各自在有新版时显示「安装」。客户端会在后台下载安装包，服务端升级由用户确认后开始。

## 用 Codex 控制 SongLoft

从 2.0.8 起，SongLoft 提供本机 MCP。可以让 Codex 查看当前播放、搜歌、播放指定歌曲、切歌、暂停或调音量。搜索沿用客户端连接的服务器曲库和启用的在线音源。

远程播放也可以单独控制。可以把当前歌曲或搜索结果加入远程队列、推送整张歌单、查看远程播放历史，再从已发现的 DLNA 或智能音箱设备中指定播放目标。例如「搜索《山雀》，加入远程队列」和「把远程队列从第一首推到客厅音箱」。

保持 SongLoft 窗口处于打开状态。安装 Node.js 22 或更高版本后，在终端注册安装包附带的 MCP 入口，再启动新的 Codex 会话。

```sh
# macOS
codex mcp add songloft -- node "/Applications/Songloft Desktop.app/Contents/Resources/songloft-mcp.cjs"
```

```powershell
# Windows，使用默认安装目录
codex mcp add songloft -- node "$env:LOCALAPPDATA\Programs\Songloft Desktop\resources\songloft-mcp.cjs"
```

便携版可在 Codex 的 MCP 环境变量中设置 `SONGLOFT_MCP_DATA_DIR`，指向便携版的 `data` 目录。MCP 复用客户端当前会话，通过本机回环连接工作。加入歌曲和推送歌单只更新远程列表，指定设备播放才会出声。

## 下载与连接

登录、恢复会话或切换服务器时会重新读取服务端版本。低于 v2.13.2 时会提示升级，高于 v2.13.15 时会提示兼容性尚未验证。两种提示都不影响登录。网易云音乐插件仍需服务端 v2.13.13 或以上版本。

| 下载 | 打开方式 |
| --- | --- |
| [Windows x64 安装版](https://github.com/jornihe/songloft-desktop-fork/releases/download/v2.0.26/Songloft-Desktop-2.0.26-windows-x64.exe) | 运行 `.exe` 安装 |
| [Windows x64 免安装版](https://github.com/jornihe/songloft-desktop-fork/releases/download/v2.0.26/Songloft-Desktop-2.0.26-windows-x64.zip) | 解压 `.zip` 后运行 |
| [Apple 芯片 Mac（arm64）](https://github.com/jornihe/songloft-desktop-fork/releases/download/v2.0.26/Songloft-Desktop-2.0.26-macos-arm64.dmg) | 打开 `.dmg`，把应用拖进「应用程序」 |

Windows 安装器未签名。Mac 安装包采用临时签名，未经过 Apple 公证。 [SHA-256 校验文件](https://github.com/jornihe/songloft-desktop-fork/releases/download/v2.0.26/SHA256SUMS.txt)

本机文件可以直接播放。要使用服务器曲库、歌单和在线音源，在侧栏点「连接服务器」，填入自己的 [SongLoft 后端](https://github.com/songloft-org/songloft)地址和账号。在线日推、在线搜索和漫游需要启用支持相应能力的扩展。

「设置 → 关于」里的客户端更新指向本分支的 GitHub Release。服务器更新来源由服务器配置决定。

## 开源许可

本分支基于 [SongLoft Desktop](https://github.com/songloft-org/songloft-desktop)，按 [Apache-2.0](LICENSE) 发布。

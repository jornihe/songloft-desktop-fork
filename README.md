# SongLoft Desktop · jornihe 版

把服务器曲库、在线音源和这台电脑的音乐放在一个桌面播放器里。打开首页就能看到日推和常听歌单，搜到的歌可以直接加入当前歌单，也可以加入独立的远程队列，再选择音箱或电视。

[Windows x64 下载](https://github.com/jornihe/songloft-desktop-fork/releases/download/v2.0.3/Songloft-Desktop-2.0.3-windows-x64.exe) · [Apple 芯片 Mac 下载](https://github.com/jornihe/songloft-desktop-fork/releases/download/v2.0.3/Songloft-Desktop-2.0.3-macos-arm64.dmg) · [v2.0.3 发布说明](https://github.com/jornihe/songloft-desktop-fork/releases/tag/v2.0.3)

![SongLoft 深色首页，展示每日推荐、本地日推、最近收藏、今日播放和常听歌单](docs/preview/home.png)

> 界面图来自本分支运行中的程序，使用演示曲库。封面图片来自 [The Met 公版馆藏](https://www.metmuseum.org/hubs/open-access)。

## 首页、搜索和漫游

- **打开就能选今天听什么。** 首页有「每日推荐」「本地日推」「最近收藏」和「今日播放」。「最近收藏」显示本周收藏的歌曲，「今日播放」显示当天播放过的歌。首页和侧栏的常听歌单按近 30 天的播放记录更新。
- **选择一次在线音源。** 顶栏搜索会同时查服务器曲库和所选在线音源。首页日推和漫游也使用同一个选择。网易云音乐扩展可提供搜索、日推和私人漫游。其他音源可以通过相同的接口接入。 [音源插件接口](docs/music-source-plugins.md)
- **漫游可以一直听下去。** 从侧栏进入「漫游」，选支持漫游的音源，点「开始漫游」。播到队尾会获取下一批歌曲。

## 曲库和歌单

![曲库的搜索框、浏览分类和来源筛选](docs/preview/library.png)

- 曲库可以按单曲、专辑、艺术家、年代、曲风和地区浏览，并按服务器、网络或本机筛选。「我的收藏」也可以按来源和分类查找歌曲。
- 顶栏的在线搜索结果和曲库使用同样的歌曲表格。音源提供格式和码率时，会在结果里一并显示。
- 搜索结果和播放栏的「＋」可直接选择「加入当前歌单」或「加入远程播放队列」。歌单页分别显示在 SongLoft 收藏的歌单，以及从外部导入或同步来的歌单。

## 远程播放

![远程播放的输出设备、临时队列、已推送歌单和歌曲列表](docs/preview/remote-playback.png)

- 搜到的单曲可以加入临时队列，也可以从歌单详情推送整张歌单。选好列表后，再选择局域网 DLNA 设备或智能音箱插件提供的直推设备。
- 远程播放页可以控制上一首、播放／暂停、下一首和停止。临时队列和已推送歌单中实际播过的歌曲，会出现在这里的「最近播放」。

## 播放器

![以播放键为中心左右排布封面和歌词的展开播放器](docs/preview/full-player.png)

底栏右侧集中放置投送、加歌、桌面歌词和播放队列。投送面板与队列从同侧打开。展开播放器时，封面和歌词以播放键为中心分列左右。

## 顶栏扩展快捷入口

点右上角的拼图图标，就能在当前页面查看已安装扩展。每个扩展的名称、图钉和开关排在同一行，打开、固定、启用或停用都能从这个菜单完成。

![顶栏扩展快捷菜单展开后的插件列表、图钉和启用开关](docs/preview/extension-shortcuts.png)

- **打开。** 点已启用且提供页面的扩展名称，即可打开。
- **固定。** 点图钉把常用扩展放到顶栏，下次可以直接点图标打开。
- **启用或停用。** 点右侧开关，当前状态在列表里一眼可见。

查找和安装插件到「扩展商店」。更新、重装和卸载集中在「扩展管理」。从插件页面也可以点「返回扩展」回到管理页。 [扩展管理界面](docs/preview/extensions.png)


## 下载与连接

| 下载 | 打开方式 |
| --- | --- |
| [Windows x64 安装版](https://github.com/jornihe/songloft-desktop-fork/releases/download/v2.0.3/Songloft-Desktop-2.0.3-windows-x64.exe) | 运行 `.exe` 安装 |
| [Windows x64 免安装版](https://github.com/jornihe/songloft-desktop-fork/releases/download/v2.0.3/Songloft-Desktop-2.0.3-windows-x64.zip) | 解压 `.zip` 后运行 |
| [Apple 芯片 Mac（arm64）](https://github.com/jornihe/songloft-desktop-fork/releases/download/v2.0.3/Songloft-Desktop-2.0.3-macos-arm64.dmg) | 打开 `.dmg`，把应用拖进「应用程序」 |

Windows 安装器未签名。Mac 安装包采用临时签名，未经过 Apple 公证。 [SHA-256 校验文件](https://github.com/jornihe/songloft-desktop-fork/releases/download/v2.0.3/SHA256SUMS.txt)

本机文件可以直接播放。要使用服务器曲库、歌单和在线音源，在侧栏点「连接服务器」，填入自己的 [SongLoft 后端](https://github.com/songloft-org/songloft)地址和账号。在线日推、在线搜索和漫游需要启用支持相应能力的扩展。

## 开源许可

本分支基于 [SongLoft Desktop](https://github.com/songloft-org/songloft-desktop)，按 [Apache-2.0](LICENSE) 发布。

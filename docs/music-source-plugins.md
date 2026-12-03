# 桌面端在线音源接口

插件使用自己的平台接口处理登录、搜索、日推和漫游。桌面端通过已安装插件的 SongLoft HTTP 路由调用这些功能。安装多个兼容音源时，首页、搜索和漫游共享「在线音源」选择，选择按 SongLoft 服务器和账号保存。

启用插件，并在插件清单中声明实际用到的 `songs.write`、`playlists.read` 或 `playlists.write` 权限。桌面端从已启用的插件发现音源。

以下路由均相对于 `/api/v1/jsplugin/{entryPath}`。

| 请求                            | 请求数据                | 响应                                               |
| ------------------------------- | ----------------------- | -------------------------------------------------- |
| `GET /music-source`             | 无                      | `{ "version": 1, "search": true, "daily": true, "roam": true }`    |
| `POST /music-source/search`     | `{ "keyword": "歌名" }` | `{ "songs": [...] }`                                |
| `POST /music-source/prepare`    | `{ "id": "平台曲目ID" }` | `{ "songId": 123 }`                                 |
| `GET /music-source/daily`       | 无                      | `{ "playlistId": 456 }`，暂无歌单时返回 `null` 值   |
| `POST /music-source/roam`       | `{ "excludeSongIds": [123] }` | `{ "songIds": [456, 789] }`，暂无推荐时返回空数组 |
| `POST /music-source/artist-portraits` | `{ "names": ["李宗盛"] }` | `{ "portraits": [{ "name": "李宗盛", "url": "https://example.org/artist.jpg" }] }` |

`search` 和 `daily` 分别声明在线搜索和每日推荐能力。`search` 为 `true` 时实现搜索和准备曲目接口。`daily` 为 `true` 时实现日推接口。发现接口可在平台账号尚未登录时返回能力，具体操作用 HTTP 401 和 `{ "error": "login_required" }` 提示进入插件登录。

搜索结果的 `id` 使用平台原有的非空字符串 ID。歌曲还包含 `title`、`artist`、`album`、`cover` 和以秒计的 `duration`。可以提供 `format` 与以 kbps 计的 `bitrate`。准备接口把指定曲目登记为该插件提供的 SongLoft 网络歌曲，返回 SongLoft 的数字歌曲 ID。曲库记录的 `source_data` 保存同一个平台 ID，例如 `{"id":"001Abc42"}`，用来匹配已入库和已收藏的歌曲。

每日推荐返回当前 SongLoft 账号可见的普通歌单 ID。插件负责生成、更新或同步该歌单，桌面端用标准歌单页面打开它。旧版网易云插件继续使用现有接口。

`roam: true` 表示支持漫游。插件按自己的推荐顺序返回下一批已经登记的网络歌曲 ID，每批最多 10 首，并尽量避开客户端传入的近期歌曲 ID。首次开始以及播到队尾时，桌面端会向所选插件请求一批歌曲。

能力声明中的 `artistPortraits: true` 表示支持艺术家头像。每批最多 6 个名称，响应中的 `name` 对应请求原文，`url` 是艺术家头像的 HTTPS 地址。没有可信匹配时省略该名称。

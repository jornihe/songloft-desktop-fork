# 桌面端在线音源接口

插件使用自己的平台接口处理登录、搜索和日推。桌面端通过已安装插件的 SongLoft HTTP 路由调用这些功能。安装多个兼容音源时，首页和搜索页共享「在线音源」选择，选择按 SongLoft 服务器和账号保存。

启用插件，并在插件清单中声明实际用到的 `songs.write`、`playlists.read` 或 `playlists.write` 权限。桌面端从已启用的插件发现音源。

以下路由均相对于 `/api/v1/jsplugin/{entryPath}`。

| 请求                            | 请求数据                | 响应                                               |
| ------------------------------- | ----------------------- | -------------------------------------------------- |
| `GET /music-source`             | 无                      | `{ "version": 1, "search": true, "daily": true }`    |
| `POST /music-source/search`     | `{ "keyword": "歌名" }` | `{ "songs": [...] }`                                |
| `POST /music-source/prepare`    | `{ "id": "平台曲目ID" }` | `{ "songId": 123 }`                                 |
| `GET /music-source/daily`       | 无                      | `{ "playlistId": 456 }`，暂无歌单时返回 `null` 值   |

`search` 和 `daily` 分别声明在线搜索和每日推荐能力。`search` 为 `true` 时实现搜索和准备曲目接口。`daily` 为 `true` 时实现日推接口。发现接口可在平台账号尚未登录时返回能力，具体操作用 HTTP 401 和 `{ "error": "login_required" }` 提示进入插件登录。

搜索结果的 `id` 使用平台原有的非空字符串 ID。歌曲还包含 `title`、`artist`、`album`、`cover` 和以秒计的 `duration`。可以提供 `format` 与以 kbps 计的 `bitrate`。准备接口把指定曲目登记为该插件提供的 SongLoft 网络歌曲，返回 SongLoft 的数字歌曲 ID。曲库记录的 `source_data` 保存同一个平台 ID，例如 `{"id":"001Abc42"}`，用来匹配已入库和已收藏的歌曲。

每日推荐返回当前 SongLoft 账号可见的普通歌单 ID。插件负责生成、更新或同步该歌单，桌面端用标准歌单页面打开它。旧版网易云插件继续使用现有接口。

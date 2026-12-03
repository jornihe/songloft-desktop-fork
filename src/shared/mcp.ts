import { z } from 'zod'

export const MCP_CONNECTION_FILE = 'mcp-connection.json'
export const MCP_REQUEST_TIMEOUT_MS = 50_000

const trackId = z.string().min(1).max(160)
const playlistId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const page = {
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().nonnegative().max(100_000).default(0)
}

export const songloftTools = {
  get_status: {
    title: '当前播放状态',
    description: '查看 Songloft 的当前曲目、进度、音量、连接状态及远程输出。',
    schema: z.strictObject({}),
    readOnly: true
  },
  search_tracks: {
    title: '搜索歌曲',
    description: '搜索服务器曲库和已启用的在线音乐源，返回可交给播放或队列工具的 track_id。',
    schema: z.strictObject({
      query: z.string().trim().min(1).max(200),
      scope: z.enum(['all', 'library', 'online']).default('all'),
      source: z.string().trim().min(1).max(100).optional().describe('在线源的 entryPath'),
      limit: z.number().int().min(1).max(50).default(15)
    }),
    readOnly: true
  },
  list_playlists: {
    title: '查看歌单',
    description: '分页查看服务器歌单，可按名称搜索。返回歌单 ID 和曲目数。',
    schema: z.strictObject({ ...page, query: z.string().trim().max(200).optional() }),
    readOnly: true
  },
  play_track: {
    title: '播放指定歌曲',
    description: '播放搜歌返回的确切曲目。联网歌曲按当前音源的播放逻辑准备。',
    schema: z.strictObject({ track_id: trackId }),
    readOnly: false
  },
  control_playback: {
    title: '控制播放',
    description:
      '暂停、继续、切歌、跳进度或调音量。seek 使用 seconds，volume 使用 0–100 的 percent。',
    schema: z.strictObject({
      action: z.enum(['pause', 'resume', 'next', 'previous', 'seek', 'volume']),
      seconds: z.number().min(0).max(86_400).optional(),
      percent: z.number().min(0).max(100).optional()
    }),
    readOnly: false
  },
  get_remote_queue: {
    title: '查看远程播放',
    description: '分页查看独立的远程播放队列或历史，以及已推送的歌单。',
    schema: z.strictObject({ ...page, list: z.enum(['queue', 'recent']).default('queue') }),
    readOnly: true
  },
  add_to_remote_queue: {
    title: '加入远程队列',
    description: '将指定歌曲加入远程队列。省略 track_id 时加入当前曲目。加入后不会自动播放。',
    schema: z.strictObject({ track_id: trackId.optional() }),
    readOnly: false
  },
  push_playlist: {
    title: '推送歌单到远程播放',
    description: '推送整个服务器歌单到远程播放。推送后不会自动播放。',
    schema: z.strictObject({ playlist_id: playlistId }),
    readOnly: false
  },
  list_output_devices: {
    title: '查看可投送设备',
    description: '列出 Songloft 可使用的小爱直推和 DLNA 设备，返回供远程播放使用的 device_id。',
    schema: z.strictObject({ refresh: z.boolean().default(false) }),
    readOnly: true
  },
  play_remote_queue: {
    title: '在指定设备播放',
    description:
      '在选定设备开始远程队列或已推送歌单，index 从 0 开始。请先通过 list_output_devices 确认设备。',
    schema: z.strictObject({
      device_id: z.string().min(1).max(400),
      playlist_id: playlistId.optional(),
      index: z.number().int().nonnegative().max(100_000).default(0)
    }),
    readOnly: false
  },
  control_remote_playback: {
    title: '控制远程播放',
    description: '控制已启动的远程播放。toggle 切换播放或暂停，stop 停止，next/previous 切歌。',
    schema: z.strictObject({ action: z.enum(['toggle', 'stop', 'next', 'previous']) }),
    readOnly: false
  }
} as const

export type SongloftTool = keyof typeof songloftTools
export type McpCommand = {
  [Name in SongloftTool]: {
    tool: Name
    input: z.infer<(typeof songloftTools)[Name]['schema']>
  }
}[SongloftTool]

export function parseMcpCommand(value: unknown): McpCommand {
  const { tool, input } = z.strictObject({ tool: z.string(), input: z.unknown() }).parse(value)
  if (!Object.hasOwn(songloftTools, tool)) throw new Error('Unknown Songloft tool')
  const name = tool as SongloftTool
  return { tool: name, input: songloftTools[name].schema.parse(input) } as McpCommand
}

export type McpRequest = { id: string; command: McpCommand }
export type McpReply = { id: string } & ({ ok: true; data: unknown } | { ok: false; error: string })

export const mcpConnectionSchema = z.strictObject({
  port: z.number().int().min(1).max(65_535),
  token: z.string().regex(/^[a-f0-9]{64}$/)
})

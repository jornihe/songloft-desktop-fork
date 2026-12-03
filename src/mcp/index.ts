import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import {
  MCP_CONNECTION_FILE,
  MCP_REQUEST_TIMEOUT_MS,
  mcpConnectionSchema,
  songloftTools
} from '../shared/mcp'

function dataDir() {
  if (process.env.SONGLOFT_MCP_DATA_DIR) return process.env.SONGLOFT_MCP_DATA_DIR
  const home = homedir()
  if (process.platform === 'darwin')
    return join(home, 'Library', 'Application Support', 'songloft-desktop')
  if (process.platform === 'win32')
    return join(process.env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'songloft-desktop')
  return join(process.env.XDG_CONFIG_HOME ?? join(home, '.config'), 'songloft-desktop')
}

function errorResult(message: string) {
  return { isError: true, content: [{ type: 'text' as const, text: message }] }
}

serveStdio(() => {
  const server = new McpServer({ name: 'songloft', version: '1.0.0' })
  for (const [name, { schema, title, description, readOnly }] of Object.entries(songloftTools)) {
    server.registerTool(
      name,
      {
        title,
        description,
        inputSchema: schema,
        annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: true }
      },
      async (input: unknown) => {
        try {
          const path = join(dataDir(), MCP_CONNECTION_FILE)
          const { port, token } = mcpConnectionSchema.parse(
            JSON.parse(await readFile(path, 'utf8'))
          )
          const response = await fetch('http://127.0.0.1:' + port + '/command', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ tool: name, input }),
            signal: AbortSignal.timeout(MCP_REQUEST_TIMEOUT_MS + 5000),
            redirect: 'error'
          })
          const reply = (await response.json()) as { ok: boolean; data?: unknown; error?: string }
          if (!response.ok || !reply.ok) return errorResult(reply.error ?? 'Songloft 调用失败')
          return { content: [{ type: 'text' as const, text: JSON.stringify(reply.data ?? null) }] }
        } catch (error) {
          return errorResult(
            error instanceof Error && error.name === 'TimeoutError'
              ? '等待 Songloft 超时，请查看实际播放状态'
              : '未能连接本机 Songloft，请打开支持 MCP 的桌面端后再试'
          )
        }
      }
    )
  }
  return server
})

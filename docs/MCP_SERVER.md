# Use Suparagent from Claude, Cursor or ChatGPT (MCP Server)

You can connect external AI clients—such as **Claude Code**, **Cursor**, **Codex CLI**, **Claude Desktop**, **claude.ai**, or **ChatGPT**—to your Suparagent server over HTTP (`POST /api/v1/mcp`).

## What External Clients Can Do

- **Read access (`mcp`, default):** list agents (`list_agents`, without prompts or workspace paths), list conversations (`list_threads`), read redacted conversation events (`read_thread`), search conversations (`search`), check server status (`get_status`), and wait on active threads (`wait_for_thread`).
- **Write access (`mcp_write`, opt-in at creation):** also create new conversations (`create_thread`), send messages (`send_message`), and stop a running turn (`stop_thread`).

## Safety Boundaries (Never Permitted Over MCP)

- External MCP tokens **cannot** answer approval cards, modify "Always allow" rules, edit agent instructions/folders/settings, read secrets or connected-app tokens, delete conversations, or use `chrome_*` browser extension tools.
- When an agent pauses on a tool approval, `wait_for_thread` returns `needs-person` so you can review and answer inside the Suparagent app.

## Connecting with a Pairing Token

1. In Suparagent Web UI, open **Settings → Devices**.
2. Under **Access**, select **Outside AI app (MCP, read only)** (or **MCP, can send messages**), then click **Create pairing code**.
3. Exchange the one-time code for an `ods_` device token (`POST /api/v1/auth/pair`), then register your client:

```sh
# Claude Code
claude mcp add --transport http suparagent https://your-server/api/v1/mcp \
  --header "Authorization: Bearer $TOKEN"
```

```json
// Cursor mcp.json
{
  "mcpServers": {
    "suparagent": {
      "url": "https://your-server/api/v1/mcp",
      "headers": {
        "Authorization": "Bearer ${SUPARAGENT_MCP_TOKEN}"
      }
    }
  }
}
```

## OAuth Sign-In (Claude Desktop / claude.ai / ChatGPT Connectors)

Point your connector at `https://your-server/api/v1/mcp`. Discovery documents at `/.well-known/oauth-protected-resource/api/v1/mcp` and `/.well-known/oauth-authorization-server` advertise dynamic client registration (`/api/v1/mcp/oauth/register`), PKCE S256 consent (`/api/v1/mcp/oauth/authorize`), and single-use token exchange (`/api/v1/mcp/oauth/token`).

## Revoking Access

Open **Settings → Devices** and click **Revoke** beside any MCP device. Active `wait_for_thread` streams terminate and future calls return `401` immediately.

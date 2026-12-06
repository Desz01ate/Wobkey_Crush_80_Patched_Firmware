# Crush80 Studio MCP Server (`host/mcp`)

Model Context Protocol (MCP) server exposing **Streamable HTTP** (`http://127.0.0.1:18081/mcp` by default, or `http://<LAN_IP>:18081/mcp` in LAN mode) so AI agents and LLM clients can inspect and modify your live **Wobkey Crush 80** or VIA-compatible keyboard.

## Architecture & Hardware Safety

1. **Agents talk strictly via MCP Streamable HTTP** (`/mcp` supporting `POST`, `GET` SSE, `DELETE` session termination, and `mcp-session-id` multi-client sessions). Agents do **not** open or automate the web browser.
2. **Crush80 Studio browser tab acts only as the WebHID transport**: `host/web/` owns the exclusive `0xFF60/0x61` USB HID handle and keeps a background WebSocket connection (`ws://127.0.0.1:18080`) to `host/mcp`.
3. **Staged by default**: LLM keymap (`set_keys`, `swap_keys`) and macro (`set_macro`) edits stage into Crush80 Studio's Undo/Redo draft.
4. **Explicit Flash Save gate**: `save_changes_to_keyboard` and `restore_profile` are blocked by default until you click **Save** in Crush80 Studio or check **Allow LLM to Save to Keyboard Flash**.
5. **Live lighting previews**: `set_oem_lighting` and `set_per_key_rgb` preview in MCU RAM without writing flash unless `saveToFlash` + the safety toggle are enabled.

## Quick Start

```sh
# 1. Build & start the Streamable HTTP MCP server (Local mode: http://127.0.0.1:18081/mcp)
cd host/mcp
npm install
npm run build
npm start

# 2. Start Crush80 Studio in another terminal, connect your keyboard, and click MCP -> Enable
cd ../web
npm run dev
```

## Client Configuration (Streamable HTTP)

### Local Mode (Default — `http://127.0.0.1:18081/mcp`)

```json
{
  "mcpServers": {
    "crush80": {
      "url": "http://127.0.0.1:18081/mcp"
    }
  }
}
```

### LAN Access Mode (`--lan` — `http://<LAN_IP>:18081/mcp`)

Binds to `0.0.0.0`, validates RFC1918/`*.local` origins, and enforces Bearer/query token auth:

```sh
node host/mcp/dist/index.js --lan --bridge-port 18080 --http-port 18081
# Optional flags:
#   --token <SECRET>   Use a fixed shared token (otherwise auto-generated and printed to stderr)
#   --no-auth          Disable token auth on trusted private LANs
```

```json
{
  "mcpServers": {
    "crush80": {
      "url": "http://<HOST_LAN_IP>:18081/mcp",
      "headers": {
        "Authorization": "Bearer <TOKEN>"
      }
    }
  }
}
```

*(An optional `--stdio` fallback flag is also available via `npm run start:stdio` if a legacy client cannot speak Streamable HTTP.)*

---

## Ready-to-Copy Prompt for an AI Agent to Set Up MCP

Paste one of these prompts into Antigravity, Claude Code, or Cursor (also available inside Crush80 Studio's **MCP → Copy Agent Prompt** button):

### Local Setup Prompt (Streamable HTTP)
```text
Set up and run the Crush80 Studio MCP server on this machine using MCP Streamable HTTP so my AI client can inspect and modify my Wobkey Crush 80 keyboard.
Important: Agents operate strictly through the MCP Streamable HTTP endpoint (http://127.0.0.1:18081/mcp) — do NOT open or automate a web browser.

Steps:
1. Locate the `Wobkey_Crush_80_Patched_Firmware` repository on this computer and enter `host/mcp`.
2. Run `npm install` and `npm run build`.
3. Start the Streamable HTTP MCP server in the background:
   `node dist/index.js --bridge-port 18080 --http-port 18081`
   (Health check: `GET http://127.0.0.1:18081/health`).
4. Register the Streamable HTTP MCP endpoint in my MCP client configuration:
   URL: `http://127.0.0.1:18081/mcp`
5. Do not modify firmware or touch HID interface 0xFF1C. Keep keymap edits staged in the draft.
6. Verify the MCP server is reachable, and if `browserConnected` is false, let me know so I can click MCP -> Enable in Crush80 Studio to bridge USB HID.
```

### LAN Setup Prompt (Streamable HTTP)
```text
Set up and run the Crush80 Studio MCP server with LAN access using MCP Streamable HTTP so an AI client on another device on my local network can inspect and modify my Wobkey Crush 80 keyboard.
Important: Agents operate strictly through the MCP Streamable HTTP endpoint — do NOT open or automate a web browser.

Steps:
1. On the host machine connected to the keyboard, open `Wobkey_Crush_80_Patched_Firmware/host/mcp` and run `npm install && npm run build`.
2. Start the LAN Streamable HTTP MCP server bound to 0.0.0.0:
   `node dist/index.js --lan --bridge-port 18080 --http-port 18081`
3. Note the generated Bearer token printed to stderr (or pass `--token <SECRET>`).
4. If a host firewall blocks incoming LAN traffic, allow TCP ports 18080 and 18081 on the Private/LAN profile only (never expose to the public internet).
5. In the remote MCP client config, register the Streamable HTTP URL `http://<THIS_MACHINE_LAN_IP>:18081/mcp` with header `Authorization: Bearer <TOKEN>`.
6. Verify `GET http://<THIS_MACHINE_LAN_IP>:18081/health`, and tell me the token so I can enable the LAN bridge in Crush80 Studio if not yet connected.
```

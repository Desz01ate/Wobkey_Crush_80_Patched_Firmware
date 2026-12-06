export interface AgentSetupOptions {
  mode: 'local' | 'lan';
  bridgePort: number;
  httpPort: number;
  lanHost: string;
  token: string;
}

export function generateRandomLanToken(byteLength = 18): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function extractPortFromWsUrl(wsUrl: string, fallback = 18080): number {
  try {
    const u = new URL(wsUrl);
    if (u.port) {
      const p = Number.parseInt(u.port, 10);
      if (Number.isFinite(p) && p > 0) return p;
    }
  } catch {
    // ignore
  }
  return fallback;
}

export function extractHostFromWsUrl(wsUrl: string, fallback = '192.168.1.100'): string {
  try {
    const u = new URL(wsUrl);
    if (u.hostname && u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
      return u.hostname;
    }
  } catch {
    // ignore
  }
  return fallback;
}

export function buildMcpClientConfig(opts: AgentSetupOptions): string {
  if (opts.mode === 'local') {
    return JSON.stringify(
      {
        mcpServers: {
          crush80: {
            url: `http://127.0.0.1:${opts.httpPort}/mcp`,
          },
        },
      },
      null,
      2
    );
  }

  const host = opts.lanHost.trim() || '192.168.1.100';
  const headers = opts.token.trim()
    ? { Authorization: `Bearer ${opts.token.trim()}` }
    : undefined;

  return JSON.stringify(
    {
      mcpServers: {
        crush80: {
          url: `http://${host}:${opts.httpPort}/mcp`,
          ...(headers ? { headers } : {}),
        },
      },
    },
    null,
    2
  );
}

export function buildAgentSetupPrompt(opts: AgentSetupOptions): string {
  const host = opts.lanHost.trim() || '<THIS_MACHINE_LAN_IP>';
  const token = opts.token.trim();

  if (opts.mode === 'local') {
    return [
      'Set up and start the Crush80 Studio MCP server on this machine using MCP Streamable HTTP so my AI client can inspect and modify my Wobkey Crush 80 keyboard.',
      `Important: Operate strictly through the MCP Streamable HTTP endpoint (http://127.0.0.1:${opts.httpPort}/mcp) — do NOT open or automate a web browser.`,
      '',
      'Steps:',
      '1. Find the `Wobkey_Crush_80_Patched_Firmware` repository on this computer and enter `host/mcp`.',
      '2. Run `npm install && npm run build`.',
      '3. Start the Streamable HTTP MCP server in the background:',
      '```sh',
      `node dist/index.js --bridge-port ${opts.bridgePort} --http-port ${opts.httpPort}`,
      '```',
      '4. Register this Streamable HTTP endpoint in my MCP client configuration (`mcpServers`):',
      '```json',
      buildMcpClientConfig(opts),
      '```',
      '5. Do not modify firmware or touch HID interface 0xFF1C. Keep keymap edits staged in the draft.',
      `6. Verify \`GET http://127.0.0.1:${opts.httpPort}/health\` and call \`get_keyboard_status\` over MCP (tell me if \`browserConnected\` is false so I can toggle MCP -> Enable in Crush80 Studio).`,
    ].join('\n');
  }

  const tokenFlag = token ? ` --token ${token}` : '';
  const authNote = token
    ? `Use Bearer token \`${token}\` (already configured for Crush80 Studio's WebHID bridge).`
    : 'No token was specified, so `--lan` will auto-generate a token on stderr at startup unless you pass `--token <SECRET>` or `--no-auth`.';

  return [
    'Set up and start the Crush80 Studio MCP server with LAN access using MCP Streamable HTTP so an AI client on another device on my local network can inspect and modify my Wobkey Crush 80 keyboard.',
    `Important: Operate strictly through the MCP Streamable HTTP endpoint (http://${host}:${opts.httpPort}/mcp) — do NOT open or automate a web browser.`,
    '',
    'Steps:',
    '1. On the host machine connected to the keyboard, open `Wobkey_Crush_80_Patched_Firmware/host/mcp` and run `npm install && npm run build`.',
    '2. Start the LAN Streamable HTTP MCP server bound to 0.0.0.0:',
    '```sh',
    `node dist/index.js --lan --bridge-port ${opts.bridgePort} --http-port ${opts.httpPort}${tokenFlag}`,
    '```',
    `3. ${authNote}`,
    `4. If a host firewall blocks incoming LAN traffic, allow TCP ports ${opts.bridgePort} and ${opts.httpPort} on the Private/LAN profile only (never expose to the public internet).`,
    '5. In the remote MCP client config, register the Streamable HTTP endpoint:',
    '```json',
    buildMcpClientConfig({ ...opts, lanHost: host }),
    '```',
    `6. Verify \`GET http://${host}:${opts.httpPort}/health\` and call \`get_keyboard_status\` over MCP (tell me if \`browserConnected\` is false or if I need the auto-generated token).`,
  ].join('\n');
}

#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Crush80BridgeServer } from './bridgeServer.js';
import { createCrush80HttpServer, getLanIpv4Addresses } from './httpServer.js';
import { createCrush80McpServer } from './mcpServer.js';

function parseArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  const prefixed = args.find((a) => a.startsWith(`${flag}=`));
  return prefixed ? prefixed.slice(flag.length + 1) : undefined;
}

function isTruthyEnv(val: string | undefined): boolean {
  return val === '1' || val?.toLowerCase() === 'true' || val?.toLowerCase() === 'yes';
}

async function main() {
  const args = process.argv.slice(2);
  // Streamable HTTP is the default for both Local and LAN; --stdio is an optional fallback.
  const useStdio = args.includes('--stdio');
  const allowLan = args.includes('--lan') || isTruthyEnv(process.env.CRUSH80_MCP_LAN);
  const noAuth = args.includes('--no-auth');

  const bridgeHost =
    parseArgValue(args, '--bridge-host') ??
    process.env.CRUSH80_BRIDGE_HOST ??
    (allowLan ? '0.0.0.0' : '127.0.0.1');
  const httpHost =
    parseArgValue(args, '--http-host') ??
    process.env.CRUSH80_HTTP_HOST ??
    (allowLan ? '0.0.0.0' : '127.0.0.1');

  const bridgePort = Number.parseInt(
    parseArgValue(args, '--bridge-port') ?? process.env.CRUSH80_BRIDGE_PORT ?? '18080',
    10
  );
  const httpPort = Number.parseInt(
    parseArgValue(args, '--http-port') ?? process.env.CRUSH80_HTTP_PORT ?? '18081',
    10
  );

  const explicitToken = parseArgValue(args, '--token') ?? process.env.CRUSH80_MCP_TOKEN;
  const nonLoopback =
    allowLan ||
    (bridgeHost !== '127.0.0.1' && bridgeHost !== 'localhost') ||
    (!useStdio && httpHost !== '127.0.0.1' && httpHost !== 'localhost');

  let authToken = explicitToken?.trim() || undefined;
  if (nonLoopback && !authToken && !noAuth) {
    authToken = randomBytes(18).toString('base64url');
    console.error(`[crush80-mcp] Generated LAN access token: ${authToken}`);
  } else if (nonLoopback && noAuth) {
    console.error('[crush80-mcp] WARNING: LAN access enabled with --no-auth (unauthenticated).');
  }

  const bridge = new Crush80BridgeServer({
    port: bridgePort,
    host: bridgeHost,
    allowLan: nonLoopback,
    authToken,
  });
  const actualBridgePort = await bridge.start();
  console.error(
    `[crush80-mcp] WebHID Bridge WebSocket listening on ws://${bridgeHost}:${actualBridgePort}`
  );

  let httpHandle: Awaited<ReturnType<typeof createCrush80HttpServer>> | null = null;

  if (!useStdio) {
    httpHandle = await createCrush80HttpServer(bridge, {
      host: httpHost,
      port: httpPort,
      bridgePort: actualBridgePort,
      allowLan: nonLoopback,
      authToken,
    });
    console.error(
      `[crush80-mcp] Streamable HTTP MCP endpoint listening on http://${httpHost}:${httpHandle.port}/mcp`
    );

    if (nonLoopback) {
      const ips = getLanIpv4Addresses();
      for (const ip of ips) {
        console.error(`[crush80-mcp] LAN MCP URL:    http://${ip}:${httpHandle.port}/mcp`);
        console.error(`[crush80-mcp] LAN Bridge URL: ws://${ip}:${actualBridgePort}`);
      }
    }
  } else {
    // Stdio mode: strictly keep stdout reserved for MCP JSON-RPC frames
    const mcpServer = createCrush80McpServer(bridge);
    const stdio = new StdioServerTransport();
    await mcpServer.connect(stdio);
    console.error('[crush80-mcp] Stdio MCP transport ready');
  }

  const shutdown = async () => {
    console.error('[crush80-mcp] Shutting down…');
    if (httpHandle) {
      await httpHandle.close();
    }
    await bridge.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[crush80-mcp] Fatal error:', err);
  process.exit(1);
});

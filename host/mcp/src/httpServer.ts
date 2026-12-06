import http from 'node:http';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import {
  IBridgeClient,
  extractRequestToken,
  isAllowedOrigin,
  isValidToken,
} from './bridgeServer.js';
import { createCrush80McpServer } from './mcpServer.js';

export interface Crush80HttpServerOptions {
  host: string;
  port: number;
  bridgePort: number;
  allowLan: boolean;
  authToken?: string;
}

interface HttpSession {
  server: McpServer;
  transport: StreamableHTTPServerTransport;
}

export function getLanIpv4Addresses(): string[] {
  const interfaces = os.networkInterfaces();
  const addresses: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        addresses.push(entry.address);
      }
    }
  }
  return addresses;
}

export async function createCrush80HttpServer(
  bridge: IBridgeClient,
  options: Crush80HttpServerOptions
): Promise<{
  server: http.Server;
  port: number;
  close: () => Promise<void>;
}> {
  const sessions = new Map<string, HttpSession>();

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin, options.allowLan)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, mcp-session-id');
      res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          transport: 'streamable-http',
          bridgePort: options.bridgePort,
          browserConnected: bridge.isConnected(),
          lanEnabled: options.allowLan,
          authRequired: Boolean(options.authToken),
          activeSessions: sessions.size,
          clientInfo: bridge.getClientInfo(),
        })
      );
      return;
    }

    if (req.url?.startsWith('/mcp')) {
      if (options.authToken) {
        const provided = extractRequestToken(req);
        if (!isValidToken(provided, options.authToken)) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Unauthorized: missing or invalid Bearer token' }));
          return;
        }
      }

      let parsedBody: unknown;
      if (req.method === 'POST') {
        let body = '';
        for await (const chunk of req) {
          body += chunk;
        }
        try {
          parsedBody = body ? JSON.parse(body) : undefined;
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32700, message: 'Parse error: Invalid JSON request body' },
              id: null,
            })
          );
          return;
        }
      }

      const rawSessionId = req.headers['mcp-session-id'];
      const sessionId = typeof rawSessionId === 'string' ? rawSessionId : undefined;

      if (sessionId) {
        const existing = sessions.get(sessionId);
        if (!existing) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32001, message: 'Session not found' },
              id: null,
            })
          );
          return;
        }
        await existing.transport.handleRequest(req, res, parsedBody);
        return;
      }

      if (req.method === 'POST' && isInitializeRequest(parsedBody)) {
        const mcpServer = createCrush80McpServer(bridge);
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (sid) => {
            sessions.set(sid, { server: mcpServer, transport });
          },
        });

        transport.onclose = () => {
          const sid = transport.sessionId;
          if (sid) {
            sessions.delete(sid);
          }
          void mcpServer.close();
        };

        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, parsedBody);
        return;
      }

      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message: 'Bad Request: missing mcp-session-id or initialize request',
          },
          id: null,
        })
      );
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = addr && typeof addr === 'object' ? addr.port : options.port;

  return {
    server,
    port: actualPort,
    close: async () => {
      const active = Array.from(sessions.values());
      sessions.clear();
      await Promise.allSettled(
        active.map(async (s) => {
          await s.transport.close();
          await s.server.close();
        })
      );
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

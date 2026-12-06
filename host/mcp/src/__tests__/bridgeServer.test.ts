import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  Crush80BridgeServer,
  IBridgeClient,
  isAllowedOrigin,
} from '../bridgeServer.js';
import { createCrush80HttpServer } from '../httpServer.js';

describe('Crush80BridgeServer (Local & LAN)', () => {
  it('validates localhost vs LAN private origins and rejects untrusted external origins', async () => {
    expect(isAllowedOrigin(undefined, false)).toBe(true);
    expect(isAllowedOrigin('http://localhost:5173', false)).toBe(true);
    expect(isAllowedOrigin('http://127.0.0.1:4173', false)).toBe(true);
    expect(isAllowedOrigin('http://192.168.1.42:5173', false)).toBe(false);
    expect(isAllowedOrigin('http://192.168.1.42:5173', true)).toBe(true);
    expect(isAllowedOrigin('http://10.0.0.5:5173', true)).toBe(true);
    expect(isAllowedOrigin('http://172.16.10.2:5173', true)).toBe(true);
    expect(isAllowedOrigin('http://my-pc.local:5173', true)).toBe(true);
    expect(isAllowedOrigin('https://evil.example', false)).toBe(false);
    expect(isAllowedOrigin('https://evil.example', true)).toBe(false);

    const server = new Crush80BridgeServer({ port: 0, host: '127.0.0.1', allowLan: false });
    const port = await server.start();

    try {
      const rejectedCloseCode = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
          origin: 'https://evil.example',
        });
        ws.on('close', (code) => resolve(code));
        ws.on('error', reject);
      });
      expect(rejectedCloseCode).toBe(1008);
    } finally {
      await server.stop();
    }
  });

  it('enforces shared token authentication on WebSocket connections when authToken is configured', async () => {
    const server = new Crush80BridgeServer({
      port: 0,
      host: '127.0.0.1',
      allowLan: true,
      authToken: 'secret-lan-token',
    });
    const port = await server.start();

    try {
      // Missing token -> rejected with 1008
      const missingCode = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
          origin: 'http://192.168.1.25:5173',
        });
        ws.on('close', (code) => resolve(code));
        ws.on('error', reject);
      });
      expect(missingCode).toBe(1008);

      // Valid token -> accepted & responds
      const ws = new WebSocket(`ws://127.0.0.1:${port}?token=secret-lan-token`, {
        origin: 'http://192.168.1.25:5173',
      });
      await new Promise<void>((resolve, reject) => {
        ws.on('open', () => resolve());
        ws.on('error', reject);
      });

      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { id: string; method: string };
        ws.send(
          JSON.stringify({
            type: 'response',
            id: msg.id,
            ok: true,
            data: { echoMethod: msg.method },
          })
        );
      });

      const res = await server.call<{ echoMethod: string }>('get_keyboard_status');
      expect(res.echoMethod).toBe('get_keyboard_status');
      ws.close();
    } finally {
      await server.stop();
    }
  });

  it('returns actionable error when disconnected and completes round-trip when connected', async () => {
    const server = new Crush80BridgeServer(0, '127.0.0.1');
    const port = await server.start();

    try {
      await expect(server.call('get_keyboard_status')).rejects.toThrow(
        /not connected/i
      );

      const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
        origin: 'http://localhost:5173',
      });

      await new Promise<void>((resolve, reject) => {
        ws.on('open', () => {
          ws.send(
            JSON.stringify({
              type: 'hello',
              clientVersion: '0.1.0',
              connected: true,
              allowLlmSave: false,
              deviceName: 'Wobkey Crush 80',
            })
          );
          resolve();
        });
        ws.on('error', reject);
      });

      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { id: string; method: string };
        ws.send(
          JSON.stringify({
            type: 'response',
            id: msg.id,
            ok: true,
            data: { echoMethod: msg.method, deviceName: 'Wobkey Crush 80' },
          })
        );
      });

      await new Promise((r) => setTimeout(r, 20));
      expect(server.isConnected()).toBe(true);
      expect(server.getClientInfo()?.deviceName).toBe('Wobkey Crush 80');

      const res = await server.call<{ echoMethod: string }>('get_keyboard_status');
      expect(res.echoMethod).toBe('get_keyboard_status');

      ws.close();
    } finally {
      await server.stop();
    }
  });
});

describe('createCrush80HttpServer (LAN auth)', () => {
  it('exposes /health without leaking token and rejects unauthenticated /mcp requests with 401', async () => {
    const stubBridge: IBridgeClient = {
      isConnected: () => false,
      getClientInfo: () => null,
      call: async () => ({ ok: true }) as never,
    };

    const httpHandle = await createCrush80HttpServer(stubBridge, {
      host: '127.0.0.1',
      port: 0,
      bridgePort: 18080,
      allowLan: true,
      authToken: 'top-secret-token',
    });

    try {
      const healthRes = await fetch(`http://127.0.0.1:${httpHandle.port}/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as {
        ok: boolean;
        lanEnabled: boolean;
        authRequired: boolean;
      };
      expect(healthJson.ok).toBe(true);
      expect(healthJson.lanEnabled).toBe(true);
      expect(healthJson.authRequired).toBe(true);
      expect(JSON.stringify(healthJson)).not.toContain('top-secret-token');

      const unauthMcp = await fetch(`http://127.0.0.1:${httpHandle.port}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      });
      expect(unauthMcp.status).toBe(401);
    } finally {
      await httpHandle.close();
    }
  });

  it('supports full authenticated handshakes and repeated tool calls from independent HTTP clients', async () => {
    const bridge = new Crush80BridgeServer({ port: 0, host: '127.0.0.1' });
    const bridgePort = await bridge.start();
    const httpHandle = await createCrush80HttpServer(bridge, {
      host: '127.0.0.1',
      port: 0,
      bridgePort,
      allowLan: true,
      authToken: 'test-lan-token',
    });
    const clients = [
      new Client({ name: 'lan-client-a', version: '1.0.0' }),
      new Client({ name: 'lan-client-b', version: '1.0.0' }),
    ];

    try {
      await Promise.all(clients.map(async (client) => {
        await client.connect(new StreamableHTTPClientTransport(
          new URL(`http://127.0.0.1:${httpHandle.port}/mcp`),
          { requestInit: { headers: { Authorization: 'Bearer test-lan-token' } } }
        ));
        const tools = await client.listTools();
        expect(tools.tools.some((tool) => tool.name === 'get_keyboard_status')).toBe(true);
        for (let i = 0; i < 2; i++) {
          const status = await client.callTool({ name: 'get_keyboard_status', arguments: {} });
          expect(status.isError).toBe(true);
          expect(status.content).toEqual([
            { type: 'text', text: expect.stringContaining('Crush80 Studio') },
          ]);
        }
      }));
    } finally {
      await Promise.all(clients.map((client) => client.close()));
      await httpHandle.close();
      await bridge.stop();
    }
  });
});

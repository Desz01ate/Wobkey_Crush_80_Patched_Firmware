import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { BrowserClientInfo, IBridgeClient } from '../bridgeServer.js';
import { createCrush80McpServer } from '../mcpServer.js';

class FakeBridgeClient implements IBridgeClient {
  public calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  public allowLlmSave = false;

  public isConnected(): boolean {
    return true;
  }

  public getClientInfo(): BrowserClientInfo {
    return {
      clientVersion: '0.1.0',
      connected: true,
      allowLlmSave: this.allowLlmSave,
      deviceName: 'Wobkey Crush 80',
    };
  }

  public async call<T = unknown>(
    method: string,
    params: Record<string, unknown> = {}
  ): Promise<T> {
    this.calls.push({ method, params });
    if (method === 'save_changes_to_keyboard' && !this.allowLlmSave) {
      return {
        committed: false,
        blockedBySafetyPolicy: true,
        dirtyCount: 1,
      } as T;
    }
    return { ok: true, method, params } as T;
  }
}

describe('createCrush80McpServer', () => {
  it('lists all 16 tools and 3 resources and dispatches tool & resource calls', async () => {
    const bridge = new FakeBridgeClient();
    const mcpServer = createCrush80McpServer(bridge);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await mcpServer.connect(serverTransport);
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    await client.connect(clientTransport);

    try {
      const toolsRes = await client.listTools();
      const toolNames = toolsRes.tools.map((t) => t.name);
      expect(toolNames).toContain('get_keyboard_status');
      expect(toolNames).toContain('get_keymap');
      expect(toolNames).toContain('set_keys');
      expect(toolNames).toContain('swap_keys');
      expect(toolNames).toContain('set_per_key_rgb');
      expect(toolNames).toContain('save_changes_to_keyboard');
      expect(toolNames).toHaveLength(16);

      const resourcesRes = await client.listResources();
      expect(resourcesRes.resources.map((r) => r.uri)).toEqual([
        'crush80://status',
        'crush80://keymap',
        'crush80://lighting',
      ]);

      // Call set_keys
      const setRes = await client.callTool({
        name: 'set_keys',
        arguments: {
          edits: [{ layer: 0, row: 3, col: 0, keycode: 'KC_LCTL' }],
        },
      });
      expect(setRes.isError).toBeFalsy();
      expect(bridge.calls.at(-1)?.method).toBe('set_keys');

      // Call set_per_key_rgb
      await client.callTool({
        name: 'set_per_key_rgb',
        arguments: {
          zones: { wasd: '#38bdf8' },
        },
      });
      expect(bridge.calls.at(-1)).toEqual({
        method: 'set_per_key_rgb',
        params: { zones: { wasd: '#38bdf8' } },
      });

      // Read MCP resource
      const statusResource = await client.readResource({ uri: 'crush80://status' });
      expect(statusResource.contents[0]?.uri).toBe('crush80://status');

      // Safety-gated save
      const saveBlocked = await client.callTool({
        name: 'save_changes_to_keyboard',
        arguments: {},
      });
      const textContent = (saveBlocked.content[0] as { text: string }).text;
      expect(JSON.parse(textContent).blockedBySafetyPolicy).toBe(true);
    } finally {
      await client.close();
      await mcpServer.close();
    }
  });
});

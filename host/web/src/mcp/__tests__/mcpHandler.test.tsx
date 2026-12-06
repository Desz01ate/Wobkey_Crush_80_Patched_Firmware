import React, { useEffect, useRef } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MockViaTransport } from '../../protocol/mockTransport';
import { AppContextValue, AppProvider, useApp } from '../../state/appStore';

const Harness: React.FC<{
  transport: MockViaTransport;
  onReady: (api: AppContextValue) => void;
}> = ({ transport, onReady }) => {
  const app = useApp();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void app.connectWithTransport(transport, {
      writeDelayMs: 0,
      saveDelayMs: 0,
      retryBaseDelayMs: 0,
    });
  }, [app, transport]);

  useEffect(() => {
    if (app.connectionStatus === 'connected') {
      onReady(app);
    }
  }, [app, onReady]);

  return null;
};

describe('MCP Bridge Action Handler (executeMcpTool)', () => {
  it('stages key edits/swaps as a single Undo batch, previews lighting, and enforces Allow LLM Flash Save policy', async () => {
    const transport = new MockViaTransport({ pkrgSupported: true, pkrgEnabled: false });
    let latestApp!: AppContextValue;

    render(
      <AppProvider>
        <Harness
          transport={transport}
          onReady={(api) => {
            latestApp = api;
          }}
        />
      </AppProvider>
    );

    await waitFor(() => {
      expect(latestApp?.connectionStatus).toBe('connected');
    });

    // 1. Inspect status & keymap
    const status = (await latestApp.executeMcpTool('get_keyboard_status')) as {
      allowLlmSave: boolean;
      dirtyCount: number;
    };
    expect(status.allowLlmSave).toBe(false);
    expect(status.dirtyCount).toBe(0);

    // 2. Swap Esc (0,0) and Caps Lock (3,0) in one batch
    await act(async () => {
      await latestApp.executeMcpTool('swap_keys', {
        layer: 0,
        keyA: { row: 0, col: 0 },
        keyB: { row: 3, col: 0 },
      });
    });

    await waitFor(() => {
      expect(latestApp.dirtyCount).toBe(2);
    });
    // Draft updated, physical transport NOT written yet
    expect(latestApp.draftKeymap[0][0]).toBe(57); // Caps
    expect(latestApp.draftKeymap[0][3 * 16]).toBe(41); // Esc
    expect((transport.keymapBytes[0] << 8) | transport.keymapBytes[1]).toBe(41);

    // Single undo reverts both swapped keys
    await act(async () => {
      await latestApp.executeMcpTool('undo_changes', { steps: 1 });
    });
    await waitFor(() => {
      expect(latestApp.dirtyCount).toBe(0);
    });

    // 3. Stage key remap via string keycode name + test safety-gated save
    await act(async () => {
      await latestApp.executeMcpTool('set_keys', {
        edits: [{ layer: 0, row: 0, col: 0, keycode: 'KC_MUTE' }],
      });
    });
    await waitFor(() => {
      expect(latestApp.dirtyCount).toBe(1);
    });

    const blockedSave = (await latestApp.executeMcpTool('save_changes_to_keyboard')) as {
      committed: boolean;
      blockedBySafetyPolicy: boolean;
    };
    expect(blockedSave.committed).toBe(false);
    expect(blockedSave.blockedBySafetyPolicy).toBe(true);
    expect((transport.keymapBytes[0] << 8) | transport.keymapBytes[1]).toBe(41);

    // Enable Allow LLM Flash Save -> commits & verifies
    act(() => {
      latestApp.setAllowLlmSave(true);
    });
    await waitFor(() => {
      expect(latestApp.allowLlmSave).toBe(true);
    });

    let committedSave!: { committed: boolean; blockedBySafetyPolicy: boolean };
    await act(async () => {
      committedSave = (await latestApp.executeMcpTool('save_changes_to_keyboard')) as {
        committed: boolean;
        blockedBySafetyPolicy: boolean;
      };
    });
    expect(committedSave.committed).toBe(true);
    expect(committedSave.blockedBySafetyPolicy).toBe(false);
    expect((transport.keymapBytes[0] << 8) | transport.keymapBytes[1]).toBe(0x00a8);

    // 4. Per-key RGB & OEM lighting switching
    await act(async () => {
      await latestApp.executeMcpTool('set_per_key_rgb', {
        clear: true,
        zones: { wasd: '#38bdf8' },
        keys: [{ row: 0, col: 0, colorHex: '#ff0000' }],
      });
    });
    expect(transport.pkrgEnabled).toBe(true);
    expect(transport.pkrgActiveFrame[0]).toEqual([255, 0, 0]); // Esc LED #0

    await act(async () => {
      await latestApp.executeMcpTool('set_oem_lighting', {
        effect: 'Wave',
        brightness: 7,
      });
    });
    expect(transport.pkrgEnabled).toBe(false);
    expect(transport.oemRgb[2][0]).toBe(1);
    expect(transport.oemRgb[1][0]).toBe(7);
  });
});

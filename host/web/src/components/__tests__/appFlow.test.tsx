import React, { useEffect, useRef } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { MockViaTransport } from '../../protocol/mockTransport';
import { AppProvider, useApp } from '../../state/appStore';
import { StudioContent } from '../../App';

const AutoConnector: React.FC<{ transport: MockViaTransport }> = ({ transport }) => {
  const { connectWithTransport } = useApp();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void connectWithTransport(transport, {
      writeDelayMs: 0,
      saveDelayMs: 0,
      retryBaseDelayMs: 0,
    });
  }, [connectWithTransport, transport]);

  return null;
};

describe('Crush80 Studio end-to-end UI flow (MockViaTransport)', () => {
  it('supports staged keymap edits, Undo/Redo, verified Save, Unified Lighting switching, and Profiles Diff & Restore', async () => {
    const user = userEvent.setup();
    const transport = new MockViaTransport({ pkrgSupported: true, pkrgEnabled: false });

    render(
      <AppProvider>
        <AutoConnector transport={transport} />
        <StudioContent />
      </AppProvider>
    );

    // Wait for connected workspace
    await waitFor(() => {
      expect(screen.getByText(/Base \(Windows\)/i)).toBeInTheDocument();
    });

    // 1. Keymap staged edit -> Undo / Redo -> Save to Keyboard
    const escKey = document.querySelector('[data-key-id="0,0"]') as HTMLButtonElement;
    expect(escKey).toBeTruthy();
    await user.click(escKey);

    // Search for "Mute" and assign it to 0,0
    const searchBox = screen.getByLabelText('Search keycodes');
    await user.type(searchBox, 'Volume Mute');
    const muteTile = await screen.findByTitle('Volume Mute (KC_MUTE)');
    await user.click(muteTile);

    expect(screen.getByText(/1 unsaved/i)).toBeInTheDocument();

    // Undo and Redo
    await user.click(screen.getByLabelText('Undo'));
    expect(screen.queryByText(/1 unsaved/i)).not.toBeInTheDocument();

    await user.click(screen.getByLabelText('Redo'));
    expect(screen.getByText(/1 unsaved/i)).toBeInTheDocument();

    // Save to Keyboard & verify modal
    await user.click(screen.getByRole('button', { name: /Save 1 Change/i }));
    await waitFor(() => {
      expect(screen.getByText(/Verified & Saved/i)).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Done' }));

    // Verify transport keymap actually updated at (0,0) to KC_MUTE (0x00A8 = 168)
    expect((transport.keymapBytes[0] << 8) | transport.keymapBytes[1]).toBe(0x00a8);

    // 2. Unified Lighting: OEM <-> Per-Key Custom
    const nav = screen.getByRole('navigation', { name: 'Workspace Sections' });
    await user.click(within(nav).getByRole('button', { name: 'Lighting' }));
    await user.click(screen.getByRole('button', { name: /Per-Key Custom/i }));

    await waitFor(() => {
      expect(transport.pkrgEnabled).toBe(true);
    });

    // Paint Esc LED #0
    const lightingEsc = document.querySelector('[data-key-id="0,0"]') as HTMLButtonElement;
    await user.pointer({ keys: '[MouseLeft>]', target: lightingEsc });
    await user.pointer({ keys: '[/MouseLeft]' });

    await waitFor(() => {
      expect(transport.pkrgActiveFrame[0]).toEqual([56, 189, 248]); // default #38bdf8 brush
    });

    // Switch back to OEM Wave effect -> disables PKRG mode 0 first
    await user.click(screen.getByRole('button', { name: /Wave\s+Effect 1/i }));
    await waitFor(() => {
      expect(transport.pkrgEnabled).toBe(false);
    });
    expect(transport.oemRgb[2][0]).toBe(1);

    // 3. Profiles: Save Snapshot -> Modify Key -> Diff & Restore
    await user.click(within(nav).getByRole('button', { name: 'Profiles' }));
    const nameInput = screen.getByPlaceholderText(/Profile \/ snapshot name/i);
    await user.type(nameInput, 'Mute Esc Snapshot');
    await user.click(screen.getByRole('button', { name: /Save Snapshot/i }));

    await waitFor(() => {
      expect(screen.getByText('Mute Esc Snapshot')).toBeInTheDocument();
    });

    // Mutate transport keymap directly (simulating a different keymap on device), then Diff & Restore
    transport.keymapBytes[0] = 0;
    transport.keymapBytes[1] = 41; // Back to Esc

    await user.click(screen.getByRole('button', { name: /Diff & Restore/i }));
    await user.click(screen.getByRole('button', { name: /Restore & Verify/i }));

    await waitFor(() => {
      expect(screen.getByText(/Verified & Saved/i)).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect((transport.keymapBytes[0] << 8) | transport.keymapBytes[1]).toBe(0x00a8);
  });
});

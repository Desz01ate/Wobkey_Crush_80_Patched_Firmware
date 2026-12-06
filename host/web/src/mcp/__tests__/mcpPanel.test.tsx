import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AppProvider } from '../../state/appStore';
import { McpBridgePanel } from '../../components/McpBridgePanel';

describe('McpBridgePanel Streamable HTTP (Local & LAN) + Agent Setup Prompt', () => {
  it('defaults to Streamable HTTP in Local mode and switches cleanly to LAN mode with random token generation', async () => {
    const user = userEvent.setup();

    render(
      <AppProvider>
        <McpBridgePanel />
      </AppProvider>
    );

    await user.click(screen.getByRole('button', { name: 'MCP Bridge Settings' }));

    const promptPreview = screen.getByLabelText('Agent Setup Prompt Preview');
    expect(promptPreview.textContent).toContain('http://127.0.0.1:18081/mcp');
    expect(promptPreview.textContent).toContain('do NOT open or automate a web browser');

    const localConfig = screen.getByLabelText('MCP Client Config Preview').textContent ?? '';
    expect(localConfig).toContain('http://127.0.0.1:18081/mcp');

    // Switch to LAN mode
    await user.click(screen.getByRole('button', { name: /LAN \(HTTP\)/i }));

    const lanHostInput = screen.getByLabelText('LAN Host IP');
    await user.clear(lanHostInput);
    await user.type(lanHostInput, '192.168.1.42');

    const tokenInput = screen.getByLabelText('Bridge Token');
    await user.clear(tokenInput);
    await user.type(tokenInput, 'my-lan-secret');

    expect(screen.getByLabelText('MCP Bridge WebSocket URL')).toHaveValue('ws://192.168.1.42:18080');

    const updatedPrompt = screen.getByLabelText('Agent Setup Prompt Preview').textContent ?? '';
    expect(updatedPrompt).toContain('--lan');
    expect(updatedPrompt).toContain('192.168.1.42:18081/mcp');
    expect(updatedPrompt).toContain('my-lan-secret');

    const configPreview = screen.getByLabelText('MCP Client Config Preview').textContent ?? '';
    expect(configPreview).toContain('http://192.168.1.42:18081/mcp');
    expect(configPreview).toContain('Bearer my-lan-secret');

    // Generate a random LAN token and verify it propagates into prompt & config
    await user.click(screen.getByRole('button', { name: 'Generate Random Token' }));
    const generatedToken = (tokenInput as HTMLInputElement).value;
    expect(generatedToken).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(screen.getByLabelText('Agent Setup Prompt Preview').textContent).toContain(
      `--token ${generatedToken}`
    );
    expect(screen.getByLabelText('MCP Client Config Preview').textContent).toContain(
      `Bearer ${generatedToken}`
    );
  });
});

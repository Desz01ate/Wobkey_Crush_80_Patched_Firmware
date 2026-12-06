import React, { useMemo, useState } from 'react';
import { Bot, ShieldAlert, Copy, Check, Trash2, Sparkles, Wifi, Laptop, RefreshCw } from 'lucide-react';
import { useApp } from '../state/appStore';
import {
  buildAgentSetupPrompt,
  buildMcpClientConfig,
  extractHostFromWsUrl,
  extractPortFromWsUrl,
  generateRandomLanToken,
} from '../mcp/agentSetupPrompt';

export const McpBridgePanel: React.FC = () => {
  const {
    mcpEnabled,
    setMcpEnabled,
    mcpBridgeUrl,
    setMcpBridgeUrl,
    mcpBridgeToken,
    setMcpBridgeToken,
    mcpStatus,
    mcpError,
    allowLlmSave,
    setAllowLlmSave,
    mcpActivity,
    clearMcpActivity,
  } = useApp();

  const [open, setOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState(mcpBridgeUrl);
  const [tokenDraft, setTokenDraft] = useState(mcpBridgeToken);
  const [accessMode, setAccessMode] = useState<'local' | 'lan'>(() =>
    /127\.0\.0\.1|localhost/i.test(mcpBridgeUrl) ? 'local' : 'lan'
  );
  const [lanHost, setLanHost] = useState(() => extractHostFromWsUrl(mcpBridgeUrl, '192.168.1.100'));
  const [httpPort, setHttpPort] = useState('18081');
  const [copiedConfig, setCopiedConfig] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const bridgePort = extractPortFromWsUrl(urlDraft, 18080);
  const parsedHttpPort = Number.parseInt(httpPort, 10) || 18081;

  const clientConfigText = useMemo(
    () =>
      buildMcpClientConfig({
        mode: accessMode,
        bridgePort,
        httpPort: parsedHttpPort,
        lanHost,
        token: tokenDraft,
      }),
    [accessMode, bridgePort, parsedHttpPort, lanHost, tokenDraft]
  );

  const agentPromptText = useMemo(
    () =>
      buildAgentSetupPrompt({
        mode: accessMode,
        bridgePort,
        httpPort: parsedHttpPort,
        lanHost,
        token: tokenDraft,
      }),
    [accessMode, bridgePort, parsedHttpPort, lanHost, tokenDraft]
  );

  const statusLabel =
    mcpStatus === 'connected'
      ? 'MCP Connected'
      : mcpStatus === 'connecting'
        ? 'MCP Waiting…'
        : mcpStatus === 'error'
          ? 'MCP Error'
          : 'MCP Off';

  const pillClass =
    mcpStatus === 'connected' ? 'ok' : mcpEnabled ? 'warn' : '';

  const handleModeSwitch = (mode: 'local' | 'lan') => {
    setAccessMode(mode);
    if (mode === 'local') {
      const nextUrl = `ws://127.0.0.1:${bridgePort}`;
      setUrlDraft(nextUrl);
      setMcpBridgeUrl(nextUrl);
    } else {
      const host = lanHost.trim() || '192.168.1.100';
      const nextUrl = `ws://${host}:${bridgePort}`;
      setUrlDraft(nextUrl);
      setMcpBridgeUrl(nextUrl);
    }
  };

  const copyText = async (text: string, which: 'config' | 'prompt') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'config') {
        setCopiedConfig(true);
        setTimeout(() => setCopiedConfig(false), 1800);
      } else {
        setCopiedPrompt(true);
        setTimeout(() => setCopiedPrompt(false), 1800);
      }
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="popover-menu">
      <button
        type="button"
        className={`btn btn-sm ${mcpStatus === 'connected' ? 'btn-primary' : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="MCP Bridge Settings"
      >
        <Bot size={14} />
        <span>{statusLabel}</span>
      </button>

      {open && (
        <div
          className="popover-panel"
          style={{ width: 420, maxHeight: '82vh', overflowY: 'auto' }}
          role="dialog"
          aria-label="MCP Bridge Configuration"
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: '0.88rem' }}>MCP Streamable HTTP Bridge</strong>
            <span className={`pill ${pillClass}`}>{statusLabel}</span>
          </div>

          {/* Local vs LAN Mode Toggle */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 6,
              background: 'var(--bg-subtle)',
              padding: 4,
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
            }}
          >
            <button
              type="button"
              className={`btn btn-sm ${accessMode === 'local' ? 'btn-primary' : ''}`}
              style={{ border: 'none' }}
              onClick={() => handleModeSwitch('local')}
            >
              <Laptop size={13} /> Local (HTTP)
            </button>
            <button
              type="button"
              className={`btn btn-sm ${accessMode === 'lan' ? 'btn-primary' : ''}`}
              style={{ border: 'none' }}
              onClick={() => handleModeSwitch('lan')}
            >
              <Wifi size={13} /> LAN (HTTP)
            </button>
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="text"
              className="input mono"
              style={{ flex: 1, fontSize: '0.78rem' }}
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              onBlur={() => setMcpBridgeUrl(urlDraft)}
              aria-label="MCP Bridge WebSocket URL"
            />
            <button
              type="button"
              className={`btn btn-sm ${mcpEnabled ? 'btn-danger' : 'btn-primary'}`}
              onClick={() => {
                setMcpBridgeUrl(urlDraft);
                setMcpBridgeToken(tokenDraft);
                setMcpEnabled(!mcpEnabled);
              }}
            >
              {mcpEnabled ? 'Disable' : 'Enable'}
            </button>
          </div>

          <div className="drawer-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: accessMode === 'lan' ? '1fr 95px' : '1fr',
                gap: 6,
              }}
            >
              {accessMode === 'lan' && (
                <label style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                  Server LAN IP / Host
                  <input
                    type="text"
                    className="input mono"
                    style={{ width: '100%', marginTop: 3, fontSize: '0.76rem' }}
                    value={lanHost}
                    onChange={(e) => {
                      const nextHost = e.target.value;
                      setLanHost(nextHost);
                      const nextWs = `ws://${nextHost.trim() || '192.168.1.100'}:${bridgePort}`;
                      setUrlDraft(nextWs);
                      setMcpBridgeUrl(nextWs);
                    }}
                    placeholder="192.168.1.100"
                    aria-label="LAN Host IP"
                  />
                </label>
              )}
              <label style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                MCP HTTP Port
                <input
                  type="number"
                  className="input mono"
                  style={{ width: '100%', marginTop: 3, fontSize: '0.76rem' }}
                  value={httpPort}
                  onChange={(e) => setHttpPort(e.target.value)}
                  aria-label="MCP HTTP Port"
                />
              </label>
            </div>

            {accessMode === 'lan' && (
              <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                <span>Bridge / Bearer Token (recommended on LAN)</span>
                <div style={{ display: 'flex', gap: 6, marginTop: 3 }}>
                  <input
                    type="text"
                    className="input mono"
                    style={{ flex: 1, fontSize: '0.76rem' }}
                    value={tokenDraft}
                    onChange={(e) => {
                      setTokenDraft(e.target.value);
                      setMcpBridgeToken(e.target.value);
                    }}
                    placeholder="Generate or paste token"
                    aria-label="Bridge Token"
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    title="Generate random LAN token"
                    aria-label="Generate Random Token"
                    onClick={() => {
                      const next = generateRandomLanToken();
                      setTokenDraft(next);
                      setMcpBridgeToken(next);
                    }}
                  >
                    <RefreshCw size={12} /> Generate
                  </button>
                </div>
              </div>
            )}
          </div>

          {mcpError && (
            <div style={{ fontSize: '0.75rem', color: 'var(--amber)' }}>{mcpError}</div>
          )}

          <label
            className="drawer-card"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              cursor: 'pointer',
              borderColor: allowLlmSave ? 'var(--amber)' : undefined,
            }}
          >
            <input
              type="checkbox"
              checked={allowLlmSave}
              onChange={(e) => setAllowLlmSave(e.target.checked)}
              style={{ marginTop: 2 }}
            />
            <div style={{ fontSize: '0.78rem' }}>
              <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
                <ShieldAlert size={13} style={{ color: 'var(--amber)' }} />
                Allow LLM to Save to Keyboard Flash
              </div>
              <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>
                Off by default. LLMs can always stage keymap drafts and preview lighting; keep this
                off to review before clicking Save.
              </div>
            </div>
          </label>

          {/* Ready-to-copy Prompt for an AI Agent */}
          <div className="drawer-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
                <Sparkles size={13} style={{ color: 'var(--accent)' }} />
                Agent Auto-Setup Prompt
              </span>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void copyText(agentPromptText, 'prompt')}
              >
                {copiedPrompt ? <Check size={12} /> : <Copy size={12} />}
                {copiedPrompt ? 'Copied Prompt!' : 'Copy Agent Prompt'}
              </button>
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              Paste this prompt into an AI agent to build &amp; configure Streamable HTTP MCP:
            </div>
            <pre
              className="mono"
              aria-label="Agent Setup Prompt Preview"
              style={{
                margin: 0,
                padding: 8,
                borderRadius: 6,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                fontSize: '0.68rem',
                maxHeight: 110,
                overflow: 'auto',
                whiteSpace: 'pre-wrap',
              }}
            >
              {agentPromptText}
            </pre>
          </div>

          {/* Client Config JSON */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)' }}>
                MCP Client Config (Streamable HTTP — {accessMode === 'lan' ? 'LAN' : 'Local'})
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void copyText(clientConfigText, 'config')}
              >
                {copiedConfig ? <Check size={12} /> : <Copy size={12} />}
                {copiedConfig ? 'Copied' : 'Copy Config'}
              </button>
            </div>
            <pre
              className="mono"
              aria-label="MCP Client Config Preview"
              style={{
                margin: 0,
                padding: 8,
                borderRadius: 6,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                fontSize: '0.7rem',
                overflowX: 'auto',
              }}
            >
              {clientConfigText}
            </pre>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)' }}>
                Recent LLM Calls ({mcpActivity.length})
              </span>
              {mcpActivity.length > 0 && (
                <button type="button" className="btn btn-icon btn-sm" onClick={clearMcpActivity} aria-label="Clear LLM activity">
                  <Trash2 size={12} />
                </button>
              )}
            </div>
            {mcpActivity.length === 0 ? (
              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                No LLM tool calls yet.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 120, overflowY: 'auto' }}>
                {mcpActivity.map((a) => (
                  <div
                    key={a.id}
                    style={{
                      fontSize: '0.72rem',
                      padding: '4px 6px',
                      borderRadius: 5,
                      background: 'var(--bg-subtle)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 6,
                    }}
                  >
                    <span className="mono" style={{ color: a.ok ? 'var(--accent)' : 'var(--danger)' }}>
                      {a.method}
                    </span>
                    <span style={{ color: 'var(--text-muted)' }}>{a.timestamp}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

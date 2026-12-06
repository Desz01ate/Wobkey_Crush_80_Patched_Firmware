import React from 'react';
import {
  Keyboard,
  Lightbulb,
  FolderArchive,
  Play,
  Sun,
  Moon,
  Undo2,
  Redo2,
  Save,
  RotateCcw,
  LogOut,
  Activity,
} from 'lucide-react';
import { ActiveTab, useApp } from '../state/appStore';
import { McpBridgePanel } from './McpBridgePanel';

const TABS: Array<{ id: ActiveTab; label: string; icon: React.ReactNode }> = [
  { id: 'keymap', label: 'Keymap', icon: <Keyboard size={15} /> },
  { id: 'lighting', label: 'Lighting', icon: <Lightbulb size={15} /> },
  { id: 'macros', label: 'Macros', icon: <Play size={15} /> },
  { id: 'profiles', label: 'Profiles', icon: <FolderArchive size={15} /> },
  { id: 'tester', label: 'Key Tester', icon: <Activity size={15} /> },
];

export const TopBar: React.FC = () => {
  const {
    theme,
    toggleTheme,
    activeTab,
    setActiveTab,
    connectionStatus,
    transport,
    deviceDef,
    pkrgCaps,
    dirtyCount,
    canUndo,
    canRedo,
    undo,
    redo,
    discardDraft,
    savePendingChangesToKeyboard,
    disconnect,
  } = useApp();

  const isConnected = connectionStatus === 'connected';

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand">
          <div className="brand-mark">C80</div>
          <span>Crush80 Studio</span>
        </div>

        {isConnected && (
          <nav className="nav-tabs" aria-label="Workspace Sections">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`nav-tab ${activeTab === t.id ? 'active' : ''}`}
                onClick={() => setActiveTab(t.id)}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </nav>
        )}
      </div>

      <div className="topbar-right">
        {isConnected && (dirtyCount > 0 || canUndo || canRedo) && (
          <div className="save-bar" role="status" aria-live="polite">
            <button
              type="button"
              className="btn btn-icon btn-sm"
              onClick={undo}
              disabled={!canUndo}
              title="Undo"
              aria-label="Undo"
            >
              <Undo2 size={14} />
            </button>
            <button
              type="button"
              className="btn btn-icon btn-sm"
              onClick={redo}
              disabled={!canRedo}
              title="Redo"
              aria-label="Redo"
            >
              <Redo2 size={14} />
            </button>
            {dirtyCount > 0 && (
              <>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--amber)' }}>
                  {dirtyCount} unsaved
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={discardDraft}
                  title="Discard unsaved changes"
                >
                  <RotateCcw size={13} />
                  Discard
                </button>
                <button
                  type="button"
                  className="btn btn-amber btn-sm"
                  onClick={() => void savePendingChangesToKeyboard()}
                >
                  <Save size={13} />
                  Save {dirtyCount} {dirtyCount === 1 ? 'Change' : 'Changes'}
                </button>
              </>
            )}
          </div>
        )}

        {isConnected && transport && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span
              className={`pill ${
                transport.device.transportKind === 'wireless' ? 'warn' : 'ok'
              }`}
            >
              {deviceDef?.name ?? transport.device.productName}
              {transport.device.transportKind === 'wireless' && ' · Experimental Wireless'}
            </span>
            {pkrgCaps && <span className="pill accent">PKRG v{pkrgCaps.version}</span>}
          </div>
        )}

        <McpBridgePanel />

        <button
          type="button"
          className="btn btn-icon"
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
          aria-label="Toggle theme"
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>

        {isConnected && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void disconnect()}
            title="Disconnect keyboard"
          >
            <LogOut size={14} />
            Disconnect
          </button>
        )}
      </div>
    </header>
  );
};

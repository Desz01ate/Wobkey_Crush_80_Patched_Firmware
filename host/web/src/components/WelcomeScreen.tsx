import React, { useRef, useState } from 'react';
import { Usb, Upload, ShieldCheck, AlertTriangle, Trash2 } from 'lucide-react';
import { isWebHidSupported } from '../protocol/webhidTransport';
import { useApp } from '../state/appStore';

export const WelcomeScreen: React.FC = () => {
  const {
    connectWebHid,
    connectionStatus,
    connectionError,
    storedDevices,
    importDeviceDefinitionJson,
    deleteDeviceDefinition,
    profiles,
  } = useApp();

  const fileRef = useRef<HTMLInputElement>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const webHidOk = isWebHidSupported();

  const handleImportDevice = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const def = await importDeviceDefinitionJson(text);
      setImportMsg(`Imported VIA definition "${def.name}" (${def.id}).`);
    } catch (err) {
      setImportMsg(err instanceof Error ? err.message : 'Failed to import VIA JSON.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="welcome-wrap">
      <div className="welcome-card">
        <div className="welcome-hero">
          <span className="pill accent" style={{ alignSelf: 'flex-start' }}>
            WebHID · VIA v11/v12 · PKRG v2
          </span>
          <h1>Crush80 Studio</h1>
          <p>
            A streamlined, hardware-safe VIA peripheral configurator tailored for the{' '}
            <strong>Wobkey Crush 80</strong> (wired &amp; 2.4 GHz dongle), with full support for
            any VIA-compatible keyboard via standard VIA JSON definitions.
          </p>
        </div>

        {!webHidOk && (
          <div
            className="safety-note"
            style={{ borderColor: 'var(--amber)', background: 'var(--amber-soft)', marginBottom: 18 }}
          >
            <AlertTriangle size={18} style={{ flexShrink: 0, color: 'var(--amber)' }} />
            <div>
              <strong>WebHID not detected.</strong> Open this page in a Chromium-based browser
              (Chrome, Edge, or Brave) over HTTPS or localhost to connect directly over USB.
            </div>
          </div>
        )}

        {connectionError && (
          <div
            className="safety-note"
            style={{ borderColor: 'var(--danger)', background: 'var(--danger-soft)', marginBottom: 18 }}
          >
            <AlertTriangle size={18} style={{ flexShrink: 0, color: 'var(--danger)' }} />
            <div>{connectionError}</div>
          </div>
        )}

        {importMsg && (
          <div className="safety-note" style={{ marginBottom: 16, borderColor: 'var(--accent)' }}>
            <span>{importMsg}</span>
          </div>
        )}

        <div className="welcome-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!webHidOk || connectionStatus === 'connecting'}
            onClick={() => void connectWebHid()}
          >
            <Usb size={16} />
            {connectionStatus === 'connecting' ? 'Connecting…' : 'Connect Keyboard'}
          </button>

          <button
            type="button"
            className="btn"
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={16} />
            Import VIA Device JSON
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,.JSON"
            style={{ display: 'none' }}
            onChange={(e) => void handleImportDevice(e)}
          />
        </div>

        <div className="safety-note" style={{ marginBottom: 20 }}>
          <ShieldCheck size={18} style={{ flexShrink: 0, color: 'var(--green)' }} />
          <div>
            <strong>Hardware Safety Guarantee:</strong> Only the VIA HID interface (
            <code>0xFF60 / 0x61</code>) is ever requested or opened. Wireless mode-switch
            interface <code>0xFF1C</code> and OTA interface <code>0xFFEF</code> are strictly
            blocked. Close SignalRGB or other VIA apps before connecting.
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <div className="drawer-card">
            <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 6 }}>
              BUILT-IN DEVICE
            </div>
            <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>Wobkey Crush 80</div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 4 }}>
              Wired <code>320F:5055</code> · Dongle <code>320F:5088</code> · 92-LED PKRG v2
            </div>
          </div>

          <div className="drawer-card">
            <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 6 }}>
              LOCAL STORAGE
            </div>
            <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>
              {profiles.length} saved profile{profiles.length === 1 ? '' : 's'}
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 4 }}>
              Compatible with <code>via_backup.py</code> &amp; <code>Crush80FirmwareInstaller</code>
            </div>
          </div>
        </div>

        {storedDevices.length > 0 && (
          <div style={{ marginTop: 18 }}>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 8 }}>
              IMPORTED VIA DEFINITIONS ({storedDevices.length})
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {storedDevices.map((d) => (
                <div key={d.key} className="profile-item" style={{ padding: '8px 12px' }}>
                  <div>
                    <strong style={{ fontSize: '0.86rem' }}>{d.name}</strong>{' '}
                    <span className="mono" style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      {d.key}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-icon btn-sm btn-danger"
                    onClick={() => void deleteDeviceDefinition(d.key)}
                    aria-label={`Remove ${d.name}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

import React, { useMemo, useRef, useState } from 'react';
import { Save, Upload, Download, Trash2, RotateCcw, Edit3, X } from 'lucide-react';
import { useApp } from '../state/appStore';
import {
  ViaBackupRecord,
  exportViaConfigJson,
} from '../storage/profileRepository';
import { describeKeycode } from '../devices/keycodes';

export const ProfilesView: React.FC = () => {
  const {
    profiles,
    savedKeymap,
    deviceDef,
    pkrgCaps,
    saveProfileSnapshot,
    restoreProfileToKeyboard,
    deleteProfile,
    renameProfile,
    importProfileJson,
    storedDevices,
    importDeviceDefinitionJson,
    deleteDeviceDefinition,
  } = useApp();

  const [snapshotName, setSnapshotName] = useState('');
  const [snapshotNotes, setSnapshotNotes] = useState('');
  const [includePerKey, setIncludePerKey] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [diffTarget, setDiffTarget] = useState<ViaBackupRecord | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const importProfileRef = useRef<HTMLInputElement>(null);
  const importDeviceRef = useRef<HTMLInputElement>(null);

  const handleSaveSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    const saved = await saveProfileSnapshot(
      snapshotName || `Crush80 Snapshot ${new Date().toLocaleTimeString()}`,
      snapshotNotes,
      includePerKey
    );
    setSnapshotName('');
    setSnapshotNotes('');
    setStatusMsg(`Saved snapshot "${saved.name}".`);
  };

  const handleImportProfile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const baseName = file.name.replace(/\.json$/i, '');
      const rec = await importProfileJson(text, baseName);
      setStatusMsg(`Imported profile "${rec.name}" (${rec.layers} layers).`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      e.target.value = '';
    }
  };

  const handleImportDevice = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const def = await importDeviceDefinitionJson(text);
      setStatusMsg(`Imported VIA definition "${def.name}" (${def.id}).`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Device JSON import failed.');
    } finally {
      e.target.value = '';
    }
  };

  const handleExport = (record: ViaBackupRecord) => {
    const json = exportViaConfigJson(record.payload, { includeExtensions: false });
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${record.name.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const diffPreviewRows = useMemo(() => {
    if (!diffTarget) return [];
    const cols = diffTarget.matrixCols;
    const changes: Array<{ layer: number; row: number; col: number; oldCode: number; newCode: number }> = [];
    for (let l = 0; l < diffTarget.payload.keymap.length; l++) {
      const targetLayer = diffTarget.payload.keymap[l] ?? [];
      const currentLayer = savedKeymap[l] ?? [];
      for (let i = 0; i < targetLayer.length; i++) {
        if (currentLayer[i] !== targetLayer[i]) {
          changes.push({
            layer: l,
            row: Math.floor(i / cols),
            col: i % cols,
            oldCode: currentLayer[i] ?? 0,
            newCode: targetLayer[i],
          });
        }
      }
    }
    return changes;
  }, [diffTarget, savedKeymap]);

  return (
    <div className="workspace-main">
      {statusMsg && (
        <div className="panel" style={{ borderColor: 'var(--accent)', padding: '10px 14px', fontSize: '0.85rem' }}>
          {statusMsg}
        </div>
      )}

      {/* Save Snapshot + Import */}
      <form className="panel" onSubmit={(e) => void handleSaveSnapshot(e)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: '1rem' }}>Profiles &amp; Backups</h2>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => importProfileRef.current?.click()}>
              <Upload size={14} /> Import Backup JSON
            </button>
            <input
              ref={importProfileRef}
              type="file"
              accept=".json,.JSON"
              style={{ display: 'none' }}
              onChange={(e) => void handleImportProfile(e)}
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="text"
            className="input"
            style={{ flex: 1, minWidth: 180 }}
            placeholder="Profile / snapshot name…"
            value={snapshotName}
            onChange={(e) => setSnapshotName(e.target.value)}
          />
          <input
            type="text"
            className="input"
            style={{ flex: 1, minWidth: 180 }}
            placeholder="Optional notes…"
            value={snapshotNotes}
            onChange={(e) => setSnapshotNotes(e.target.value)}
          />
          {pkrgCaps && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem' }}>
              <input
                type="checkbox"
                checked={includePerKey}
                onChange={(e) => setIncludePerKey(e.target.checked)}
              />
              Include Per-Key RGB
            </label>
          )}
          <button type="submit" className="btn btn-primary btn-sm">
            <Save size={14} /> Save Snapshot
          </button>
        </div>

        <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
          Exported JSON files use the canonical schema compatible with <code>via_backup.py</code> and <code>Crush80FirmwareInstaller</code>.
        </div>
      </form>

      {/* Profile List */}
      <div className="panel">
        <div style={{ fontWeight: 700, fontSize: '0.88rem', marginBottom: 12 }}>
          Saved Profiles ({profiles.length})
        </div>

        {profiles.length === 0 ? (
          <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
            No profiles saved yet. Save a snapshot above or import a JSON backup.
          </div>
        ) : (
          <div className="profile-list">
            {profiles.map((rec) => (
              <div key={rec.id} className="profile-item">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {editingId === rec.id ? (
                      <>
                        <input
                          type="text"
                          className="input"
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={async () => {
                            await renameProfile(rec.id, editingName);
                            setEditingId(null);
                          }}
                        >
                          Save
                        </button>
                        <button type="button" className="btn btn-sm" onClick={() => setEditingId(null)}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <strong>{rec.name}</strong>
                        <span className="pill">{rec.source.toUpperCase()}</span>
                        {rec.payload.per_key_rgb && <span className="pill accent">Per-Key RGB</span>}
                      </>
                    )}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                    {rec.layers} layers ({rec.keyCount} keys) · RGB: {rec.rgbSummary} · SHA{' '}
                    <code className="mono">{rec.sha256.slice(0, 12)}</code>
                  </div>
                  {rec.notes && (
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>{rec.notes}</div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => setDiffTarget(rec)}
                  >
                    <RotateCcw size={13} /> Diff &amp; Restore
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleExport(rec)}
                    title="Export JSON compatible with via_backup.py & Crush80FirmwareInstaller"
                  >
                    <Download size={13} /> Export JSON
                  </button>
                  <button
                    type="button"
                    className="btn btn-icon btn-sm"
                    aria-label={`Rename ${rec.name}`}
                    onClick={() => {
                      setEditingId(rec.id);
                      setEditingName(rec.name);
                    }}
                  >
                    <Edit3 size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-icon btn-sm btn-danger"
                    aria-label={`Delete ${rec.name}`}
                    onClick={() => void deleteProfile(rec.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* VIA Device Definitions */}
      <div className="panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ fontWeight: 700, fontSize: '0.88rem' }}>
            Custom VIA Device Definitions ({storedDevices.length})
          </span>
          <button type="button" className="btn btn-sm" onClick={() => importDeviceRef.current?.click()}>
            <Upload size={14} /> Import VIA Device JSON
          </button>
          <input
            ref={importDeviceRef}
            type="file"
            accept=".json,.JSON"
            style={{ display: 'none' }}
            onChange={(e) => void handleImportDevice(e)}
          />
        </div>

        {storedDevices.length === 0 ? (
          <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            Crush 80 is built in. Import VIA v2/v3 JSON files here for any additional VIA keyboards.
          </div>
        ) : (
          <div className="profile-list">
            {storedDevices.map((d) => (
              <div key={d.key} className="profile-item" style={{ padding: '10px 14px' }}>
                <div>
                  <strong>{d.name}</strong>{' '}
                  <code className="mono" style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    {d.key}
                  </code>
                </div>
                <button
                  type="button"
                  className="btn btn-icon btn-sm btn-danger"
                  onClick={() => void deleteDeviceDefinition(d.key)}
                  aria-label={`Delete ${d.name}`}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Diff & Restore Preview Modal */}
      {diffTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Diff and Restore Preview">
          <div className="modal-card" style={{ maxWidth: 640 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0 }}>Restore "{diffTarget.name}"</h3>
              <button
                type="button"
                className="btn btn-icon btn-sm"
                aria-label="Close diff preview"
                onClick={() => setDiffTarget(null)}
              >
                <X size={15} />
              </button>
            </div>

            <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              {diffPreviewRows.length === 0
                ? 'Keymap matches the current keyboard state (0 key changes). Restoring will apply RGB settings and verify bytes.'
                : `${diffPreviewRows.length} keymap entry change(s) will be written and verified:`}
            </div>

            {diffPreviewRows.length > 0 && (
              <div
                className="drawer-card"
                style={{ maxHeight: 240, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}
              >
                {diffPreviewRows.slice(0, 80).map((c, idx) => {
                  const oldDesc = describeKeycode(c.oldCode, deviceDef ?? undefined);
                  const newDesc = describeKeycode(c.newCode, deviceDef ?? undefined);
                  return (
                    <div
                      key={idx}
                      style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}
                    >
                      <span className="mono" style={{ color: 'var(--text-muted)' }}>
                        L{c.layer} R{c.row}C{c.col}
                      </span>
                      <span>
                        <span style={{ color: 'var(--text-secondary)' }}>{oldDesc.shortLabel}</span>
                        {' → '}
                        <strong style={{ color: 'var(--accent)' }}>{newDesc.shortLabel}</strong>
                      </span>
                    </div>
                  );
                })}
                {diffPreviewRows.length > 80 && (
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                    …and {diffPreviewRows.length - 80} more changes
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn" onClick={() => setDiffTarget(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const target = diffTarget;
                  setDiffTarget(null);
                  await restoreProfileToKeyboard(target);
                }}
              >
                Restore &amp; Verify
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

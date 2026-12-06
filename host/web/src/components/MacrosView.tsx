import React, { useMemo, useState } from 'react';
import { Plus, Trash2, ArrowUp, ArrowDown } from 'lucide-react';
import { useApp } from '../state/appStore';
import { MacroAction } from '../protocol/types';
import { encodeMacroBuffer } from '../protocol/viaProtocol';
import { describeKeycode, keyboardEventToKeycode } from '../devices/keycodes';

export const MacrosView: React.FC = () => {
  const { capabilities, draftMacros, setDraftMacros, deviceDef } = useApp();
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [textInput, setTextInput] = useState('');
  const [delayInput, setDelayInput] = useState('50');
  const [capturingAction, setCapturingAction] = useState<'tap' | 'down' | 'up' | null>(null);

  const macroCount = capabilities?.macroCount ?? draftMacros.length;
  const bufferSize = capabilities?.macroBufferSize ?? 0;

  const usedBytes = useMemo(() => {
    try {
      const buf = encodeMacroBuffer(draftMacros, Math.max(bufferSize, 65536));
      let lastNonZero = -1;
      for (let i = buf.length - 1; i >= 0; i--) {
        if (buf[i] !== 0) {
          lastNonZero = i;
          break;
        }
      }
      return Math.max(draftMacros.length, lastNonZero + 1);
    } catch {
      return bufferSize + 1;
    }
  }, [draftMacros, bufferSize]);

  if (macroCount === 0 || bufferSize === 0) {
    return (
      <div className="workspace-main">
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Macros</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
            The connected keyboard reported 0 macro slots or no dynamic macro buffer.
          </p>
        </div>
      </div>
    );
  }

  const currentActions = draftMacros[selectedIdx] ?? [];

  const updateCurrent = (nextActions: MacroAction[]) => {
    const nextAll = draftMacros.map((m, i) => (i === selectedIdx ? nextActions : m));
    setDraftMacros(nextAll);
  };

  const addText = () => {
    if (!textInput) return;
    updateCurrent([...currentActions, { type: 'text', text: textInput }]);
    setTextInput('');
  };

  const addDelay = () => {
    const ms = Number.parseInt(delayInput, 10);
    if (Number.isFinite(ms) && ms > 0) {
      updateCurrent([...currentActions, { type: 'delay', ms }]);
    }
  };

  const handleCaptureKeyDown = (e: React.KeyboardEvent) => {
    if (!capturingAction) return;
    e.preventDefault();
    e.stopPropagation();
    const kc = keyboardEventToKeycode(e.nativeEvent);
    if (kc !== null) {
      updateCurrent([...currentActions, { type: capturingAction, keycode: kc & 0xff }]);
      setCapturingAction(null);
    }
  };

  const moveStep = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= currentActions.length) return;
    const copy = [...currentActions];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    updateCurrent(copy);
  };

  const removeStep = (idx: number) => {
    updateCurrent(currentActions.filter((_, i) => i !== idx));
  };

  return (
    <div className="workspace-body">
      <div className="workspace-main">
        <div className="panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1rem' }}>Macro M{selectedIdx}</h2>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Assign <code>M{selectedIdx}</code> in Keymap → Macros, then save changes from the top bar.
            </span>
          </div>
          <div style={{ minWidth: 200 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', marginBottom: 4 }}>
              <span>Buffer Usage</span>
              <span className="mono">
                {usedBytes} / {bufferSize} bytes
              </span>
            </div>
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{
                  width: `${Math.min(100, Math.round((usedBytes / Math.max(1, bufferSize)) * 100))}%`,
                  background: usedBytes > bufferSize ? 'var(--danger)' : 'var(--accent)',
                }}
              />
            </div>
          </div>
        </div>

        {/* Slot Selector */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {Array.from({ length: macroCount }, (_, idx) => {
            const hasSteps = (draftMacros[idx]?.length ?? 0) > 0;
            return (
              <button
                key={idx}
                type="button"
                className={`layer-tab ${selectedIdx === idx ? 'active' : ''}`}
                onClick={() => setSelectedIdx(idx)}
              >
                M{idx} {hasSteps ? `(${draftMacros[idx].length})` : ''}
              </button>
            );
          })}
        </div>

        {/* Action Builder */}
        <div
          className="panel"
          onKeyDown={handleCaptureKeyDown}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="text"
              className="input"
              style={{ minWidth: 220 }}
              placeholder="Type text string…"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
            />
            <button type="button" className="btn btn-sm btn-primary" onClick={addText}>
              <Plus size={13} /> Add Text
            </button>

            <input
              type="number"
              className="input mono"
              style={{ width: 84 }}
              min={1}
              max={10000}
              value={delayInput}
              onChange={(e) => setDelayInput(e.target.value)}
            />
            <button type="button" className="btn btn-sm" onClick={addDelay}>
              + Delay (ms)
            </button>

            {(['tap', 'down', 'up'] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                className={`btn btn-sm ${capturingAction === kind ? 'btn-amber' : ''}`}
                onClick={() => setCapturingAction(capturingAction === kind ? null : kind)}
              >
                {capturingAction === kind ? `Press key for ${kind.toUpperCase()}…` : `+ Key ${kind}`}
              </button>
            ))}

            {currentActions.length > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                style={{ marginLeft: 'auto' }}
                onClick={() => updateCurrent([])}
              >
                Clear M{selectedIdx}
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {currentActions.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: '0.84rem', padding: '12px 0' }}>
                Macro M{selectedIdx} is empty. Add text, key taps, or delays above.
              </div>
            ) : (
              currentActions.map((act, idx) => (
                <div key={idx} className="profile-item" style={{ padding: '8px 12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span className="pill">{act.type.toUpperCase()}</span>
                    <span className="mono" style={{ fontSize: '0.85rem' }}>
                      {act.type === 'text'
                        ? `"${act.text}"`
                        : act.type === 'delay'
                          ? `${act.ms} ms`
                          : describeKeycode(act.keycode, deviceDef ?? undefined).friendlyName}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="btn btn-icon btn-sm"
                      onClick={() => moveStep(idx, -1)}
                      disabled={idx === 0}
                      aria-label="Move up"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon btn-sm"
                      onClick={() => moveStep(idx, 1)}
                      disabled={idx === currentActions.length - 1}
                      aria-label="Move down"
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon btn-sm btn-danger"
                      onClick={() => removeStep(idx)}
                      aria-label="Remove step"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

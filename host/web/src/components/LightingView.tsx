import React, { useState } from 'react';
import { Paintbrush, Pipette, Eraser, Save, Sparkles, Trash2, Check } from 'lucide-react';
import { useApp } from '../state/appStore';
import { CRUSH80_OEM_EFFECTS, CRUSH80_ZONES } from '../devices/crush80';
import { evaluateViaShowIf } from '../devices/viaJsonParser';
import { PhysicalKeyDef } from '../devices/types';
import { RgbColor } from '../protocol/types';
import { createBlackFrame, PKRG_LED_COUNT } from '../protocol/pkrgProtocol';
import { hexToRgb, qmkHsToRgb, rgbToHex, rgbToQmkHsv } from '../utils/color';
import { KeyboardCanvas } from './KeyboardCanvas';

const QUICK_SWATCHES = [
  '#38bdf8', '#6366f1', '#ec4899', '#ef4444',
  '#f59e0b', '#22c55e', '#ffffff', '#000000',
];

type BrushTool = 'paint' | 'eyedropper' | 'eraser';

export const LightingView: React.FC = () => {
  const {
    deviceDef,
    oemRgb,
    genericMenuValues,
    lightingMode,
    pkrgCaps,
    pkrgColors,
    selectOemEffect,
    selectPerKeyMode,
    updateOemBrightness,
    updateOemSpeed,
    updateOemColor,
    updateGenericMenuValue,
    saveOemLighting,
    updatePerKeyLeds,
    applyPerKeyFrame,
    perKeyPresets,
    savePerKeyPreset,
    deletePerKeyPreset,
  } = useApp();

  const [brushHex, setBrushHex] = useState('#38bdf8');
  const [brushTool, setBrushTool] = useState<BrushTool>('paint');
  const [presetName, setPresetName] = useState('');
  const [oemSavedMsg, setOemSavedMsg] = useState(false);

  if (!deviceDef) return null;

  const oemHex = rgbToHex(qmkHsToRgb(oemRgb.hue, oemRgb.saturation));
  const currentEffect = CRUSH80_OEM_EFFECTS.find((e) => e.id === oemRgb.effect) ?? CRUSH80_OEM_EFFECTS[6];

  const handleSaveOem = async () => {
    const ok = await saveOemLighting();
    if (ok) {
      setOemSavedMsg(true);
      setTimeout(() => setOemSavedMsg(false), 2000);
    }
  };

  const handlePaintKey = (key: PhysicalKeyDef, isRightClick = false) => {
    if (!key.ledIndices || key.ledIndices.length === 0) return;

    if (isRightClick || brushTool === 'eyedropper') {
      const sampled = pkrgColors[key.ledIndices[0]] ?? [0, 0, 0];
      setBrushHex(rgbToHex(sampled));
      if (brushTool === 'eyedropper') setBrushTool('paint');
      return;
    }

    const rgb: RgbColor = brushTool === 'eraser' ? [0, 0, 0] : hexToRgb(brushHex);
    updatePerKeyLeds(key.ledIndices, rgb);
  };

  const paintZone = (zoneKeys: 'wasd' | 'arrows' | 'modifiers' | 'f-row' | 'alphas') => {
    const rgb = hexToRgb(brushHex);
    const indices: number[] = [];
    for (const k of deviceDef.keys) {
      const id = `${k.row},${k.col}`;
      const matches =
        zoneKeys === 'wasd'
          ? (CRUSH80_ZONES.wasd as readonly string[]).includes(id)
          : zoneKeys === 'arrows'
            ? (CRUSH80_ZONES.arrows as readonly string[]).includes(id)
            : k.zone === zoneKeys;
      if (matches && k.ledIndices) {
        indices.push(...k.ledIndices);
      }
    }
    if (indices.length > 0) {
      updatePerKeyLeds(indices, rgb);
    }
  };

  const fillAllPerKey = () => {
    const rgb = hexToRgb(brushHex);
    void applyPerKeyFrame(Array.from({ length: PKRG_LED_COUNT }, () => [...rgb] as RgbColor));
  };

  const clearAllPerKey = () => {
    void applyPerKeyFrame(createBlackFrame(PKRG_LED_COUNT));
  };

  const handleSavePreset = async () => {
    await savePerKeyPreset(presetName || `Preset ${perKeyPresets.length + 1}`);
    setPresetName('');
  };

  // Generic VIA device lighting renderer
  if (!deviceDef.isCrush80) {
    return (
      <div className="workspace-main">
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: '1.05rem' }}>{deviceDef.name} Lighting</h2>
            <button type="button" className="btn btn-sm" onClick={() => void handleSaveOem()}>
              <Save size={14} /> {oemSavedMsg ? 'Saved!' : 'Save to Keyboard'}
            </button>
          </div>
          {deviceDef.menus.length === 0 ? (
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
              This VIA JSON definition does not declare any custom lighting menus.
            </p>
          ) : (
            deviceDef.menus.map((section) => (
              <div key={section.label} style={{ marginBottom: 16 }}>
                {section.content.map((group) => (
                  <div key={group.label} className="drawer-card" style={{ marginBottom: 10 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.84rem', marginBottom: 10 }}>{group.label}</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {group.content
                        .filter((c) => evaluateViaShowIf(c.showIf, genericMenuValues))
                        .map((ctrl) => {
                          const [id, ch, valId] = ctrl.content;
                          const val = genericMenuValues[id] ?? 0;
                          if (ctrl.type === 'range') {
                            const [min, max] = (ctrl.options as [number, number]) ?? [0, 255];
                            return (
                              <label key={id} style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: '0.85rem' }}>
                                <span style={{ minWidth: 130 }}>{ctrl.label}</span>
                                <input
                                  type="range"
                                  min={min}
                                  max={max}
                                  value={val}
                                  onChange={(e) =>
                                    void updateGenericMenuValue(id, ch, valId, [Number(e.target.value)])
                                  }
                                />
                                <span className="mono">{val}</span>
                              </label>
                            );
                          }
                          if (ctrl.type === 'dropdown' && Array.isArray(ctrl.options)) {
                            return (
                              <label key={id} style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: '0.85rem' }}>
                                <span style={{ minWidth: 130 }}>{ctrl.label}</span>
                                <select
                                  className="select"
                                  value={val}
                                  onChange={(e) =>
                                    void updateGenericMenuValue(id, ch, valId, [Number(e.target.value)])
                                  }
                                >
                                  {(ctrl.options as Array<[string, number]>).map(([lbl, optVal]) => (
                                    <option key={optVal} value={optVal}>
                                      {lbl}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            );
                          }
                          return null;
                        })}
                    </div>
                  </div>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="workspace-main">
      {/* Shared Brightness & Save Bar */}
      <div className="panel" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <span style={{ fontWeight: 700, fontSize: '0.9rem' }}>Shared Brightness</span>
          <input
            type="range"
            aria-label="Brightness"
            min={0}
            max={9}
            value={oemRgb.brightness}
            onChange={(e) => updateOemBrightness(Number(e.target.value))}
          />
          <span className="mono" style={{ fontSize: '0.85rem', minWidth: 32 }}>
            {oemRgb.brightness} / 9
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {lightingMode === 'per-key' && pkrgCaps && (
            <span className="pill accent">
              {pkrgCaps.streamingSupported ? 'PKRG v2 Streaming (Wired)' : 'PKRG v2 Chunked (Wireless)'}
            </span>
          )}
          <button type="button" className="btn btn-sm" onClick={() => void handleSaveOem()}>
            {oemSavedMsg ? <Check size={14} /> : <Save size={14} />}
            {oemSavedMsg ? 'OEM Lighting Saved' : 'Save OEM Lighting to Flash'}
          </button>
        </div>
      </div>

      {/* Unified Effect Selector (OEM + Per-Key Custom) */}
      <div className="panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <span style={{ fontWeight: 700, fontSize: '0.88rem' }}>Lighting Mode &amp; Effects</span>
          <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            All changes preview live on the keyboard
          </span>
        </div>

        <div className="effect-grid">
          <button
            type="button"
            className={`effect-card perkey-card ${lightingMode === 'per-key' ? 'active' : ''}`}
            disabled={!pkrgCaps}
            onClick={() => void selectPerKeyMode()}
            title={
              pkrgCaps
                ? 'Enable per-key RGB painting (uses Effect 6 + PKRG v2)'
                : 'Requires PKRG v2 patched firmware'
            }
          >
            <span style={{ fontWeight: 700, fontSize: '0.84rem', display: 'flex', alignItems: 'center', gap: 5 }}>
              <Sparkles size={13} /> Per-Key Custom
            </span>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              {pkrgCaps ? '92-LED Studio' : 'PKRG v2 not detected'}
            </span>
          </button>

          {CRUSH80_OEM_EFFECTS.map((eff) => {
            const isActive = lightingMode === 'oem' && oemRgb.effect === eff.id;
            return (
              <button
                key={eff.id}
                type="button"
                className={`effect-card ${isActive ? 'active' : ''}`}
                onClick={() => void selectOemEffect(eff.id)}
              >
                <span style={{ fontWeight: 600, fontSize: '0.82rem' }}>{eff.label}</span>
                <span className="mono" style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                  Effect {eff.id}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Contextual Inspector: OEM vs Per-Key Studio */}
      {lightingMode === 'oem' ? (
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
            {currentEffect.label} Settings
          </div>

          {currentEffect.supportsSpeed && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: '0.86rem' }}>
              <span style={{ minWidth: 110 }}>Effect Speed</span>
              <input
                type="range"
                aria-label="Effect Speed"
                min={0}
                max={4}
                value={oemRgb.speed}
                onChange={(e) => updateOemSpeed(Number(e.target.value))}
              />
              <span className="mono">{oemRgb.speed} / 4</span>
            </label>
          )}

          {currentEffect.supportsColor && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: '0.86rem' }}>
                <span style={{ minWidth: 110 }}>Color (H, S)</span>
                <input
                  type="color"
                  aria-label="OEM Color Picker"
                  value={oemHex}
                  onChange={(e) => {
                    const [h, s] = rgbToQmkHsv(hexToRgb(e.target.value));
                    updateOemColor(h, s);
                  }}
                />
                <span className="mono" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  H={oemRgb.hue} · S={oemRgb.saturation}
                </span>
              </div>

              <div className="swatch-row">
                {QUICK_SWATCHES.filter((s) => s !== '#000000').map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className="swatch"
                    style={{ background: hex }}
                    aria-label={`Color ${hex}`}
                    onClick={() => {
                      const [h, s] = rgbToQmkHsv(hexToRgb(hex));
                      updateOemColor(h, s);
                    }}
                  />
                ))}
              </div>
            </div>
          )}

          {!currentEffect.supportsSpeed && !currentEffect.supportsColor && (
            <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              No extra parameters for this effect.
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <input
                  type="color"
                  aria-label="Brush Color"
                  value={brushHex}
                  onChange={(e) => {
                    setBrushHex(e.target.value);
                    setBrushTool('paint');
                  }}
                />
                <button
                  type="button"
                  className={`btn btn-sm ${brushTool === 'paint' ? 'btn-primary' : ''}`}
                  onClick={() => setBrushTool('paint')}
                >
                  <Paintbrush size={13} /> Paint
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${brushTool === 'eyedropper' ? 'btn-primary' : ''}`}
                  onClick={() => setBrushTool('eyedropper')}
                >
                  <Pipette size={13} /> Eyedropper
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${brushTool === 'eraser' ? 'btn-primary' : ''}`}
                  onClick={() => setBrushTool('eraser')}
                >
                  <Eraser size={13} /> Eraser
                </button>
                <button type="button" className="btn btn-sm" onClick={fillAllPerKey}>
                  Fill All
                </button>
                <button type="button" className="btn btn-sm" onClick={clearAllPerKey}>
                  Clear
                </button>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-sm" onClick={() => paintZone('wasd')}>WASD</button>
                <button type="button" className="btn btn-sm" onClick={() => paintZone('arrows')}>Arrows</button>
                <button type="button" className="btn btn-sm" onClick={() => paintZone('f-row')}>F-Row</button>
                <button type="button" className="btn btn-sm" onClick={() => paintZone('modifiers')}>Modifiers</button>
                <button type="button" className="btn btn-sm" onClick={() => paintZone('alphas')}>Alphas</button>
              </div>
            </div>

            <div className="swatch-row">
              {QUICK_SWATCHES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  className="swatch"
                  style={{
                    background: hex,
                    outline: brushHex.toLowerCase() === hex ? '2px solid var(--accent)' : undefined,
                  }}
                  aria-label={`Brush ${hex}`}
                  onClick={() => {
                    setBrushHex(hex);
                    setBrushTool('paint');
                  }}
                />
              ))}
            </div>

            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Click or drag across keys to paint. Right-click any key to sample its color. Note: Per-key MCU RAM resets to OEM lighting after a power cycle; save presets below to re-apply anytime.
            </div>
          </div>

          <KeyboardCanvas
            deviceDef={deviceDef}
            mode="per-key"
            perKeyColors={pkrgColors}
            onPaintKey={handlePaintKey}
          />

          <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <span style={{ fontWeight: 700, fontSize: '0.88rem' }}>
                Local Per-Key Color Presets ({perKeyPresets.length})
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="text"
                  className="input"
                  placeholder="Preset name…"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                />
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleSavePreset()}>
                  Save Preset
                </button>
              </div>
            </div>

            {perKeyPresets.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {perKeyPresets.map((p) => (
                  <div
                    key={p.id}
                    className="drawer-card"
                    style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px' }}
                  >
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void applyPerKeyFrame(p.colors)}
                    >
                      Apply "{p.name}"
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon btn-sm btn-danger"
                      aria-label={`Delete ${p.name}`}
                      onClick={() => void deletePerKeyPreset(p.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

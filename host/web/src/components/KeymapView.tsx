import React, { useEffect, useMemo, useState } from 'react';
import { SlidersHorizontal, Search, Keyboard, Sparkles } from 'lucide-react';
import { useApp } from '../state/appStore';
import { KeyboardCanvas } from './KeyboardCanvas';
import {
  KeycodeCategory,
  buildPickerCatalog,
  describeKeycode,
  keyboardEventToKeycode,
  searchKeycodes,
} from '../devices/keycodes';

const CATEGORY_TABS: Array<{ id: 'all' | KeycodeCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'custom', label: 'Crush 80' },
  { id: 'basic', label: 'Basic' },
  { id: 'modifiers', label: 'Modifiers' },
  { id: 'navigation', label: 'Nav' },
  { id: 'media', label: 'Media' },
  { id: 'layers', label: 'Layers' },
  { id: 'lighting', label: 'Lighting' },
  { id: 'macros', label: 'Macros' },
  { id: 'special', label: 'Special' },
];

export const KeymapView: React.FC = () => {
  const {
    deviceDef,
    capabilities,
    activeLayer,
    setActiveLayer,
    selectedKeyId,
    setSelectedKeyId,
    draftKeymap,
    keymapDiffs,
    setDraftKey,
    crush80Layout,
    setCrush80Layout,
  } = useApp();

  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<'all' | KeycodeCategory>('all');
  const [isCapturing, setIsCapturing] = useState(false);
  const [showLayoutMenu, setShowLayoutMenu] = useState(false);
  const [hexInput, setHexInput] = useState('');

  const selectedKey = useMemo(
    () => deviceDef?.keys.find((k) => k.id === selectedKeyId) ?? deviceDef?.keys[0] ?? null,
    [deviceDef, selectedKeyId]
  );

  const dirtyKeyIds = useMemo(() => {
    const set = new Set<string>();
    if (!deviceDef) return set;
    for (const d of keymapDiffs) {
      if (d.layer !== activeLayer) continue;
      for (const k of deviceDef.keys) {
        if (k.row === d.row && k.col === d.col) {
          set.add(k.id);
        }
      }
    }
    return set;
  }, [deviceDef, keymapDiffs, activeLayer]);

  const currentCode = useMemo(() => {
    if (!deviceDef || !selectedKey) return 0;
    const idx = selectedKey.row * deviceDef.matrix.cols + selectedKey.col;
    return draftKeymap[activeLayer]?.[idx] ?? 0;
  }, [deviceDef, selectedKey, draftKeymap, activeLayer]);

  const currentDesc = useMemo(
    () => describeKeycode(currentCode, deviceDef ?? undefined),
    [currentCode, deviceDef]
  );

  const catalog = useMemo(
    () =>
      buildPickerCatalog(
        deviceDef ?? undefined,
        capabilities?.layers ?? 4,
        capabilities?.macroCount ?? 16
      ),
    [deviceDef, capabilities]
  );

  const filteredCatalog = useMemo(() => {
    const byCat =
      category === 'all' ? catalog : catalog.filter((item) => item.category === category);
    return searchKeycodes(byCat, searchQuery);
  }, [catalog, category, searchQuery]);

  // "Press key / combo to bind" listener
  useEffect(() => {
    if (!isCapturing || !selectedKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const kc = keyboardEventToKeycode(e);
      if (kc !== null) {
        setDraftKey(activeLayer, selectedKey.row, selectedKey.col, kc);
        // Only stop listening when a non-modifier key is pressed, or if user clicks a pure modifier
        const isPureMod = kc >= 0xe0 && kc <= 0xe7;
        if (!isPureMod) {
          setIsCapturing(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isCapturing, selectedKey, activeLayer, setDraftKey]);

  if (!deviceDef) {
    return null;
  }

  const layerCount = capabilities?.layers ?? draftKeymap.length;
  const visibleCategories = deviceDef.customKeycodes.length
    ? CATEGORY_TABS
    : CATEGORY_TABS.filter((c) => c.id !== 'custom');

  const assignKeycode = (code: number) => {
    if (!selectedKey) return;
    setDraftKey(activeLayer, selectedKey.row, selectedKey.col, code);
  };

  const applyHex = () => {
    const clean = hexInput.trim().replace(/^0x/i, '');
    if (!clean) return;
    const parsed = Number.parseInt(clean, 16);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 0xffff) {
      assignKeycode(parsed);
      setHexInput('');
    }
  };

  return (
    <div className="workspace-body">
      <div className="workspace-main">
        <div className="stage-toolbar">
          <div className="layer-tabs" role="tablist" aria-label="Keymap Layers">
            {Array.from({ length: layerCount }, (_, idx) => (
              <button
                key={idx}
                type="button"
                role="tab"
                aria-selected={activeLayer === idx}
                className={`layer-tab ${activeLayer === idx ? 'active' : ''}`}
                onClick={() => setActiveLayer(idx)}
              >
                {deviceDef.layerNames[idx] ?? `Layer ${idx}`}
              </button>
            ))}
          </div>

          {deviceDef.isCrush80 && (
            <div className="popover-menu">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowLayoutMenu((v) => !v)}
              >
                <SlidersHorizontal size={14} />
                Physical Layout
              </button>

              {showLayoutMenu && (
                <div className="popover-panel">
                  <div style={{ fontWeight: 700, fontSize: '0.82rem' }}>Crush 80 Layout Options</div>
                  <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
                    <span>Enter Style</span>
                    <select
                      className="select"
                      value={crush80Layout.enterStyle}
                      onChange={(e) =>
                        setCrush80Layout({
                          ...crush80Layout,
                          enterStyle: e.target.value as 'ansi' | 'iso',
                        })
                      }
                    >
                      <option value="ansi">ANSI</option>
                      <option value="iso">ISO</option>
                    </select>
                  </label>
                  <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
                    <span>Backspace</span>
                    <select
                      className="select"
                      value={crush80Layout.backspaceStyle}
                      onChange={(e) =>
                        setCrush80Layout({
                          ...crush80Layout,
                          backspaceStyle: e.target.value as 'standard' | 'split',
                        })
                      }
                    >
                      <option value="standard">Standard 2u</option>
                      <option value="split">Split (1u + 1u)</option>
                    </select>
                  </label>
                  <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
                    <span>Spacebar</span>
                    <select
                      className="select"
                      value={crush80Layout.spacebarStyle}
                      onChange={(e) =>
                        setCrush80Layout({
                          ...crush80Layout,
                          spacebarStyle: e.target.value as 'standard' | 'split',
                        })
                      }
                    >
                      <option value="standard">Standard 6.25u</option>
                      <option value="split">Split (2.75 + 1.25 + 2.25)</option>
                    </select>
                  </label>
                  <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
                    <span>Show F13 / Mute key</span>
                    <input
                      type="checkbox"
                      checked={crush80Layout.showF13}
                      onChange={(e) =>
                        setCrush80Layout({ ...crush80Layout, showF13: e.target.checked })
                      }
                    />
                  </label>
                </div>
              )}
            </div>
          )}
        </div>

        <KeyboardCanvas
          deviceDef={deviceDef}
          mode="keymap"
          layerKeycodes={draftKeymap[activeLayer] ?? []}
          dirtyKeyIds={dirtyKeyIds}
          selectedKeyId={selectedKey?.id ?? null}
          onSelectKey={(k) => {
            setSelectedKeyId(k.id);
            setIsCapturing(false);
          }}
        />

        <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between' }}>
          <span>
            Click any key on the board to inspect or reassign it. Modified keys show an amber dot until saved.
          </span>
          <span>
            Matrix {deviceDef.matrix.rows}×{deviceDef.matrix.cols}
          </span>
        </div>
      </div>

      {/* Right Inspector Drawer */}
      <aside className="inspector-drawer" aria-label="Key Inspector">
        {selectedKey ? (
          <div className="drawer-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)' }}>
                SELECTED KEY · R{selectedKey.row} C{selectedKey.col}
              </span>
              <span className="mono" style={{ fontSize: '0.74rem', color: 'var(--accent)' }}>
                {currentDesc.qmkName}
              </span>
            </div>
            <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>{currentDesc.friendlyName}</div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
              {currentDesc.description}
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button
                type="button"
                className={`btn btn-sm ${isCapturing ? 'btn-amber' : 'btn-primary'}`}
                style={{ flex: 1 }}
                onClick={() => setIsCapturing((v) => !v)}
              >
                <Keyboard size={14} />
                {isCapturing ? 'Listening… Press key/combo (Click to cancel)' : 'Press key / combo to bind'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => assignKeycode(0x0001)}
                title="Set transparent (falls through to base layer)"
              >
                ▽ Trans
              </button>
            </div>
          </div>
        ) : (
          <div className="drawer-card">Select a key on the keyboard to edit.</div>
        )}

        <div style={{ position: 'relative' }}>
          <Search
            size={14}
            style={{
              position: 'absolute',
              left: 10,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--text-muted)',
            }}
          />
          <input
            type="search"
            className="input"
            style={{ width: '100%', paddingLeft: 32 }}
            placeholder="Search keys, Bluetooth, WinLock, 0x…"
            aria-label="Search keycodes"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="category-pills">
          {visibleCategories.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`cat-pill ${category === c.id ? 'active' : ''}`}
              onClick={() => setCategory(c.id)}
            >
              {c.id === 'custom' && <Sparkles size={11} style={{ marginRight: 3, verticalAlign: 'middle' }} />}
              {c.label}
            </button>
          ))}
        </div>

        <div className="keycode-grid" role="list">
          {filteredCatalog.map((item) => (
            <button
              key={`${item.category}-${item.code}`}
              type="button"
              className="kc-tile"
              title={`${item.friendlyName} (${item.qmkName})`}
              onClick={() => assignKeycode(item.code)}
            >
              <span className="kc-tile-short">{item.shortLabel}</span>
              <span className="kc-tile-name">{item.friendlyName}</span>
            </button>
          ))}
          {filteredCatalog.length === 0 && (
            <div style={{ gridColumn: '1 / -1', color: 'var(--text-muted)', fontSize: '0.82rem', padding: 12 }}>
              No matching keycodes.
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
          <input
            type="text"
            className="input mono"
            style={{ flex: 1, fontSize: '0.8rem' }}
            placeholder="Raw hex e.g. 0x7F05"
            value={hexInput}
            onChange={(e) => setHexInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyHex();
            }}
          />
          <button type="button" className="btn btn-sm" onClick={applyHex}>
            Set Hex
          </button>
        </div>
      </aside>
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useApp } from '../state/appStore';
import { describeKeycode, eventCodeToBasicKeycode } from '../devices/keycodes';
import { KeyboardCanvas } from './KeyboardCanvas';

export const KeyTesterView: React.FC = () => {
  const { deviceDef, draftKeymap, viaClient } = useApp();
  const [activeCoords, setActiveCoords] = useState<Set<string>>(() => new Set());
  const [seenCoords, setSeenCoords] = useState<Set<string>>(() => new Set());
  const [matrixCoords, setMatrixCoords] = useState<Set<string>>(() => new Set());
  const [pollMatrix, setPollMatrix] = useState(false);
  const [lastEventInfo, setLastEventInfo] = useState<{
    key: string;
    code: string;
    qmkName: string;
  } | null>(null);

  // Map basic QMK code -> matching physical key coordinates on layer 0
  const coordsByBasicCode = useMemo(() => {
    const map = new Map<number, string[]>();
    if (!deviceDef || !draftKeymap[0]) return map;
    for (const k of deviceDef.keys) {
      const idx = k.row * deviceDef.matrix.cols + k.col;
      const kc = draftKeymap[0][idx] ?? 0;
      const list = map.get(kc) ?? [];
      list.push(`${k.row},${k.col}`);
      map.set(kc, list);
    }
    return map;
  }, [deviceDef, draftKeymap]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const qmk = eventCodeToBasicKeycode(e.code);
      if (qmk === null) return;
      const desc = describeKeycode(qmk, deviceDef ?? undefined);
      setLastEventInfo({ key: e.key, code: e.code, qmkName: desc.qmkName });

      const matched = coordsByBasicCode.get(qmk) ?? [];
      if (matched.length > 0) {
        setActiveCoords((prev) => {
          const next = new Set(prev);
          matched.forEach((c) => next.add(c));
          return next;
        });
        setSeenCoords((prev) => {
          const next = new Set(prev);
          matched.forEach((c) => next.add(c));
          return next;
        });
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const qmk = eventCodeToBasicKeycode(e.code);
      if (qmk === null) return;
      const matched = coordsByBasicCode.get(qmk) ?? [];
      if (matched.length > 0) {
        setActiveCoords((prev) => {
          const next = new Set(prev);
          matched.forEach((c) => next.delete(c));
          return next;
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [coordsByBasicCode, deviceDef]);

  useEffect(() => {
    if (!pollMatrix || !viaClient || !deviceDef) {
      setMatrixCoords(new Set());
      return;
    }
    let cancelled = false;
    const timer = setInterval(async () => {
      if (cancelled) return;
      const mat = await viaClient.readSwitchMatrixState(
        deviceDef.matrix.rows,
        deviceDef.matrix.cols
      );
      if (!mat || cancelled) return;
      const down = new Set<string>();
      for (let r = 0; r < mat.length; r++) {
        for (let c = 0; c < mat[r].length; c++) {
          if (mat[r][c]) down.add(`${r},${c}`);
        }
      }
      setMatrixCoords(down);
      if (down.size > 0) {
        setSeenCoords((prev) => {
          const next = new Set(prev);
          down.forEach((d) => next.add(d));
          return next;
        });
      }
    }, 80);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pollMatrix, viaClient, deviceDef]);

  if (!deviceDef) return null;

  const combinedActive = new Set([...activeCoords, ...matrixCoords]);

  return (
    <div className="workspace-main">
      <div className="panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>Live Key Tester</div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Press keys on your keyboard to verify switches and bindings. Tested: <strong>{seenCoords.size}</strong>
            </div>
          </div>

          {lastEventInfo && (
            <div className="pill accent mono">
              {lastEventInfo.code} → {lastEventInfo.qmkName}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem' }}>
            <input
              type="checkbox"
              checked={pollMatrix}
              onChange={(e) => setPollMatrix(e.target.checked)}
            />
            Hardware Matrix Poll (tests Fn key)
          </label>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setSeenCoords(new Set());
              setActiveCoords(new Set());
              setLastEventInfo(null);
            }}
          >
            <RotateCcw size={13} /> Clear
          </button>
        </div>
      </div>

      <KeyboardCanvas
        deviceDef={deviceDef}
        mode="tester"
        layerKeycodes={draftKeymap[0] ?? []}
        activeTesterCoords={combinedActive}
        seenTesterCoords={seenCoords}
      />
    </div>
  );
};

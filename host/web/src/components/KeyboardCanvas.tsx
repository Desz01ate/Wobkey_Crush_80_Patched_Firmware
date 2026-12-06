import React, { useMemo, useState } from 'react';
import { PhysicalKeyDef, ViaDeviceDefinition } from '../devices/types';
import { describeKeycode } from '../devices/keycodes';
import { RgbColor } from '../protocol/types';
import { rgbToHex } from '../utils/color';

export interface KeyboardCanvasProps {
  deviceDef: ViaDeviceDefinition;
  mode: 'keymap' | 'per-key' | 'tester';
  layerKeycodes?: number[];
  dirtyKeyIds?: Set<string>;
  selectedKeyId?: string | null;
  perKeyColors?: RgbColor[];
  activeTesterCoords?: Set<string>;
  seenTesterCoords?: Set<string>;
  onSelectKey?: (key: PhysicalKeyDef) => void;
  onPaintKey?: (key: PhysicalKeyDef, isRightClick?: boolean) => void;
}

const UNIT_PX = 52;
const KEY_GAP = 4;

export const KeyboardCanvas: React.FC<KeyboardCanvasProps> = ({
  deviceDef,
  mode,
  layerKeycodes = [],
  dirtyKeyIds,
  selectedKeyId,
  perKeyColors,
  activeTesterCoords,
  seenTesterCoords,
  onSelectKey,
  onPaintKey,
}) => {
  const [isDraggingPaint, setIsDraggingPaint] = useState(false);

  const bounds = useMemo(() => {
    let maxX = 1;
    let maxY = 1;
    for (const k of deviceDef.keys) {
      maxX = Math.max(maxX, k.x + k.w);
      maxY = Math.max(maxY, k.y + k.h);
      if (k.x2 !== undefined && k.w2 !== undefined) {
        maxX = Math.max(maxX, k.x2 + k.w2);
      }
      if (k.y2 !== undefined && k.h2 !== undefined) {
        maxY = Math.max(maxY, k.y2 + k.h2);
      }
    }
    return {
      width: Math.round(maxX * UNIT_PX),
      height: Math.round(maxY * UNIT_PX),
    };
  }, [deviceDef.keys]);

  const handleMouseUp = () => setIsDraggingPaint(false);

  return (
    <div
      className="keyboard-stage"
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
    >
      <div
        className="keyboard-plate"
        style={{
          width: bounds.width + 28,
          height: bounds.height + 28,
        }}
      >
        <div
          style={{
            position: 'relative',
            width: bounds.width,
            height: bounds.height,
          }}
        >
          {deviceDef.keys.map((k) => {
            const idx = k.row * deviceDef.matrix.cols + k.col;
            const code = layerKeycodes[idx] ?? 0;
            const desc = describeKeycode(code, deviceDef);

            const left = k.x * UNIT_PX + KEY_GAP / 2;
            const top = k.y * UNIT_PX + KEY_GAP / 2;
            const width = k.w * UNIT_PX - KEY_GAP;
            const height = k.h * UNIT_PX - KEY_GAP;

            const isSelected = mode === 'keymap' && selectedKeyId === k.id;
            const isDirty = mode === 'keymap' && dirtyKeyIds?.has(k.id);
            const coordKey = `${k.row},${k.col}`;
            const isTesterActive = mode === 'tester' && activeTesterCoords?.has(coordKey);
            const isTesterSeen = mode === 'tester' && seenTesterCoords?.has(coordKey);
            const isMod = k.zone === 'modifiers' || k.w > 1.1;

            let ledColorStyle: React.CSSProperties | undefined;
            if (mode === 'per-key' && perKeyColors && k.ledIndices && k.ledIndices.length > 0) {
              const rgb = perKeyColors[k.ledIndices[0]] ?? [0, 0, 0];
              const hex = rgbToHex(rgb);
              const lit = rgb[0] > 8 || rgb[1] > 8 || rgb[2] > 8;
              ledColorStyle = {
                borderColor: lit ? hex : undefined,
                boxShadow: lit
                  ? `0 0 12px ${hex}88, inset 0 0 0 2px ${hex}, 0 3px 0 var(--keycap-shadow)`
                  : undefined,
                background: lit
                  ? `linear-gradient(180deg, ${hex}44 0%, var(--keycap-bg) 100%)`
                  : undefined,
              };
            }

            const classNames = [
              'keycap',
              isMod ? 'mod' : '',
              isSelected ? 'selected' : '',
              isDirty ? 'dirty' : '',
              isTesterActive ? 'tester-active' : '',
              isTesterSeen ? 'tester-seen' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <React.Fragment key={k.id}>
                {k.x2 !== undefined && k.y2 !== undefined && k.w2 !== undefined && k.h2 !== undefined && (
                  <div
                    aria-hidden="true"
                    className={classNames}
                    style={{
                      left: k.x2 * UNIT_PX + KEY_GAP / 2,
                      top: k.y2 * UNIT_PX + KEY_GAP / 2,
                      width: k.w2 * UNIT_PX - KEY_GAP,
                      height: k.h2 * UNIT_PX - KEY_GAP,
                      pointerEvents: 'none',
                      ...(ledColorStyle ?? {}),
                    }}
                  />
                )}
                <button
                  type="button"
                  data-key-id={k.id}
                  data-coord={coordKey}
                  className={classNames}
                  style={{
                    left,
                    top,
                    width,
                    height,
                    ...(ledColorStyle ?? {}),
                  }}
                  title={
                    mode === 'per-key'
                      ? `${desc.friendlyName} (LED ${k.ledIndices?.join(', ') ?? 'none'})`
                      : `${desc.friendlyName} [${desc.qmkName}]`
                  }
                  onMouseDown={(e) => {
                    if (mode === 'per-key') {
                      e.preventDefault();
                      setIsDraggingPaint(true);
                      onPaintKey?.(k, e.button === 2);
                    }
                  }}
                  onMouseEnter={() => {
                    if (mode === 'per-key' && isDraggingPaint) {
                      onPaintKey?.(k, false);
                    }
                  }}
                  onContextMenu={(e) => {
                    if (mode === 'per-key') {
                      e.preventDefault();
                      onPaintKey?.(k, true);
                    }
                  }}
                  onClick={() => {
                    if (mode === 'keymap') {
                      onSelectKey?.(k);
                    }
                  }}
                >
                  <span className="keycap-label">{desc.shortLabel}</span>
                  <span className="keycap-sub">
                    {mode === 'per-key' && k.ledIndices
                      ? `#${k.ledIndices[0]}`
                      : desc.isCustom
                        ? 'CUSTOM'
                        : desc.code === 0
                          ? ''
                          : desc.qmkName.startsWith('KC_')
                            ? ''
                            : desc.qmkName}
                  </span>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );
};

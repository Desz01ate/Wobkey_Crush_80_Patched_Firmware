import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildCrush80Keys, createCrush80DeviceDefinition } from '../crush80';
import { describeKeycode, encodeComboKeycode, keyboardEventToKeycode } from '../keycodes';
import { parseViaDeviceJson } from '../viaJsonParser';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');

describe('Crush 80 layout, keycodes, and VIA JSON parser', () => {
  it('decodes real hardware/layouts/via_config.json keycodes accurately', () => {
    const raw = fs.readFileSync(path.join(REPO_ROOT, 'hardware/layouts/via_config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { keymap: number[][] };
    const crush80 = createCrush80DeviceDefinition();

    // Layer 0
    expect(describeKeycode(parsed.keymap[0][0], crush80).shortLabel).toBe('Esc');
    expect(describeKeycode(parsed.keymap[0][90], crush80).qmkName).toBe('MO(1)');

    // Layer 1 Crush 80 custom keycodes 32512..32527
    expect(describeKeycode(32512, crush80).friendlyName).toBe('2.4G MODE');
    expect(describeKeycode(32513, crush80).friendlyName).toBe('Bluetooth 1');
    expect(describeKeycode(32517, crush80).friendlyName).toBe('LOCK WIN KEY');
    expect(describeKeycode(32527, crush80).friendlyName).toBe('BATTERY STATUS');

    // Layer 1 layer switches & RGB controls
    expect(describeKeycode(20992, crush80).qmkName).toBe('TO(0)');
    expect(describeKeycode(20994, crush80).qmkName).toBe('TO(2)');
    expect(describeKeycode(30753, crush80).qmkName).toBe('RGB_MOD');
    expect(describeKeycode(30759, crush80).qmkName).toBe('RGB_VAI');
  });

  it('encodes and decodes modifier combos and keyboard events', () => {
    const combo = encodeComboKeycode(0x29, { ctrl: true, shift: true }); // Ctrl+Shift+Esc
    expect(combo).toBe(0x0329);
    const desc = describeKeycode(combo);
    expect(desc.friendlyName).toBe('LCtrl + LShift + Escape');

    const captured = keyboardEventToKeycode({
      code: 'KeyC',
      ctrlKey: true,
      shiftKey: false,
      altKey: false,
      metaKey: false,
    });
    expect(captured).toBe(0x0106);
  });

  it('covers all 92 LED indices across Crush 80 ANSI and ISO layouts without overlapping keys', () => {
    for (const enterStyle of ['ansi', 'iso'] as const) {
      for (const spacebarStyle of ['standard', 'split'] as const) {
        for (const backspaceStyle of ['standard', 'split'] as const) {
          const keys = buildCrush80Keys({
            enterStyle,
            spacebarStyle,
            backspaceStyle,
            showF13: true,
          });
          const coveredLeds = new Set<number>();
          for (const k of keys) {
            for (const led of k.ledIndices ?? []) {
              coveredLeds.add(led);
            }
          }
          expect(coveredLeds.size).toBe(92);

          // Ensure no duplicate primary bounding boxes overlap
          for (let i = 0; i < keys.length; i++) {
            for (let j = i + 1; j < keys.length; j++) {
              const a = keys[i];
              const b = keys[j];
              const overlapX = a.x < b.x + b.w && a.x + a.w > b.x;
              const overlapY = a.y < b.y + b.h && a.y + a.h > b.y;
              expect(overlapX && overlapY).toBe(false);
            }
          }
        }
      }
    }
  });

  it('parses hardware/layouts/Crush80-RGB-USB.JSON and generic VIA v2/v3 JSONs', () => {
    const crushJson = fs.readFileSync(
      path.join(REPO_ROOT, 'hardware/layouts/Crush80-RGB-USB.JSON'),
      'utf8'
    );
    const def = parseViaDeviceJson(crushJson, 11);
    expect(def.name).toBe('Crush 80');
    expect(def.vendorId).toBe(0x320f);
    expect(def.productId).toBe(0x5055);
    expect(def.matrix).toEqual({ rows: 8, cols: 16 });
    expect(def.customKeycodes).toHaveLength(16);
    expect(def.keys.length).toBeGreaterThan(80);
    expect(def.menus.length).toBe(1);

    const genericJson = JSON.stringify({
      name: 'Sample 65%',
      vendorId: '0x1234',
      productId: '0xABCD',
      matrix: { rows: 5, cols: 15 },
      layouts: {
        keymap: [
          ['0,0', '0,1', { w: 2 }, '0,2'],
          [{ w: 1.5 }, '1,0', '1,1'],
        ],
      },
    });
    const genericDef = parseViaDeviceJson(genericJson, 12);
    expect(genericDef.id).toBe('1234:abcd');
    expect(genericDef.isCrush80).toBe(false);
    expect(genericDef.customKeycodeBase).toBe(0x7e00);
    expect(genericDef.keys).toHaveLength(5);
  });
});

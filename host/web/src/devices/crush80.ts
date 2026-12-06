import {
  Crush80LayoutOptions,
  CustomKeycodeDef,
  DEFAULT_CRUSH80_LAYOUT_OPTIONS,
  PhysicalKeyDef,
  ViaDeviceDefinition,
  ViaMenuSection,
} from './types';

export const CRUSH80_MATRIX_ROWS = 8;
export const CRUSH80_MATRIX_COLS = 16;

export interface Crush80EffectDef {
  id: number;
  name: string;
  label: string;
  supportsColor: boolean;
  supportsSpeed: boolean;
}

export const CRUSH80_OEM_EFFECTS: Crush80EffectDef[] = [
  { id: 0, name: 'OFF_MODE', label: 'Off', supportsColor: false, supportsSpeed: false },
  { id: 1, name: 'WAVE_MODE', label: 'Wave', supportsColor: true, supportsSpeed: true },
  { id: 2, name: 'COLOUR_CLOUD_MODE', label: 'Color Cloud', supportsColor: true, supportsSpeed: true },
  { id: 3, name: 'VORTEX_MODE', label: 'Vortex', supportsColor: true, supportsSpeed: true },
  { id: 4, name: 'MIX_COLOUR_MODE', label: 'Mix Color', supportsColor: false, supportsSpeed: true },
  { id: 5, name: 'BREATHE_MODE', label: 'Breathe', supportsColor: true, supportsSpeed: true },
  { id: 6, name: 'LIGHT_MODE', label: 'Solid Color', supportsColor: true, supportsSpeed: false },
  { id: 7, name: 'SLOWLY_OFF_MODE', label: 'Slowly Off', supportsColor: true, supportsSpeed: true },
  { id: 8, name: 'STONE_MODE', label: 'Stone', supportsColor: true, supportsSpeed: true },
  { id: 9, name: 'LASER_MODE', label: 'Laser', supportsColor: true, supportsSpeed: true },
  { id: 10, name: 'STARRY_MODE', label: 'Starry', supportsColor: true, supportsSpeed: true },
  { id: 11, name: 'FLOWERS_OPEN_MODE', label: 'Flowers Open', supportsColor: true, supportsSpeed: true },
  { id: 12, name: 'TRAVERSE_MODE', label: 'Traverse', supportsColor: true, supportsSpeed: true },
  { id: 13, name: 'WAVE_BAR_MODE', label: 'Wave Bar', supportsColor: true, supportsSpeed: true },
  { id: 14, name: 'METEOR_MODE', label: 'Meteor', supportsColor: true, supportsSpeed: true },
  { id: 15, name: 'RAIN_MODE', label: 'Rain', supportsColor: true, supportsSpeed: true },
  { id: 16, name: 'SCAN_MODE', label: 'Scan', supportsColor: true, supportsSpeed: true },
  { id: 17, name: 'TRIGGER_COLOUR_MODE', label: 'Trigger Color', supportsColor: true, supportsSpeed: true },
  { id: 18, name: 'CENTER_SPREAD_MODE', label: 'Center Spread', supportsColor: true, supportsSpeed: true },
];

export const CRUSH80_CUSTOM_KEYCODES: CustomKeycodeDef[] = [
  { name: '2.4G MODE', title: 'Switch keyboard output to 2.4 GHz wireless', shortName: '2.4G' },
  { name: 'Bluetooth 1', title: 'Select Bluetooth slot 1', shortName: 'BT 1' },
  { name: 'Bluetooth 2', title: 'Select Bluetooth slot 2', shortName: 'BT 2' },
  { name: 'Bluetooth 3', title: 'Select Bluetooth slot 3', shortName: 'BT 3' },
  { name: 'Work Pattern Change', title: 'Cycle BLE / 2.4G / USB mode', shortName: 'MODE' },
  { name: 'LOCK WIN KEY', title: 'Lock or unlock Windows key', shortName: 'WINLOCK' },
  { name: 'MAC WIN CHANGE', title: 'Toggle Windows / macOS layout', shortName: 'WIN/MAC' },
  { name: 'LED LOGO MODE', title: 'Cycle front logo LED mode', shortName: 'LOGO MOD' },
  { name: 'LED LOGO COLOUR', title: 'Cycle front logo LED color', shortName: 'LOGO CLR' },
  { name: 'LED LOGO POWER', title: 'Toggle front logo LED power', shortName: 'LOGO PWR' },
  { name: 'LED SIDE MODE', title: 'Cycle side underglow mode', shortName: 'SIDE MOD' },
  { name: 'LED SIDE COLOUR', title: 'Cycle side underglow color', shortName: 'SIDE CLR' },
  { name: 'LED SIDE POWER', title: 'Toggle side underglow power', shortName: 'SIDE PWR' },
  { name: 'KEY SCAN DELAY', title: 'Adjust key scan / debounce delay', shortName: 'DEBOUNCE' },
  { name: 'LED SYSTEM POWER', title: 'Toggle system LEDs power', shortName: 'LED PWR' },
  { name: 'BATTERY STATUS', title: 'Display battery level on number row', shortName: 'BATTERY' },
];

export const CRUSH80_LAYER_NAMES = ['Base (Windows)', 'Fn Layer', 'Base (Mac)', 'Layer 3'];

export const CRUSH80_ZONES = {
  wasd: ['2,2', '3,1', '3,2', '3,3'], // W, A, S, D
  arrows: ['4,14', '5,13', '5,14', '5,15'],
} as const;

export const CRUSH80_MENUS: ViaMenuSection[] = [
  {
    label: 'Lighting',
    content: [
      {
        label: 'Backlight',
        content: [
          { label: 'Brightness', type: 'range', options: [0, 9], content: ['id_qmk_rgb_matrix_brightness', 3, 1] },
          {
            label: 'Effect',
            type: 'dropdown',
            content: ['id_qmk_rgb_matrix_effect', 3, 2],
            options: CRUSH80_OEM_EFFECTS.map((e) => [e.label, e.id]),
          },
          {
            label: 'Effect Speed',
            type: 'range',
            options: [0, 4],
            content: ['id_qmk_rgb_matrix_effect_speed', 3, 3],
            showIf: '{id_qmk_rgb_matrix_effect} != 0',
          },
          {
            label: 'Color',
            type: 'color',
            content: ['id_qmk_rgb_matrix_color', 3, 4],
            showIf: '{id_qmk_rgb_matrix_effect} != 0',
          },
        ],
      },
    ],
  },
];

/**
 * Builds the non-overlapping physical TKL key geometry for the Wobkey Crush 80,
 * mapping every VIA matrix coordinate (row, col) and all 92 PKRG LED slots (0..91).
 */
export function buildCrush80Keys(options: Crush80LayoutOptions = DEFAULT_CRUSH80_LAYOUT_OPTIONS): PhysicalKeyDef[] {
  const keys: PhysicalKeyDef[] = [];
  const push = (k: Omit<PhysicalKeyDef, 'id'>) => {
    keys.push({ ...k, id: `${k.row},${k.col}` });
  };

  // Row 0: Function row (y = 0) — 15u main + 0.25u gap + 3u nav = 18.25u total
  push({ row: 0, col: 0, x: 0, y: 0, w: 1, h: 1, zone: 'modifiers', ledIndices: [0] }); // Esc
  push({ row: 0, col: 1, x: 1.25, y: 0, w: 1, h: 1, zone: 'f-row', ledIndices: [1] });
  push({ row: 0, col: 2, x: 2.25, y: 0, w: 1, h: 1, zone: 'f-row', ledIndices: [2] });
  push({ row: 0, col: 3, x: 3.25, y: 0, w: 1, h: 1, zone: 'f-row', ledIndices: [3] });
  push({ row: 0, col: 4, x: 4.25, y: 0, w: 1, h: 1, zone: 'f-row', ledIndices: [4] });
  push({ row: 0, col: 5, x: 5.5, y: 0, w: 1, h: 1, zone: 'f-row', ledIndices: [5] });
  push({ row: 0, col: 6, x: 6.5, y: 0, w: 1, h: 1, zone: 'f-row', ledIndices: [6] });
  push({ row: 0, col: 7, x: 7.5, y: 0, w: 1, h: 1, zone: 'f-row', ledIndices: [7] });
  push({ row: 0, col: 8, x: 8.5, y: 0, w: 1, h: 1, zone: 'f-row', ledIndices: [8] });
  push({ row: 0, col: 9, x: 9.75, y: 0, w: 1, h: 1, zone: 'f-row', ledIndices: [9] });
  push({ row: 0, col: 10, x: 10.75, y: 0, w: 1, h: 1, zone: 'f-row', ledIndices: [10] });
  push({ row: 0, col: 11, x: 11.75, y: 0, w: 1, h: 1, zone: 'f-row', ledIndices: [11] });
  push({ row: 0, col: 12, x: 12.75, y: 0, w: 1, h: 1, zone: 'f-row', ledIndices: [12] });
  if (options.showF13) {
    push({ row: 4, col: 12, x: 14.0, y: 0, w: 1, h: 1, zone: 'f-row', ledIndices: [13] }); // F13 / Mute
  }
  push({ row: 0, col: 13, x: 15.25, y: 0, w: 1, h: 1, zone: 'nav', ledIndices: [14] }); // PrtSc
  push({ row: 0, col: 14, x: 16.25, y: 0, w: 1, h: 1, zone: 'nav', ledIndices: [15] }); // ScrLk
  push({ row: 0, col: 15, x: 17.25, y: 0, w: 1, h: 1, zone: 'nav', ledIndices: [16] }); // Pause

  // Row 1: Number row (y = 1.25)
  for (let c = 0; c <= 12; c++) {
    push({
      row: 1,
      col: c,
      x: c,
      y: 1.25,
      w: 1,
      h: 1,
      zone: 'alphas',
      ledIndices: [17 + c],
    });
  }
  if (options.backspaceStyle === 'split') {
    push({ row: 4, col: 15, x: 13, y: 1.25, w: 1, h: 1, zone: 'modifiers', ledIndices: [30] });
    push({ row: 1, col: 13, x: 14, y: 1.25, w: 1, h: 1, zone: 'modifiers', ledIndices: [30] });
  } else {
    push({ row: 1, col: 13, x: 13, y: 1.25, w: 2, h: 1, zone: 'modifiers', ledIndices: [30] });
  }
  push({ row: 1, col: 14, x: 15.25, y: 1.25, w: 1, h: 1, zone: 'nav', ledIndices: [31] }); // Ins
  push({ row: 1, col: 15, x: 16.25, y: 1.25, w: 1, h: 1, zone: 'nav', ledIndices: [32] }); // Home
  push({ row: 3, col: 14, x: 17.25, y: 1.25, w: 1, h: 1, zone: 'nav', ledIndices: [33] }); // PgUp

  // Row 2: QWERTY row (y = 2.25)
  push({ row: 2, col: 0, x: 0, y: 2.25, w: 1.5, h: 1, zone: 'modifiers', ledIndices: [34] }); // Tab
  for (let c = 1; c <= 12; c++) {
    push({
      row: 2,
      col: c,
      x: 0.5 + c,
      y: 2.25,
      w: 1,
      h: 1,
      zone: c === 2 ? 'wasd' : 'alphas',
      ledIndices: [34 + c], // Q=35 .. ]=46
    });
  }
  if (options.enterStyle === 'ansi') {
    push({ row: 2, col: 13, x: 13.5, y: 2.25, w: 1.5, h: 1, zone: 'modifiers', ledIndices: [47] }); // Backslash
  }
  push({ row: 2, col: 14, x: 15.25, y: 2.25, w: 1, h: 1, zone: 'nav', ledIndices: [48] }); // Del
  push({ row: 2, col: 15, x: 16.25, y: 2.25, w: 1, h: 1, zone: 'nav', ledIndices: [49] }); // End
  push({ row: 3, col: 15, x: 17.25, y: 2.25, w: 1, h: 1, zone: 'nav', ledIndices: [50] }); // PgDn

  // Row 3: Home row (y = 3.25)
  push({ row: 3, col: 0, x: 0, y: 3.25, w: 1.75, h: 1, zone: 'modifiers', ledIndices: [51, 52] }); // Caps Lock
  for (let c = 1; c <= 11; c++) {
    push({
      row: 3,
      col: c,
      x: 0.75 + c,
      y: 3.25,
      w: 1,
      h: 1,
      zone: c >= 1 && c <= 3 ? 'wasd' : 'alphas',
      ledIndices: [52 + c], // A=53 .. '=63
    });
  }
  if (options.enterStyle === 'iso') {
    push({ row: 3, col: 12, x: 12.75, y: 3.25, w: 1, h: 1, zone: 'alphas', ledIndices: [64] }); // ISO #
    // L-shaped ISO Enter spanning Row 2 (1.5u from x=13.5) and Row 3 (1.25u from x=13.75)
    push({
      row: 3,
      col: 13,
      x: 13.75,
      y: 3.25,
      w: 1.25,
      h: 1,
      x2: 13.5,
      y2: 2.25,
      w2: 1.5,
      h2: 1,
      zone: 'modifiers',
      ledIndices: [47, 65],
    });
  } else {
    push({ row: 3, col: 13, x: 12.75, y: 3.25, w: 2.25, h: 1, zone: 'modifiers', ledIndices: [64, 65] }); // ANSI Enter
  }

  // Row 4: Shift row (y = 4.25)
  if (options.enterStyle === 'iso') {
    push({ row: 4, col: 0, x: 0, y: 4.25, w: 1.25, h: 1, zone: 'modifiers', ledIndices: [66] }); // ISO LShift
    push({ row: 4, col: 1, x: 1.25, y: 4.25, w: 1, h: 1, zone: 'alphas', ledIndices: [66] }); // ISO Backslash
  } else {
    push({ row: 4, col: 0, x: 0, y: 4.25, w: 2.25, h: 1, zone: 'modifiers', ledIndices: [66] }); // ANSI LShift
  }
  for (let c = 2; c <= 11; c++) {
    push({
      row: 4,
      col: c,
      x: 0.25 + c,
      y: 4.25,
      w: 1,
      h: 1,
      zone: 'alphas',
      ledIndices: [65 + c], // Z=67 .. /=76
    });
  }
  push({ row: 4, col: 13, x: 12.25, y: 4.25, w: 2.75, h: 1, zone: 'modifiers', ledIndices: [77] }); // RShift
  push({ row: 4, col: 14, x: 16.25, y: 4.25, w: 1, h: 1, zone: 'arrows', ledIndices: [78] }); // Up Arrow

  // Row 5: Bottom row (y = 5.25)
  push({ row: 5, col: 0, x: 0, y: 5.25, w: 1.25, h: 1, zone: 'modifiers', ledIndices: [79] }); // LCtrl
  push({ row: 5, col: 1, x: 1.25, y: 5.25, w: 1.25, h: 1, zone: 'modifiers', ledIndices: [80] }); // LWin
  push({ row: 5, col: 2, x: 2.5, y: 5.25, w: 1.25, h: 1, zone: 'modifiers', ledIndices: [81] }); // LAlt

  if (options.spacebarStyle === 'split') {
    push({ row: 5, col: 4, x: 3.75, y: 5.25, w: 2.75, h: 1, zone: 'space', ledIndices: [82] });
    push({ row: 5, col: 5, x: 6.5, y: 5.25, w: 1.25, h: 1, zone: 'space', ledIndices: [83] });
    push({ row: 5, col: 8, x: 7.75, y: 5.25, w: 2.25, h: 1, zone: 'space', ledIndices: [84] });
  } else {
    push({ row: 5, col: 5, x: 3.75, y: 5.25, w: 6.25, h: 1, zone: 'space', ledIndices: [82, 83, 84] });
  }

  push({ row: 5, col: 9, x: 10.0, y: 5.25, w: 1.25, h: 1, zone: 'modifiers', ledIndices: [85] }); // RAlt
  push({ row: 5, col: 10, x: 11.25, y: 5.25, w: 1.25, h: 1, zone: 'modifiers', ledIndices: [86] }); // Fn
  push({ row: 5, col: 11, x: 12.5, y: 5.25, w: 1.25, h: 1, zone: 'modifiers', ledIndices: [87] }); // RWin
  push({ row: 5, col: 12, x: 13.75, y: 5.25, w: 1.25, h: 1, zone: 'modifiers', ledIndices: [88] }); // RCtrl

  push({ row: 5, col: 13, x: 15.25, y: 5.25, w: 1, h: 1, zone: 'arrows', ledIndices: [89] }); // Left
  push({ row: 5, col: 14, x: 16.25, y: 5.25, w: 1, h: 1, zone: 'arrows', ledIndices: [90] }); // Down
  push({ row: 5, col: 15, x: 17.25, y: 5.25, w: 1, h: 1, zone: 'arrows', ledIndices: [91] }); // Right

  return keys;
}

export function createCrush80DeviceDefinition(
  options: Crush80LayoutOptions = DEFAULT_CRUSH80_LAYOUT_OPTIONS,
  productId = 0x5055
): ViaDeviceDefinition {
  return {
    id: `320f:${productId.toString(16).padStart(4, '0')}`,
    name: productId === 0x5088 ? 'Wobkey Crush 80 (2.4 GHz Dongle)' : 'Wobkey Crush 80',
    vendorId: 0x320f,
    productId,
    matrix: { rows: CRUSH80_MATRIX_ROWS, cols: CRUSH80_MATRIX_COLS },
    isCrush80: true,
    customKeycodeBase: 0x7f00,
    customKeycodes: CRUSH80_CUSTOM_KEYCODES,
    layerNames: CRUSH80_LAYER_NAMES,
    keys: buildCrush80Keys(options),
    menus: CRUSH80_MENUS,
    layoutLabels: [],
  };
}

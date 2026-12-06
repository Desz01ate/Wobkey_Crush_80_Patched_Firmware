import { ViaDeviceDefinition } from './types';

export type KeycodeCategory =
  | 'basic'
  | 'modifiers'
  | 'navigation'
  | 'media'
  | 'layers'
  | 'lighting'
  | 'macros'
  | 'numpad'
  | 'custom'
  | 'special';

export interface KeycodeDescriptor {
  code: number;
  qmkName: string;
  shortLabel: string;
  friendlyName: string;
  category: KeycodeCategory;
  description: string;
  aliases?: string[];
  isCustom?: boolean;
}

interface RawBasicKey {
  code: number;
  qmkName: string;
  shortLabel: string;
  friendlyName: string;
  category: KeycodeCategory;
  description?: string;
  aliases?: string[];
}

const BASIC_KEYCODES: RawBasicKey[] = [
  { code: 0x0000, qmkName: 'KC_NO', shortLabel: '—', friendlyName: 'Disabled (None)', category: 'special', description: 'Key does nothing when pressed', aliases: ['none', 'disable', 'empty'] },
  { code: 0x0001, qmkName: 'KC_TRNS', shortLabel: '▽', friendlyName: 'Transparent', category: 'special', description: 'Falls through to the lower active layer', aliases: ['transparent', 'pass', 'trns'] },

  // Letters A-Z (0x04..0x1D)
  ...Array.from({ length: 26 }, (_, i) => {
    const ch = String.fromCharCode(65 + i);
    return {
      code: 0x04 + i,
      qmkName: `KC_${ch}`,
      shortLabel: ch,
      friendlyName: ch,
      category: 'basic' as const,
      description: `Letter ${ch}`,
    };
  }),

  // Numbers 1-9, 0 (0x1E..0x27)
  { code: 0x1e, qmkName: 'KC_1', shortLabel: '1', friendlyName: '1 / !', category: 'basic', aliases: ['one', '!'] },
  { code: 0x1f, qmkName: 'KC_2', shortLabel: '2', friendlyName: '2 / @', category: 'basic', aliases: ['two', '@'] },
  { code: 0x20, qmkName: 'KC_3', shortLabel: '3', friendlyName: '3 / #', category: 'basic', aliases: ['three', '#'] },
  { code: 0x21, qmkName: 'KC_4', shortLabel: '4', friendlyName: '4 / $', category: 'basic', aliases: ['four', '$'] },
  { code: 0x22, qmkName: 'KC_5', shortLabel: '5', friendlyName: '5 / %', category: 'basic', aliases: ['five', '%'] },
  { code: 0x23, qmkName: 'KC_6', shortLabel: '6', friendlyName: '6 / ^', category: 'basic', aliases: ['six', '^'] },
  { code: 0x24, qmkName: 'KC_7', shortLabel: '7', friendlyName: '7 / &', category: 'basic', aliases: ['seven', '&'] },
  { code: 0x25, qmkName: 'KC_8', shortLabel: '8', friendlyName: '8 / *', category: 'basic', aliases: ['eight', '*'] },
  { code: 0x26, qmkName: 'KC_9', shortLabel: '9', friendlyName: '9 / (', category: 'basic', aliases: ['nine', '('] },
  { code: 0x27, qmkName: 'KC_0', shortLabel: '0', friendlyName: '0 / )', category: 'basic', aliases: ['zero', ')'] },

  // Core control & punctuation (0x28..0x38)
  { code: 0x28, qmkName: 'KC_ENT', shortLabel: 'Enter', friendlyName: 'Enter / Return', category: 'basic', aliases: ['return', 'cr'] },
  { code: 0x29, qmkName: 'KC_ESC', shortLabel: 'Esc', friendlyName: 'Escape', category: 'basic', aliases: ['escape'] },
  { code: 0x2a, qmkName: 'KC_BSPC', shortLabel: 'Bksp', friendlyName: 'Backspace', category: 'basic', aliases: ['backspace', 'del'] },
  { code: 0x2b, qmkName: 'KC_TAB', shortLabel: 'Tab', friendlyName: 'Tab', category: 'basic' },
  { code: 0x2c, qmkName: 'KC_SPC', shortLabel: 'Space', friendlyName: 'Spacebar', category: 'basic', aliases: ['spacebar'] },
  { code: 0x2d, qmkName: 'KC_MINS', shortLabel: '-', friendlyName: 'Minus / Underscore (- _)', category: 'basic', aliases: ['minus', 'dash', 'underscore'] },
  { code: 0x2e, qmkName: 'KC_EQL', shortLabel: '=', friendlyName: 'Equals / Plus (= +)', category: 'basic', aliases: ['equals', 'plus'] },
  { code: 0x2f, qmkName: 'KC_LBRC', shortLabel: '[', friendlyName: 'Left Bracket ([ {)', category: 'basic', aliases: ['bracket', 'brace'] },
  { code: 0x30, qmkName: 'KC_RBRC', shortLabel: ']', friendlyName: 'Right Bracket (] })', category: 'basic', aliases: ['bracket', 'brace'] },
  { code: 0x31, qmkName: 'KC_BSLS', shortLabel: '\\', friendlyName: 'Backslash (\\ |)', category: 'basic', aliases: ['backslash', 'pipe'] },
  { code: 0x32, qmkName: 'KC_NUHS', shortLabel: 'ISO #', friendlyName: 'ISO Hash (# ~)', category: 'basic', aliases: ['iso', 'hash', 'nonus'] },
  { code: 0x33, qmkName: 'KC_SCLN', shortLabel: ';', friendlyName: 'Semicolon (; :)', category: 'basic', aliases: ['semicolon', 'colon'] },
  { code: 0x34, qmkName: 'KC_QUOT', shortLabel: "'", friendlyName: "Quote (' \")", category: 'basic', aliases: ['quote', 'apostrophe'] },
  { code: 0x35, qmkName: 'KC_GRV', shortLabel: '`', friendlyName: 'Grave / Tilde (` ~)', category: 'basic', aliases: ['grave', 'tilde', 'backtick'] },
  { code: 0x36, qmkName: 'KC_COMM', shortLabel: ',', friendlyName: 'Comma (, <)', category: 'basic', aliases: ['comma'] },
  { code: 0x37, qmkName: 'KC_DOT', shortLabel: '.', friendlyName: 'Period (. >)', category: 'basic', aliases: ['period', 'dot'] },
  { code: 0x38, qmkName: 'KC_SLSH', shortLabel: '/', friendlyName: 'Slash (/ ?)', category: 'basic', aliases: ['slash', 'question'] },
  { code: 0x39, qmkName: 'KC_CAPS', shortLabel: 'Caps', friendlyName: 'Caps Lock', category: 'modifiers', aliases: ['capslock'] },

  // F1-F12 (0x3A..0x45)
  ...Array.from({ length: 12 }, (_, i) => ({
    code: 0x3a + i,
    qmkName: `KC_F${i + 1}`,
    shortLabel: `F${i + 1}`,
    friendlyName: `F${i + 1}`,
    category: 'basic' as const,
  })),

  // Navigation & System (0x46..0x52)
  { code: 0x46, qmkName: 'KC_PSCR', shortLabel: 'PrtSc', friendlyName: 'Print Screen', category: 'navigation', aliases: ['screenshot', 'printscreen'] },
  { code: 0x47, qmkName: 'KC_SCRL', shortLabel: 'ScrLk', friendlyName: 'Scroll Lock', category: 'navigation', aliases: ['scrolllock'] },
  { code: 0x48, qmkName: 'KC_PAUS', shortLabel: 'Pause', friendlyName: 'Pause / Break', category: 'navigation', aliases: ['break', 'pause'] },
  { code: 0x49, qmkName: 'KC_INS', shortLabel: 'Ins', friendlyName: 'Insert', category: 'navigation' },
  { code: 0x4a, qmkName: 'KC_HOME', shortLabel: 'Home', friendlyName: 'Home', category: 'navigation' },
  { code: 0x4b, qmkName: 'KC_PGUP', shortLabel: 'PgUp', friendlyName: 'Page Up', category: 'navigation' },
  { code: 0x4c, qmkName: 'KC_DEL', shortLabel: 'Del', friendlyName: 'Delete', category: 'navigation', aliases: ['forward delete'] },
  { code: 0x4d, qmkName: 'KC_END', shortLabel: 'End', friendlyName: 'End', category: 'navigation' },
  { code: 0x4e, qmkName: 'KC_PGDN', shortLabel: 'PgDn', friendlyName: 'Page Down', category: 'navigation' },
  { code: 0x4f, qmkName: 'KC_RGHT', shortLabel: '→', friendlyName: 'Right Arrow', category: 'navigation', aliases: ['arrow right'] },
  { code: 0x50, qmkName: 'KC_LEFT', shortLabel: '←', friendlyName: 'Left Arrow', category: 'navigation', aliases: ['arrow left'] },
  { code: 0x51, qmkName: 'KC_DOWN', shortLabel: '↓', friendlyName: 'Down Arrow', category: 'navigation', aliases: ['arrow down'] },
  { code: 0x52, qmkName: 'KC_UP', shortLabel: '↑', friendlyName: 'Up Arrow', category: 'navigation', aliases: ['arrow up'] },

  // Numpad (0x53..0x63)
  { code: 0x53, qmkName: 'KC_NUM', shortLabel: 'Num', friendlyName: 'Num Lock', category: 'numpad' },
  { code: 0x54, qmkName: 'KC_PSLS', shortLabel: 'Num /', friendlyName: 'Numpad /', category: 'numpad' },
  { code: 0x55, qmkName: 'KC_PAST', shortLabel: 'Num *', friendlyName: 'Numpad *', category: 'numpad' },
  { code: 0x56, qmkName: 'KC_PMNS', shortLabel: 'Num -', friendlyName: 'Numpad -', category: 'numpad' },
  { code: 0x57, qmkName: 'KC_PPLS', shortLabel: 'Num +', friendlyName: 'Numpad +', category: 'numpad' },
  { code: 0x58, qmkName: 'KC_PENT', shortLabel: 'Num Ent', friendlyName: 'Numpad Enter', category: 'numpad' },
  ...Array.from({ length: 9 }, (_, i) => ({
    code: 0x59 + i,
    qmkName: `KC_P${i + 1}`,
    shortLabel: `Num ${i + 1}`,
    friendlyName: `Numpad ${i + 1}`,
    category: 'numpad' as const,
  })),
  { code: 0x62, qmkName: 'KC_P0', shortLabel: 'Num 0', friendlyName: 'Numpad 0', category: 'numpad' },
  { code: 0x63, qmkName: 'KC_PDOT', shortLabel: 'Num .', friendlyName: 'Numpad .', category: 'numpad' },

  { code: 0x64, qmkName: 'KC_NUBS', shortLabel: 'ISO \\', friendlyName: 'ISO Backslash (\\ |)', category: 'basic', aliases: ['iso', 'nonus'] },
  { code: 0x65, qmkName: 'KC_APP', shortLabel: 'Menu', friendlyName: 'Application / Context Menu', category: 'navigation', aliases: ['context', 'menu'] },

  // F13-F24 (0x68..0x73)
  ...Array.from({ length: 12 }, (_, i) => ({
    code: 0x68 + i,
    qmkName: `KC_F${i + 13}`,
    shortLabel: `F${i + 13}`,
    friendlyName: `F${i + 13}`,
    category: 'basic' as const,
  })),

  // Media / Consumer (0xA5..0xBD)
  { code: 0x00a5, qmkName: 'KC_PWR', shortLabel: 'Power', friendlyName: 'System Power', category: 'media' },
  { code: 0x00a6, qmkName: 'KC_SLEP', shortLabel: 'Sleep', friendlyName: 'System Sleep', category: 'media' },
  { code: 0x00a7, qmkName: 'KC_WAKE', shortLabel: 'Wake', friendlyName: 'System Wake', category: 'media' },
  { code: 0x00a8, qmkName: 'KC_MUTE', shortLabel: 'Mute', friendlyName: 'Volume Mute', category: 'media', aliases: ['audio', 'sound'] },
  { code: 0x00a9, qmkName: 'KC_VOLU', shortLabel: 'Vol+', friendlyName: 'Volume Up', category: 'media', aliases: ['audio', 'sound'] },
  { code: 0x00aa, qmkName: 'KC_VOLD', shortLabel: 'Vol-', friendlyName: 'Volume Down', category: 'media', aliases: ['audio', 'sound'] },
  { code: 0x00ab, qmkName: 'KC_MNXT', shortLabel: 'Next', friendlyName: 'Next Track', category: 'media', aliases: ['music', 'skip'] },
  { code: 0x00ac, qmkName: 'KC_MPRV', shortLabel: 'Prev', friendlyName: 'Previous Track', category: 'media', aliases: ['music', 'back'] },
  { code: 0x00ad, qmkName: 'KC_MSTP', shortLabel: 'Stop', friendlyName: 'Media Stop', category: 'media' },
  { code: 0x00ae, qmkName: 'KC_MPLY', shortLabel: 'Play', friendlyName: 'Play / Pause', category: 'media', aliases: ['music', 'pause'] },
  { code: 0x00af, qmkName: 'KC_MSEL', shortLabel: 'Player', friendlyName: 'Media Player', category: 'media' },
  { code: 0x00b1, qmkName: 'KC_MAIL', shortLabel: 'Mail', friendlyName: 'Launch Mail', category: 'media' },
  { code: 0x00b2, qmkName: 'KC_CALC', shortLabel: 'Calc', friendlyName: 'Launch Calculator', category: 'media' },
  { code: 0x00b3, qmkName: 'KC_MYCM', shortLabel: 'Files', friendlyName: 'My Computer / Files', category: 'media' },
  { code: 0x00b4, qmkName: 'KC_WSCH', shortLabel: 'Search', friendlyName: 'Browser Search', category: 'media' },
  { code: 0x00b5, qmkName: 'KC_WHOM', shortLabel: 'WebHome', friendlyName: 'Browser Home', category: 'media' },
  { code: 0x00b6, qmkName: 'KC_WBAK', shortLabel: 'Back', friendlyName: 'Browser Back', category: 'media' },
  { code: 0x00b7, qmkName: 'KC_WFWD', shortLabel: 'Fwd', friendlyName: 'Browser Forward', category: 'media' },
  { code: 0x00bb, qmkName: 'KC_WFAV', shortLabel: 'Fav', friendlyName: 'Browser Favorites', category: 'media' },
  { code: 0x00bc, qmkName: 'KC_BRIU', shortLabel: 'Bri+', friendlyName: 'Screen Brightness Up', category: 'media' },
  { code: 0x00bd, qmkName: 'KC_BRID', shortLabel: 'Bri-', friendlyName: 'Screen Brightness Down', category: 'media' },

  // Modifiers (0xE0..0xE7)
  { code: 0x00e0, qmkName: 'KC_LCTL', shortLabel: 'LCtrl', friendlyName: 'Left Control', category: 'modifiers', aliases: ['ctrl', 'control'] },
  { code: 0x00e1, qmkName: 'KC_LSFT', shortLabel: 'LShift', friendlyName: 'Left Shift', category: 'modifiers', aliases: ['shift'] },
  { code: 0x00e2, qmkName: 'KC_LALT', shortLabel: 'LAlt', friendlyName: 'Left Alt / Option', category: 'modifiers', aliases: ['alt', 'option'] },
  { code: 0x00e3, qmkName: 'KC_LGUI', shortLabel: 'LWin', friendlyName: 'Left Win / Cmd', category: 'modifiers', aliases: ['win', 'cmd', 'command', 'super', 'meta'] },
  { code: 0x00e4, qmkName: 'KC_RCTL', shortLabel: 'RCtrl', friendlyName: 'Right Control', category: 'modifiers', aliases: ['ctrl', 'control'] },
  { code: 0x00e5, qmkName: 'KC_RSFT', shortLabel: 'RShift', friendlyName: 'Right Shift', category: 'modifiers', aliases: ['shift'] },
  { code: 0x00e6, qmkName: 'KC_RALT', shortLabel: 'RAlt', friendlyName: 'Right Alt / AltGr', category: 'modifiers', aliases: ['alt', 'option', 'altgr'] },
  { code: 0x00e7, qmkName: 'KC_RGUI', shortLabel: 'RWin', friendlyName: 'Right Win / Cmd', category: 'modifiers', aliases: ['win', 'cmd', 'command', 'super', 'meta'] },

  // RGB Matrix Hardware Controls (0x7820..0x782A)
  { code: 0x7820, qmkName: 'RGB_TOG', shortLabel: 'RGB Tog', friendlyName: 'RGB Power Toggle', category: 'lighting', description: 'Toggle keyboard lighting on or off' },
  { code: 0x7821, qmkName: 'RGB_MOD', shortLabel: 'Eff +', friendlyName: 'Next RGB Effect', category: 'lighting', description: 'Cycle forward through lighting effects' },
  { code: 0x7822, qmkName: 'RGB_RMOD', shortLabel: 'Eff -', friendlyName: 'Previous RGB Effect', category: 'lighting', description: 'Cycle backward through lighting effects' },
  { code: 0x7823, qmkName: 'RGB_HUI', shortLabel: 'Hue +', friendlyName: 'RGB Hue Increase', category: 'lighting' },
  { code: 0x7824, qmkName: 'RGB_HUD', shortLabel: 'Hue -', friendlyName: 'RGB Hue Decrease', category: 'lighting' },
  { code: 0x7825, qmkName: 'RGB_SAI', shortLabel: 'Sat +', friendlyName: 'RGB Saturation Increase', category: 'lighting' },
  { code: 0x7826, qmkName: 'RGB_SAD', shortLabel: 'Sat -', friendlyName: 'RGB Saturation Decrease', category: 'lighting' },
  { code: 0x7827, qmkName: 'RGB_VAI', shortLabel: 'Bri +', friendlyName: 'RGB Brightness Increase', category: 'lighting' },
  { code: 0x7828, qmkName: 'RGB_VAD', shortLabel: 'Bri -', friendlyName: 'RGB Brightness Decrease', category: 'lighting' },
  { code: 0x7829, qmkName: 'RGB_SPI', shortLabel: 'Spd +', friendlyName: 'RGB Speed Increase', category: 'lighting' },
  { code: 0x782a, qmkName: 'RGB_SPD', shortLabel: 'Spd -', friendlyName: 'RGB Speed Decrease', category: 'lighting' },
];

const BASIC_BY_CODE = new Map<number, KeycodeDescriptor>(
  BASIC_KEYCODES.map((k) => [
    k.code,
    {
      ...k,
      description: k.description ?? k.friendlyName,
    },
  ])
);

const MOD_FLAGS = [
  { bit: 0x0100, label: 'LCtrl', qmk: 'LCTL' },
  { bit: 0x0200, label: 'LShift', qmk: 'LSFT' },
  { bit: 0x0400, label: 'LAlt', qmk: 'LALT' },
  { bit: 0x0800, label: 'LWin', qmk: 'LGUI' },
] as const;

export function describeKeycode(code: number, deviceDef?: ViaDeviceDefinition): KeycodeDescriptor {
  const basic = BASIC_BY_CODE.get(code);
  if (basic) {
    return basic;
  }

  // Device-specific custom keycodes (e.g. 0x7F00..0x7F0F on Crush 80)
  if (deviceDef && deviceDef.customKeycodes.length > 0) {
    const base = deviceDef.customKeycodeBase;
    if (code >= base && code < base + deviceDef.customKeycodes.length) {
      const idx = code - base;
      const custom = deviceDef.customKeycodes[idx];
      return {
        code,
        qmkName: `CUSTOM(${idx})`,
        shortLabel: custom.shortName || custom.name,
        friendlyName: custom.name,
        category: 'custom',
        description: custom.title || custom.name,
        isCustom: true,
      };
    }
  }

  // Modifier + Basic Keycode combo (0x0100..0x1FFF)
  if (code >= 0x0100 && code <= 0x1fff) {
    const isRight = (code & 0x1000) !== 0;
    const modBits = code & 0x0f00;
    const baseCode = code & 0x00ff;
    const baseDesc = BASIC_BY_CODE.get(baseCode);
    const modLabels: string[] = [];
    const qmkMods: string[] = [];

    for (const flag of MOD_FLAGS) {
      if ((modBits & flag.bit) !== 0) {
        modLabels.push(isRight ? flag.label.replace(/^L/, 'R') : flag.label);
        qmkMods.push(isRight ? flag.qmk.replace(/^L/, 'R') : flag.qmk);
      }
    }

    const keyLabel = baseDesc ? baseDesc.shortLabel : `0x${baseCode.toString(16).toUpperCase()}`;
    const qmkKey = baseDesc ? baseDesc.qmkName : `0x${baseCode.toString(16)}`;
    const prefix = qmkMods.join('+');

    return {
      code,
      qmkName: `${prefix}(${qmkKey})`,
      shortLabel: `${modLabels.map((m) => m.replace(/^[LR]/, '')).join('+')}+${keyLabel}`,
      friendlyName: `${modLabels.join(' + ')} + ${baseDesc?.friendlyName ?? keyLabel}`,
      category: 'modifiers',
      description: `Shortcut combo: ${modLabels.join(' + ')} + ${keyLabel}`,
    };
  }

  // Layer switching keycodes (0x5200..0x52FF)
  const layerRanges: Array<{ base: number; prefix: string; verb: string }> = [
    { base: 0x5200, prefix: 'TO', verb: 'Switch directly to' },
    { base: 0x5220, prefix: 'MO', verb: 'Hold momentarily for' },
    { base: 0x5240, prefix: 'DF', verb: 'Set default layer to' },
    { base: 0x5260, prefix: 'TG', verb: 'Toggle' },
    { base: 0x5280, prefix: 'OSL', verb: 'One-shot' },
    { base: 0x52c0, prefix: 'TT', verb: 'Tap-toggle' },
  ];

  for (const range of layerRanges) {
    if (code >= range.base && code < range.base + 32) {
      const layer = code - range.base;
      return {
        code,
        qmkName: `${range.prefix}(${layer})`,
        shortLabel: `${range.prefix}(${layer})`,
        friendlyName: `${range.prefix}(Layer ${layer})`,
        category: 'layers',
        description: `${range.verb} Layer ${layer}`,
      };
    }
  }

  // Macros (0x7700..0x770F)
  if (code >= 0x7700 && code <= 0x771f) {
    const idx = code - 0x7700;
    return {
      code,
      qmkName: `M${idx}`,
      shortLabel: `M${idx}`,
      friendlyName: `Macro ${idx}`,
      category: 'macros',
      description: `Execute stored Macro #${idx}`,
    };
  }

  const hex = `0x${code.toString(16).toUpperCase().padStart(4, '0')}`;
  return {
    code,
    qmkName: hex,
    shortLabel: hex,
    friendlyName: `Keycode ${hex}`,
    category: 'special',
    description: `Raw 16-bit QMK keycode (${code})`,
  };
}

export function buildPickerCatalog(
  deviceDef?: ViaDeviceDefinition,
  layerCount = 4,
  macroCount = 16
): KeycodeDescriptor[] {
  const items: KeycodeDescriptor[] = [];

  for (const k of BASIC_KEYCODES) {
    items.push({ ...k, description: k.description ?? k.friendlyName });
  }

  // Layer keys
  for (let l = 0; l < Math.max(1, layerCount); l++) {
    for (const base of [0x5220, 0x5200, 0x5260, 0x5280, 0x52c0, 0x5240]) {
      items.push(describeKeycode(base + l, deviceDef));
    }
  }

  // Macros
  for (let m = 0; m < Math.max(0, macroCount); m++) {
    items.push(describeKeycode(0x7700 + m, deviceDef));
  }

  // Device custom keycodes
  if (deviceDef && deviceDef.customKeycodes.length > 0) {
    for (let i = 0; i < deviceDef.customKeycodes.length; i++) {
      items.push(describeKeycode(deviceDef.customKeycodeBase + i, deviceDef));
    }
  }

  return items;
}

export function searchKeycodes(catalog: KeycodeDescriptor[], query: string): KeycodeDescriptor[] {
  const q = query.trim().toLowerCase();
  if (!q) return catalog;
  return catalog.filter((item) => {
    if (item.friendlyName.toLowerCase().includes(q)) return true;
    if (item.shortLabel.toLowerCase().includes(q)) return true;
    if (item.qmkName.toLowerCase().includes(q)) return true;
    if (item.description.toLowerCase().includes(q)) return true;
    if (`0x${item.code.toString(16).toLowerCase()}`.includes(q)) return true;
    if (item.aliases?.some((a) => a.toLowerCase().includes(q))) return true;
    return false;
  });
}

const CODE_TO_QMK_BASIC: Record<string, number> = {
  Escape: 0x29,
  F1: 0x3a, F2: 0x3b, F3: 0x3c, F4: 0x3d, F5: 0x3e, F6: 0x3f,
  F7: 0x40, F8: 0x41, F9: 0x42, F10: 0x43, F11: 0x44, F12: 0x45,
  PrintScreen: 0x46, ScrollLock: 0x47, Pause: 0x48,
  Backquote: 0x35,
  Digit1: 0x1e, Digit2: 0x1f, Digit3: 0x20, Digit4: 0x21, Digit5: 0x22,
  Digit6: 0x23, Digit7: 0x24, Digit8: 0x25, Digit9: 0x26, Digit0: 0x27,
  Minus: 0x2d, Equal: 0x2e, Backspace: 0x2a,
  Insert: 0x49, Home: 0x4a, PageUp: 0x4b,
  Tab: 0x2b,
  KeyQ: 0x14, KeyW: 0x1a, KeyE: 0x08, KeyR: 0x15, KeyT: 0x17, KeyY: 0x1c,
  KeyU: 0x18, KeyI: 0x0c, KeyO: 0x12, KeyP: 0x13,
  BracketLeft: 0x2f, BracketRight: 0x30, Backslash: 0x31,
  Delete: 0x4c, End: 0x4d, PageDown: 0x4e,
  CapsLock: 0x39,
  KeyA: 0x04, KeyS: 0x16, KeyD: 0x07, KeyF: 0x09, KeyG: 0x0a, KeyH: 0x0b,
  KeyJ: 0x0d, KeyK: 0x0e, KeyL: 0x0f,
  Semicolon: 0x33, Quote: 0x34, Enter: 0x28,
  ShiftLeft: 0xe1, IntlBackslash: 0x64,
  KeyZ: 0x1d, KeyX: 0x1b, KeyC: 0x06, KeyV: 0x19, KeyB: 0x05,
  KeyN: 0x11, KeyM: 0x10,
  Comma: 0x36, Period: 0x37, Slash: 0x38, ShiftRight: 0xe5,
  ArrowUp: 0x52,
  ControlLeft: 0xe0, MetaLeft: 0xe3, AltLeft: 0xe2, Space: 0x2c,
  AltRight: 0xe6, MetaRight: 0xe7, ContextMenu: 0x65, ControlRight: 0xe4,
  ArrowLeft: 0x50, ArrowDown: 0x51, ArrowRight: 0x4f,
  NumLock: 0x53, NumpadDivide: 0x54, NumpadMultiply: 0x55, NumpadSubtract: 0x56,
  NumpadAdd: 0x57, NumpadEnter: 0x58,
  Numpad1: 0x59, Numpad2: 0x5a, Numpad3: 0x5b, Numpad4: 0x5c, Numpad5: 0x5d,
  Numpad6: 0x5e, Numpad7: 0x5f, Numpad8: 0x60, Numpad9: 0x61, Numpad0: 0x62,
  NumpadDecimal: 0x63,
  AudioVolumeMute: 0xa8, AudioVolumeUp: 0xa9, AudioVolumeDown: 0xaa,
  MediaTrackNext: 0xab, MediaTrackPrevious: 0xac, MediaStop: 0xad, MediaPlayPause: 0xae,
};

export function eventCodeToBasicKeycode(code: string): number | null {
  return CODE_TO_QMK_BASIC[code] ?? null;
}

const MODIFIER_CODES = new Set([
  'ControlLeft', 'ControlRight',
  'ShiftLeft', 'ShiftRight',
  'AltLeft', 'AltRight',
  'MetaLeft', 'MetaRight',
]);

/**
 * Converts a browser KeyboardEvent into a 16-bit QMK keycode (supporting combos like Ctrl+Shift+Esc).
 */
export function keyboardEventToKeycode(e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>): number | null {
  const basic = eventCodeToBasicKeycode(e.code);
  if (basic === null) {
    return null;
  }

  if (MODIFIER_CODES.has(e.code)) {
    return basic;
  }

  let modMask = 0;
  if (e.ctrlKey) modMask |= 0x0100;
  if (e.shiftKey) modMask |= 0x0200;
  if (e.altKey) modMask |= 0x0400;
  if (e.metaKey) modMask |= 0x0800;

  return modMask | basic;
}

export function encodeComboKeycode(baseCode: number, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; gui?: boolean; right?: boolean }): number {
  let mask = mods.right ? 0x1000 : 0;
  if (mods.ctrl) mask |= 0x0100;
  if (mods.shift) mask |= 0x0200;
  if (mods.alt) mask |= 0x0400;
  if (mods.gui) mask |= 0x0800;
  return mask | (baseCode & 0xff);
}

const QMK_MOD_WRAPPERS: Record<string, { bit: number; right: boolean }> = {
  LCTL: { bit: 0x0100, right: false },
  C: { bit: 0x0100, right: false },
  CTRL: { bit: 0x0100, right: false },
  LCTRL: { bit: 0x0100, right: false },
  CONTROL: { bit: 0x0100, right: false },
  LSFT: { bit: 0x0200, right: false },
  S: { bit: 0x0200, right: false },
  SHIFT: { bit: 0x0200, right: false },
  LSHIFT: { bit: 0x0200, right: false },
  LALT: { bit: 0x0400, right: false },
  A: { bit: 0x0400, right: false },
  ALT: { bit: 0x0400, right: false },
  OPT: { bit: 0x0400, right: false },
  OPTION: { bit: 0x0400, right: false },
  LGUI: { bit: 0x0800, right: false },
  G: { bit: 0x0800, right: false },
  GUI: { bit: 0x0800, right: false },
  WIN: { bit: 0x0800, right: false },
  LWIN: { bit: 0x0800, right: false },
  CMD: { bit: 0x0800, right: false },
  LCMD: { bit: 0x0800, right: false },
  META: { bit: 0x0800, right: false },
  SUPER: { bit: 0x0800, right: false },
  RCTL: { bit: 0x0100, right: true },
  RCTRL: { bit: 0x0100, right: true },
  RSFT: { bit: 0x0200, right: true },
  RSHIFT: { bit: 0x0200, right: true },
  RALT: { bit: 0x0400, right: true },
  ALTGR: { bit: 0x0400, right: true },
  RGUI: { bit: 0x0800, right: true },
  RWIN: { bit: 0x0800, right: true },
  RCMD: { bit: 0x0800, right: true },
};

const LAYER_BASES: Record<string, number> = {
  TO: 0x5200,
  MO: 0x5220,
  DF: 0x5240,
  TG: 0x5260,
  OSL: 0x5280,
  TT: 0x52c0,
};

/**
 * Resolves a human-readable keycode name, QMK identifier, combo, layer/macro tag,
 * custom Crush 80 label, hex string, or numeric keycode into a 16-bit QMK keycode.
 */
export function resolveKeycodeInput(
  input: number | string,
  deviceDef?: ViaDeviceDefinition
): number | null {
  if (typeof input === 'number') {
    return Number.isInteger(input) && input >= 0 && input <= 0xffff ? input : null;
  }

  const raw = input.trim();
  if (!raw) return null;

  if (/^0x[0-9a-f]+$/i.test(raw)) {
    const val = Number.parseInt(raw.slice(2), 16);
    return val >= 0 && val <= 0xffff ? val : null;
  }

  if (/^\d+$/.test(raw)) {
    const val = Number.parseInt(raw, 10);
    return val >= 0 && val <= 0xffff ? val : null;
  }

  const upper = raw.toUpperCase();

  // Layer switchers: MO(1), TO(0), TG(2), etc.
  const layerMatch = /^(TO|MO|DF|TG|OSL|TT)\s*\(\s*(\d+)\s*\)$/i.exec(raw);
  if (layerMatch) {
    const base = LAYER_BASES[layerMatch[1].toUpperCase()];
    const layer = Number.parseInt(layerMatch[2], 10);
    if (base !== undefined && layer >= 0 && layer < 32) {
      return base + layer;
    }
  }

  // Macros: M0..M31, MACRO(0)
  const macroMatch = /^(?:M|MACRO)\s*\(?(\d+)\)?$/i.exec(raw);
  if (macroMatch) {
    const idx = Number.parseInt(macroMatch[1], 10);
    if (idx >= 0 && idx < 32) {
      return 0x7700 + idx;
    }
  }

  // CUSTOM(n)
  const customIdxMatch = /^CUSTOM\s*\(\s*(\d+)\s*\)$/i.exec(raw);
  if (customIdxMatch) {
    const idx = Number.parseInt(customIdxMatch[1], 10);
    const base = deviceDef?.customKeycodeBase ?? 0x7f00;
    if (idx >= 0 && idx < 64) {
      return base + idx;
    }
  }

  // Device custom keycodes by name / shortName / title
  if (deviceDef?.customKeycodes.length) {
    const lower = raw.toLowerCase();
    const customIdx = deviceDef.customKeycodes.findIndex(
      (c) =>
        c.name.toLowerCase() === lower ||
        c.shortName.toLowerCase() === lower ||
        c.title.toLowerCase() === lower
    );
    if (customIdx >= 0) {
      return deviceDef.customKeycodeBase + customIdx;
    }
  }

  // Nested QMK modifier wrappers: e.g. LCTL(LSFT(KC_ESC))
  const wrapMatch = /^([A-Z0-9_]+)\((.+)\)$/i.exec(raw);
  if (wrapMatch) {
    const modInfo = QMK_MOD_WRAPPERS[wrapMatch[1].toUpperCase()];
    if (modInfo) {
      const inner = resolveKeycodeInput(wrapMatch[2], deviceDef);
      if (inner !== null && (inner & 0xe000) === 0) {
        return (modInfo.right ? 0x1000 : 0) | modInfo.bit | inner;
      }
    }
  }

  // Human combo syntax: e.g. "Ctrl+Shift+Esc", "Win+L"
  if (raw.includes('+') && raw.length > 1) {
    const parts = raw.split('+').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      let modMask = 0;
      let isRight = false;
      let validMods = true;
      for (let i = 0; i < parts.length - 1; i++) {
        const modInfo = QMK_MOD_WRAPPERS[parts[i].toUpperCase()];
        if (!modInfo) {
          validMods = false;
          break;
        }
        modMask |= modInfo.bit;
        if (modInfo.right) isRight = true;
      }
      if (validMods) {
        const base = resolveKeycodeInput(parts[parts.length - 1], deviceDef);
        if (base !== null && base <= 0xff) {
          return (isRight ? 0x1000 : 0) | modMask | base;
        }
      }
    }
  }

  // Basic & RGB keycodes by QMK name, shortLabel, friendlyName, or alias
  const lower = raw.toLowerCase();
  for (const k of BASIC_KEYCODES) {
    if (
      k.qmkName.toUpperCase() === upper ||
      k.shortLabel.toLowerCase() === lower ||
      k.friendlyName.toLowerCase() === lower ||
      k.aliases?.some((a) => a.toLowerCase() === lower)
    ) {
      return k.code;
    }
  }

  // Allow common shorthand without KC_ prefix (e.g. "ESC", "CAPS", "MUTE", "SPC", "ENT")
  if (!upper.startsWith('KC_')) {
    const withKc = `KC_${upper}`;
    const found = BASIC_KEYCODES.find((k) => k.qmkName.toUpperCase() === withKc);
    if (found) return found.code;
  }

  return null;
}

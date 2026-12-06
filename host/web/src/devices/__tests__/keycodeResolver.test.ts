import { describe, expect, it } from 'vitest';
import { createCrush80DeviceDefinition } from '../crush80';
import { resolveKeycodeInput } from '../keycodes';

describe('resolveKeycodeInput', () => {
  const crush80 = createCrush80DeviceDefinition();

  it('resolves numeric, hex, QMK names, and shorthand names', () => {
    expect(resolveKeycodeInput(41, crush80)).toBe(0x0029);
    expect(resolveKeycodeInput('0x7F05', crush80)).toBe(0x7f05);
    expect(resolveKeycodeInput('KC_ESC', crush80)).toBe(0x0029);
    expect(resolveKeycodeInput('Escape', crush80)).toBe(0x0029);
    expect(resolveKeycodeInput('KC_MUTE', crush80)).toBe(0x00a8);
    expect(resolveKeycodeInput('RGB_MOD', crush80)).toBe(0x7821);
  });

  it('resolves layer switchers, macros, and Crush 80 custom keycodes', () => {
    expect(resolveKeycodeInput('MO(1)', crush80)).toBe(0x5221);
    expect(resolveKeycodeInput('TO(2)', crush80)).toBe(0x5202);
    expect(resolveKeycodeInput('M0', crush80)).toBe(0x7700);
    expect(resolveKeycodeInput('M15', crush80)).toBe(0x770f);
    expect(resolveKeycodeInput('LOCK WIN KEY', crush80)).toBe(0x7f05);
    expect(resolveKeycodeInput('WINLOCK', crush80)).toBe(0x7f05);
    expect(resolveKeycodeInput('BT 1', crush80)).toBe(0x7f01);
    expect(resolveKeycodeInput('2.4G MODE', crush80)).toBe(0x7f00);
  });

  it('resolves QMK modifier wrappers and human shortcut combos', () => {
    expect(resolveKeycodeInput('LCTL(KC_C)', crush80)).toBe(0x0106);
    expect(resolveKeycodeInput('LCTL(LSFT(KC_ESC))', crush80)).toBe(0x0329);
    expect(resolveKeycodeInput('Ctrl+Shift+Esc', crush80)).toBe(0x0329);
    expect(resolveKeycodeInput('Alt+F4', crush80)).toBe(0x043d);
    expect(resolveKeycodeInput('Win+L', crush80)).toBe(0x080f);
    expect(resolveKeycodeInput('not-a-real-keycode', crush80)).toBeNull();
  });
});

import {
  IViaTransport,
  MacroAction,
  OemRgbState,
  ViaOperationProgress,
  ViaRestoreResult,
} from './types';

export const VIA_CMD = {
  GET_PROTOCOL_VERSION: 0x01,
  GET_KEYBOARD_VALUE: 0x02,
  SET_KEYBOARD_VALUE: 0x03,
  GET_KEYCODE: 0x04,
  SET_KEYCODE: 0x05,
  CUSTOM_SET: 0x07,
  CUSTOM_GET: 0x08,
  SAVE_CONFIG: 0x09,
  MACRO_GET_COUNT: 0x0c,
  MACRO_GET_BUFFER_SIZE: 0x0d,
  MACRO_GET_BUFFER: 0x0e,
  MACRO_SET_BUFFER: 0x0f,
  MACRO_RESET: 0x10,
  GET_LAYER_COUNT: 0x11,
  GET_BUFFER: 0x12,
} as const;

export const VIA_KEYBOARD_VALUE = {
  UPTIME: 0x01,
  LAYOUT_OPTIONS: 0x02,
  SWITCH_MATRIX_STATE: 0x03,
} as const;

export const VIA_MAX_BUFFER_CHUNK_SIZE = 28;
export const VIA_FALLBACK_LAYER_COUNT = 4;

export const CRUSH80_RGB_CHANNEL = 3;
export const CRUSH80_RGB_VALUE_IDS = {
  brightness: 1,
  effect: 2,
  speed: 3,
  color: 4,
} as const;

export interface ViaClientOptions {
  commandTimeoutMs?: number;
  writeDelayMs?: number;
  saveDelayMs?: number;
  retryBaseDelayMs?: number;
}

export interface ApplyKeymapOptions {
  rgb?: Record<string, number[]>;
  onProgress?: (progress: ViaOperationProgress) => void;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ViaClient {
  private readonly transport: IViaTransport;
  private readonly commandTimeoutMs: number;
  private readonly writeDelayMs: number;
  private readonly saveDelayMs: number;
  private readonly retryBaseDelayMs: number;

  public constructor(transport: IViaTransport, options: ViaClientOptions = {}) {
    this.transport = transport;
    this.commandTimeoutMs = options.commandTimeoutMs ?? 2000;
    this.writeDelayMs = options.writeDelayMs ?? 50;
    this.saveDelayMs = options.saveDelayMs ?? 200;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 100;
  }

  public async getProtocolVersion(): Promise<number | null> {
    const resp = await this.transport.transact(
      new Uint8Array([VIA_CMD.GET_PROTOCOL_VERSION]),
      this.commandTimeoutMs
    );
    if (resp && resp.length >= 3 && resp[0] === VIA_CMD.GET_PROTOCOL_VERSION) {
      return (resp[1] << 8) | resp[2];
    }
    return null;
  }

  public async getLayerCount(): Promise<number | null> {
    const resp = await this.transport.transact(
      new Uint8Array([VIA_CMD.GET_LAYER_COUNT]),
      this.commandTimeoutMs
    );
    if (resp && resp.length >= 2 && resp[0] === VIA_CMD.GET_LAYER_COUNT) {
      return resp[1];
    }
    return null;
  }

  public async getBuffer(offset: number, size: number): Promise<Uint8Array | null> {
    if (size <= 0 || size > VIA_MAX_BUFFER_CHUNK_SIZE) {
      throw new RangeError(`VIA getBuffer size must be 1..${VIA_MAX_BUFFER_CHUNK_SIZE}, got ${size}.`);
    }
    const cmd = new Uint8Array([
      VIA_CMD.GET_BUFFER,
      (offset >> 8) & 0xff,
      offset & 0xff,
      size & 0xff,
    ]);
    const resp = await this.transport.transact(cmd, this.commandTimeoutMs);
    if (resp && resp.length >= 4 + size && resp[0] === VIA_CMD.GET_BUFFER) {
      return resp.slice(4, 4 + size);
    }
    return null;
  }

  /**
   * Reads all keymap layers via 0x12 GET_BUFFER.
   * Never crosses a layer boundary because Crush 80 firmware returns 0xFFFF on cross-boundary reads.
   */
  public async readKeymap(
    layers: number,
    rows: number,
    cols: number,
    onProgress?: (progress: ViaOperationProgress) => void
  ): Promise<number[][]> {
    const keysPerLayer = rows * cols;
    const layerBytes = keysPerLayer * 2;
    const result: number[][] = [];

    for (let layer = 0; layer < layers; layer++) {
      const layerOffset = layer * layerBytes;
      const buf = new Uint8Array(layerBytes);
      let offset = 0;

      while (offset < layerBytes) {
        const size = Math.min(VIA_MAX_BUFFER_CHUNK_SIZE, layerBytes - offset);
        const chunk = await this.getBuffer(layerOffset + offset, size);
        if (!chunk) {
          throw new Error(`Failed to read keymap buffer at layer ${layer}, offset ${offset}.`);
        }
        buf.set(chunk, offset);
        offset += size;
      }

      const keys: number[] = [];
      for (let i = 0; i < layerBytes; i += 2) {
        keys.push((buf[i] << 8) | buf[i + 1]);
      }
      result.push(keys);

      onProgress?.({
        percent: Math.round(((layer + 1) / layers) * 100),
        status: `Reading keymap layer ${layer + 1}/${layers}…`,
      });
    }

    return result;
  }

  public async setKeycode(
    layer: number,
    row: number,
    col: number,
    keycode: number,
    retries = 3
  ): Promise<boolean> {
    const cmd = new Uint8Array([
      VIA_CMD.SET_KEYCODE,
      layer & 0xff,
      row & 0xff,
      col & 0xff,
      (keycode >> 8) & 0xff,
      keycode & 0xff,
    ]);

    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        const resp = await this.transport.transact(cmd, this.commandTimeoutMs);
        if (resp && resp.length > 0 && resp[0] === VIA_CMD.SET_KEYCODE) {
          return true;
        }
      } catch {
        // Retry on transient HID errors while MCU writes flash
      }

      await sleep(this.retryBaseDelayMs * (attempt + 1));
      await this.transport.drain(20);
    }

    return false;
  }

  public async getCustomValue(channel: number, valueId: number): Promise<number[] | null> {
    const resp = await this.transport.transact(
      new Uint8Array([VIA_CMD.CUSTOM_GET, channel & 0xff, valueId & 0xff]),
      this.commandTimeoutMs
    );
    if (resp && resp.length >= 4 && resp[0] === VIA_CMD.CUSTOM_GET) {
      const count = Math.min(5, resp.length - 3);
      return Array.from(resp.subarray(3, 3 + count));
    }
    return null;
  }

  public async setCustomValue(channel: number, valueId: number, values: number[]): Promise<boolean> {
    const cmd = new Uint8Array(3 + values.length);
    cmd[0] = VIA_CMD.CUSTOM_SET;
    cmd[1] = channel & 0xff;
    cmd[2] = valueId & 0xff;
    for (let i = 0; i < values.length; i++) {
      cmd[3 + i] = values[i] & 0xff;
    }
    const resp = await this.transport.transact(cmd, this.commandTimeoutMs);
    return resp !== null && resp.length > 0 && resp[0] === VIA_CMD.CUSTOM_SET;
  }

  public async saveConfig(): Promise<boolean> {
    const resp = await this.transport.transact(
      new Uint8Array([VIA_CMD.SAVE_CONFIG]),
      this.commandTimeoutMs
    );
    if (!resp || resp.length === 0 || resp[0] !== VIA_CMD.SAVE_CONFIG) {
      return false;
    }
    await sleep(this.saveDelayMs);
    return true;
  }

  public async readCrush80OemRgb(): Promise<{
    state: OemRgbState;
    rawMap: Record<string, number[]>;
  }> {
    const rawMap: Record<string, number[]> = {};
    for (const [name, valueId] of Object.entries(CRUSH80_RGB_VALUE_IDS)) {
      const values = await this.getCustomValue(CRUSH80_RGB_CHANNEL, valueId);
      if (values) {
        rawMap[name] = values;
      }
    }

    const state: OemRgbState = {
      brightness: rawMap.brightness?.[0] ?? 9,
      effect: rawMap.effect?.[0] ?? 6,
      speed: rawMap.speed?.[0] ?? 2,
      hue: rawMap.color?.[0] ?? 0,
      saturation: rawMap.color?.[1] ?? 255,
    };

    return { state, rawMap };
  }

  /**
   * Mirrors `ViaBackupService.RestoreAsync`:
   * 1. Reads current keymap via 0x12
   * 2. Diffs every cell (including 0x0000 and 0xFFFF) and writes only changed cells via 0x05
   * 3. Optionally applies OEM RGB custom values
   * 4. Sends 0x09 SAVE_CONFIG
   * 5. Performs complete 0x12 readback verification across all layers
   */
  public async applyKeymapAndVerify(
    targetKeymap: number[][],
    rows: number,
    cols: number,
    options: ApplyKeymapOptions = {}
  ): Promise<ViaRestoreResult> {
    const { rgb, onProgress } = options;
    const layers = targetKeymap.length;
    const expectedKeysPerLayer = rows * cols;

    for (let l = 0; l < layers; l++) {
      if (targetKeymap[l].length !== expectedKeysPerLayer) {
        throw new Error(
          `Layer ${l} has ${targetKeymap[l].length} keys, expected ${expectedKeysPerLayer} (${rows}x${cols}).`
        );
      }
    }

    onProgress?.({ percent: 5, status: 'Reading current keyboard keymap…' });
    let currentLayers: number[][];
    try {
      currentLayers = await this.readKeymap(layers, rows, cols, (p) => {
        onProgress?.({ percent: 5 + Math.round(p.percent * 0.15), status: p.status });
      });
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : 'Failed to read current keymap before saving.',
        keysWritten: 0,
        keysUnchanged: 0,
        failedWrites: 0,
        rgbRestored: false,
        verified: false,
      };
    }

    const totalKeys = layers * expectedKeysPerLayer;
    let processed = 0;
    let written = 0;
    let failed = 0;

    for (let layerIdx = 0; layerIdx < layers; layerIdx++) {
      const layerData = targetKeymap[layerIdx];
      for (let keyIdx = 0; keyIdx < layerData.length; keyIdx++) {
        processed++;
        const keycode = layerData[keyIdx];
        if (currentLayers[layerIdx][keyIdx] === keycode) {
          continue;
        }

        const row = Math.floor(keyIdx / cols);
        const col = keyIdx % cols;
        const ok = await this.setKeycode(layerIdx, row, col, keycode);
        if (!ok) {
          failed++;
        }
        written++;

        onProgress?.({
          percent: 20 + Math.round((processed / Math.max(1, totalKeys)) * 55),
          status: `Writing keymap (${written} changed)…`,
        });

        await sleep(this.writeDelayMs);
      }
    }

    const unchanged = totalKeys - written;

    let rgbRestored = true;
    if (rgb && Object.keys(rgb).length > 0) {
      onProgress?.({ percent: 78, status: 'Restoring OEM RGB settings…' });
      for (const [name, values] of Object.entries(rgb)) {
        const valueId = CRUSH80_RGB_VALUE_IDS[name as keyof typeof CRUSH80_RGB_VALUE_IDS];
        if (!valueId || values.length === 0) continue;
        const ok = await this.setCustomValue(CRUSH80_RGB_CHANNEL, valueId, values);
        if (!ok) {
          failed++;
          rgbRestored = false;
        }
      }
    }

    if (failed > 0) {
      return {
        success: false,
        message: `Save finished with ${failed} write failure(s) (${written} written, ${unchanged} unchanged).`,
        keysWritten: written,
        keysUnchanged: unchanged,
        failedWrites: failed,
        rgbRestored,
        verified: false,
      };
    }

    onProgress?.({ percent: 82, status: 'Committing configuration to keyboard flash…' });
    const saved = await this.saveConfig();
    if (!saved) {
      return {
        success: false,
        message: 'Configuration SAVE command (0x09) was not acknowledged by the keyboard.',
        keysWritten: written,
        keysUnchanged: unchanged,
        failedWrites: 0,
        rgbRestored,
        verified: false,
      };
    }

    // Full readback verification across all layers
    const layerBytes = expectedKeysPerLayer * 2;
    for (let layerIdx = 0; layerIdx < layers; layerIdx++) {
      const layerData = targetKeymap[layerIdx];
      const expected = new Uint8Array(layerBytes);
      for (let i = 0; i < layerData.length; i++) {
        expected[i * 2] = (layerData[i] >> 8) & 0xff;
        expected[i * 2 + 1] = layerData[i] & 0xff;
      }

      for (let offset = 0; offset < layerBytes; offset += VIA_MAX_BUFFER_CHUNK_SIZE) {
        const size = Math.min(VIA_MAX_BUFFER_CHUNK_SIZE, layerBytes - offset);
        const actual = await this.getBuffer(layerIdx * layerBytes + offset, size);
        if (!actual) {
          return {
            success: false,
            message: `Keymap verification read timed out at layer ${layerIdx}, byte ${offset}.`,
            keysWritten: written,
            keysUnchanged: unchanged,
            failedWrites: 0,
            rgbRestored,
            verified: false,
          };
        }

        for (let b = 0; b < size; b++) {
          if (actual[b] !== expected[offset + b]) {
            return {
              success: false,
              message: `Keymap verification failed at layer ${layerIdx}, byte ${offset + b}.`,
              keysWritten: written,
              keysUnchanged: unchanged,
              failedWrites: 0,
              rgbRestored,
              verified: false,
            };
          }
        }
      }

      onProgress?.({
        percent: 85 + Math.round(((layerIdx + 1) / layers) * 15),
        status: `Verifying layer ${layerIdx + 1}/${layers}…`,
      });
    }

    onProgress?.({ percent: 100, status: 'Saved and verified.' });
    return {
      success: true,
      message: `Saved ${written} changed key(s) (${unchanged} unchanged); all keymap bytes verified.`,
      keysWritten: written,
      keysUnchanged: unchanged,
      failedWrites: 0,
      rgbRestored,
      verified: true,
    };
  }

  public async getMacroCount(): Promise<number> {
    const resp = await this.transport.transact(
      new Uint8Array([VIA_CMD.MACRO_GET_COUNT]),
      this.commandTimeoutMs
    );
    if (resp && resp.length >= 2 && resp[0] === VIA_CMD.MACRO_GET_COUNT) {
      // If device echoed error handler (0x01, _, 0x09) it's handled by resp[0] check
      return resp[1];
    }
    return 0;
  }

  public async getMacroBufferSize(): Promise<number> {
    const resp = await this.transport.transact(
      new Uint8Array([VIA_CMD.MACRO_GET_BUFFER_SIZE]),
      this.commandTimeoutMs
    );
    if (resp && resp.length >= 3 && resp[0] === VIA_CMD.MACRO_GET_BUFFER_SIZE) {
      return (resp[1] << 8) | resp[2];
    }
    return 0;
  }

  public async readMacroBuffer(bufferSize: number): Promise<Uint8Array> {
    if (bufferSize <= 0) return new Uint8Array(0);
    const out = new Uint8Array(bufferSize);
    let offset = 0;

    while (offset < bufferSize) {
      const size = Math.min(VIA_MAX_BUFFER_CHUNK_SIZE, bufferSize - offset);
      const resp = await this.transport.transact(
        new Uint8Array([
          VIA_CMD.MACRO_GET_BUFFER,
          (offset >> 8) & 0xff,
          offset & 0xff,
          size & 0xff,
        ]),
        this.commandTimeoutMs
      );
      if (!resp || resp.length < 4 + size || resp[0] !== VIA_CMD.MACRO_GET_BUFFER) {
        throw new Error(`Failed to read macro buffer at offset ${offset}.`);
      }
      out.set(resp.subarray(4, 4 + size), offset);
      offset += size;
    }
    return out;
  }

  public async writeMacroBuffer(bytes: Uint8Array): Promise<boolean> {
    let offset = 0;
    while (offset < bytes.length) {
      const size = Math.min(VIA_MAX_BUFFER_CHUNK_SIZE, bytes.length - offset);
      const cmd = new Uint8Array(4 + size);
      cmd[0] = VIA_CMD.MACRO_SET_BUFFER;
      cmd[1] = (offset >> 8) & 0xff;
      cmd[2] = offset & 0xff;
      cmd[3] = size & 0xff;
      cmd.set(bytes.subarray(offset, offset + size), 4);

      const resp = await this.transport.transact(cmd, this.commandTimeoutMs);
      if (!resp || resp[0] !== VIA_CMD.MACRO_SET_BUFFER) {
        return false;
      }
      offset += size;
    }
    return true;
  }

  public async readSwitchMatrixState(rows: number, cols: number): Promise<boolean[][] | null> {
    const bytesPerRow = Math.ceil(cols / 8);
    const resp = await this.transport.transact(
      new Uint8Array([VIA_CMD.GET_KEYBOARD_VALUE, VIA_KEYBOARD_VALUE.SWITCH_MATRIX_STATE]),
      300
    );
    if (!resp || resp[0] !== VIA_CMD.GET_KEYBOARD_VALUE || resp[1] !== VIA_KEYBOARD_VALUE.SWITCH_MATRIX_STATE) {
      return null;
    }
    const matrix: boolean[][] = [];
    for (let r = 0; r < rows; r++) {
      const rowBools: boolean[] = new Array(cols).fill(false);
      for (let c = 0; c < cols; c++) {
        const byteIdx = 2 + r * bytesPerRow + (bytesPerRow - 1 - Math.floor(c / 8));
        const bit = c % 8;
        if (byteIdx < resp.length) {
          rowBools[c] = (resp[byteIdx] & (1 << bit)) !== 0;
        }
      }
      matrix.push(rowBools);
    }
    return matrix;
  }
}

const SS_QMK_PREFIX = 0x01;
const SS_TAP_CODE = 0x01;
const SS_DOWN_CODE = 0x02;
const SS_UP_CODE = 0x03;
const SS_DELAY_CODE = 0x04;
const DELAY_TERMINATOR = 0x7c; // '|'

export function decodeMacroBuffer(buffer: Uint8Array, macroCount: number): MacroAction[][] {
  const macros: MacroAction[][] = [];
  let idx = 0;

  for (let m = 0; m < macroCount; m++) {
    const actions: MacroAction[] = [];
    let textBuf = '';

    const flushText = () => {
      if (textBuf.length > 0) {
        actions.push({ type: 'text', text: textBuf });
        textBuf = '';
      }
    };

    while (idx < buffer.length && buffer[idx] !== 0x00) {
      const b = buffer[idx];
      if (b === SS_QMK_PREFIX && idx + 1 < buffer.length) {
        flushText();
        const op = buffer[idx + 1];
        if ((op === SS_TAP_CODE || op === SS_DOWN_CODE || op === SS_UP_CODE) && idx + 2 < buffer.length) {
          const kc = buffer[idx + 2];
          const type = op === SS_TAP_CODE ? 'tap' : op === SS_DOWN_CODE ? 'down' : 'up';
          actions.push({ type, keycode: kc });
          idx += 3;
          continue;
        }
        if (op === SS_DELAY_CODE) {
          let cursor = idx + 2;
          let digits = '';
          while (cursor < buffer.length && buffer[cursor] !== DELAY_TERMINATOR && buffer[cursor] !== 0x00) {
            digits += String.fromCharCode(buffer[cursor]);
            cursor++;
          }
          const ms = Number.parseInt(digits, 10);
          actions.push({ type: 'delay', ms: Number.isFinite(ms) ? ms : 0 });
          idx = buffer[cursor] === DELAY_TERMINATOR ? cursor + 1 : cursor;
          continue;
        }
      }

      textBuf += String.fromCharCode(b);
      idx++;
    }

    flushText();
    macros.push(actions);
    if (idx < buffer.length && buffer[idx] === 0x00) {
      idx++;
    }
  }

  return macros;
}

export function encodeMacroBuffer(macros: MacroAction[][], bufferSize: number): Uint8Array {
  const bytes: number[] = [];

  for (const macro of macros) {
    for (const action of macro) {
      if (action.type === 'text') {
        for (let i = 0; i < action.text.length; i++) {
          const code = action.text.charCodeAt(i);
          if (code > 0 && code <= 0x7f) {
            bytes.push(code);
          }
        }
      } else if (action.type === 'tap' || action.type === 'down' || action.type === 'up') {
        const op =
          action.type === 'tap'
            ? SS_TAP_CODE
            : action.type === 'down'
              ? SS_DOWN_CODE
              : SS_UP_CODE;
        bytes.push(SS_QMK_PREFIX, op, action.keycode & 0xff);
      } else if (action.type === 'delay') {
        const clamped = Math.max(0, Math.min(99999, Math.round(action.ms)));
        bytes.push(SS_QMK_PREFIX, SS_DELAY_CODE);
        const digits = String(clamped);
        for (let i = 0; i < digits.length; i++) {
          bytes.push(digits.charCodeAt(i));
        }
        bytes.push(DELAY_TERMINATOR);
      }
    }
    bytes.push(0x00);
  }

  if (bytes.length > bufferSize) {
    throw new Error(`Macros exceed device buffer capacity (${bytes.length} / ${bufferSize} bytes).`);
  }

  const out = new Uint8Array(bufferSize);
  out.set(bytes);
  return out;
}

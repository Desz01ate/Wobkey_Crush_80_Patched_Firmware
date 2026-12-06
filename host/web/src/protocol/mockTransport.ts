import { IViaTransport, RgbColor, ViaDeviceIdentity } from './types';
import {
  CRUSH80_RGB_CHANNEL,
  CRUSH80_RGB_VALUE_IDS,
  VIA_CMD,
  encodeMacroBuffer,
} from './viaProtocol';
import { VIA_REPORT_SIZE } from './webhidTransport';
import {
  PKRG_CHANNEL,
  PKRG_CHUNK_LEDS,
  PKRG_LED_COUNT,
  PKRG_OP,
  PKRG_STATUS,
  PKRG_STREAM_FRAGMENTS,
  PKRG_STREAM_LEDS,
  PKRG_SUPPORTED_VERSION,
} from './pkrgProtocol';
import { CRUSH80_SAMPLE_KEYMAP } from '../devices/crush80SampleKeymap';

export interface MockTransportOptions {
  device?: Partial<ViaDeviceIdentity>;
  protocolVersion?: number;
  layers?: number;
  rows?: number;
  cols?: number;
  initialKeymap?: number[][];
  pkrgEnabled?: boolean;
  pkrgSupported?: boolean;
  macroCount?: number;
  macroBufferSize?: number;
}

export class MockViaTransport implements IViaTransport {
  public readonly device: ViaDeviceIdentity;
  public protocolVersion: number;
  public layers: number;
  public rows: number;
  public cols: number;
  public keymapBytes: Uint8Array;
  public oemRgb: Record<number, number[]>;
  public pkrgSupported: boolean;
  public pkrgEnabled: boolean;
  public pkrgActiveFrame: RgbColor[];
  public pkrgStagingFrame: RgbColor[];
  public pkrgStagingFrameId = -1;
  public pkrgExpectedFrag = 0;
  public pkrgStagingValid = false;
  public macroCount: number;
  public macroBuffer: Uint8Array;
  public sentReports: Uint8Array[] = [];
  public failNextSetKeycode = false;
  public corruptNextVerifyRead = false;
  public corruptNextPostSaveRead = false;
  public saveCount = 0;

  public constructor(options: MockTransportOptions = {}) {
    this.device = {
      vendorId: options.device?.vendorId ?? 0x320f,
      productId: options.device?.productId ?? 0x5055,
      productName: options.device?.productName ?? 'Wobkey Crush 80 (Simulated)',
      transportKind: options.device?.transportKind ?? 'wired',
      isCrush80: options.device?.isCrush80 ?? true,
    };
    this.protocolVersion = options.protocolVersion ?? 11;
    this.layers = options.layers ?? 4;
    this.rows = options.rows ?? 8;
    this.cols = options.cols ?? 16;

    const keysPerLayer = this.rows * this.cols;
    this.keymapBytes = new Uint8Array(this.layers * keysPerLayer * 2);
    const seed = options.initialKeymap ?? CRUSH80_SAMPLE_KEYMAP;
    for (let l = 0; l < this.layers; l++) {
      const layerKeys = seed[l] ?? new Array(keysPerLayer).fill(0);
      for (let k = 0; k < keysPerLayer; k++) {
        const kc = layerKeys[k] ?? 0;
        const off = (l * keysPerLayer + k) * 2;
        this.keymapBytes[off] = (kc >> 8) & 0xff;
        this.keymapBytes[off + 1] = kc & 0xff;
      }
    }

    this.oemRgb = {
      [CRUSH80_RGB_VALUE_IDS.brightness]: [9, 0, 0, 0, 0],
      [CRUSH80_RGB_VALUE_IDS.effect]: [6, 0, 0, 0, 0],
      [CRUSH80_RGB_VALUE_IDS.speed]: [2, 0, 0, 0, 0],
      [CRUSH80_RGB_VALUE_IDS.color]: [180, 255, 0, 0, 0],
    };

    this.pkrgSupported = options.pkrgSupported ?? true;
    this.pkrgEnabled = options.pkrgEnabled ?? false;
    this.pkrgActiveFrame = Array.from({ length: PKRG_LED_COUNT }, () => [0, 0, 0] as RgbColor);
    this.pkrgStagingFrame = Array.from({ length: PKRG_LED_COUNT }, () => [0, 0, 0] as RgbColor);

    this.macroCount = options.macroCount ?? 16;
    const bufSize = options.macroBufferSize ?? 1024;
    this.macroBuffer = encodeMacroBuffer(
      Array.from({ length: this.macroCount }, (_, i) => (i === 0 ? [{ type: 'text', text: 'Hello Crush80' }] : [])),
      bufSize
    );
  }

  public async write(payload: Uint8Array): Promise<void> {
    const pkt = new Uint8Array(VIA_REPORT_SIZE);
    pkt.set(payload.subarray(0, VIA_REPORT_SIZE));
    this.sentReports.push(pkt);

    // Handle silent PKRG v2 streaming fragment (no reply)
    if (
      this.pkrgSupported &&
      pkt[0] === VIA_CMD.CUSTOM_SET &&
      pkt[1] === PKRG_CHANNEL &&
      pkt[2] === PKRG_OP.STREAM_FRAGMENT
    ) {
      const frameId = pkt[3];
      const fragIdx = pkt[4];
      if (fragIdx === 0) {
        this.pkrgStagingFrameId = frameId;
        this.pkrgExpectedFrag = 1;
        this.pkrgStagingValid = true;
      } else if (
        !this.pkrgStagingValid ||
        frameId !== this.pkrgStagingFrameId ||
        fragIdx !== this.pkrgExpectedFrag ||
        fragIdx >= PKRG_STREAM_FRAGMENTS
      ) {
        this.pkrgStagingValid = false;
        return;
      } else {
        this.pkrgExpectedFrag++;
      }

      const start = fragIdx * PKRG_STREAM_LEDS;
      const count = Math.min(PKRG_STREAM_LEDS, PKRG_LED_COUNT - start);
      for (let i = 0; i < count; i++) {
        const base = 5 + i * 3;
        this.pkrgStagingFrame[start + i] = [pkt[base], pkt[base + 1], pkt[base + 2]];
      }
    }
  }

  public async transact(payload: Uint8Array): Promise<Uint8Array | null> {
    const pkt = new Uint8Array(VIA_REPORT_SIZE);
    pkt.set(payload.subarray(0, VIA_REPORT_SIZE));
    this.sentReports.push(pkt);

    const resp = new Uint8Array(VIA_REPORT_SIZE);
    const cmd = pkt[0];

    switch (cmd) {
      case VIA_CMD.GET_PROTOCOL_VERSION: {
        resp[0] = cmd;
        resp[1] = (this.protocolVersion >> 8) & 0xff;
        resp[2] = this.protocolVersion & 0xff;
        return resp;
      }
      case VIA_CMD.GET_LAYER_COUNT: {
        resp[0] = cmd;
        resp[1] = this.layers;
        return resp;
      }
      case VIA_CMD.GET_BUFFER: {
        const offset = (pkt[1] << 8) | pkt[2];
        const size = pkt[3];
        const layerBytes = this.rows * this.cols * 2;
        resp[0] = cmd;
        resp[1] = pkt[1];
        resp[2] = pkt[2];
        resp[3] = size;

        // Reproduce Crush 80 firmware cross-layer boundary behavior (0xFFFF)
        const startLayer = Math.floor(offset / layerBytes);
        const endLayer = Math.floor((offset + size - 1) / layerBytes);
        if (startLayer !== endLayer) {
          resp.fill(0xff, 4, 4 + size);
        } else {
          resp.set(this.keymapBytes.subarray(offset, offset + size), 4);
        }
        if (this.corruptNextVerifyRead || (this.corruptNextPostSaveRead && this.saveCount > 0)) {
          this.corruptNextVerifyRead = false;
          this.corruptNextPostSaveRead = false;
          resp[4] ^= 0xff;
        }
        return resp;
      }
      case VIA_CMD.SET_KEYCODE: {
        if (this.failNextSetKeycode) {
          this.failNextSetKeycode = false;
          return null;
        }
        const layer = pkt[1];
        const row = pkt[2];
        const col = pkt[3];
        const off = (layer * this.rows * this.cols + row * this.cols + col) * 2;
        if (off + 1 < this.keymapBytes.length) {
          this.keymapBytes[off] = pkt[4];
          this.keymapBytes[off + 1] = pkt[5];
        }
        resp.set(pkt.subarray(0, 6));
        return resp;
      }
      case VIA_CMD.SAVE_CONFIG: {
        this.saveCount++;
        resp[0] = cmd;
        return resp;
      }
      case VIA_CMD.CUSTOM_GET: {
        const channel = pkt[1];
        const valueId = pkt[2];
        if (channel === PKRG_CHANNEL) {
          return this.handlePkrgGet(pkt);
        }
        resp[0] = cmd;
        resp[1] = channel;
        resp[2] = valueId;
        if (channel === CRUSH80_RGB_CHANNEL && this.oemRgb[valueId]) {
          resp.set(this.oemRgb[valueId], 3);
        }
        return resp;
      }
      case VIA_CMD.CUSTOM_SET: {
        const channel = pkt[1];
        const valueId = pkt[2];
        if (channel === PKRG_CHANNEL) {
          return this.handlePkrgSet(pkt);
        }
        if (channel === CRUSH80_RGB_CHANNEL) {
          this.oemRgb[valueId] = Array.from(pkt.subarray(3, 8));
        }
        resp.set(pkt);
        return resp;
      }
      case VIA_CMD.MACRO_GET_COUNT: {
        resp[0] = cmd;
        resp[1] = this.macroCount;
        return resp;
      }
      case VIA_CMD.MACRO_GET_BUFFER_SIZE: {
        resp[0] = cmd;
        resp[1] = (this.macroBuffer.length >> 8) & 0xff;
        resp[2] = this.macroBuffer.length & 0xff;
        return resp;
      }
      case VIA_CMD.MACRO_GET_BUFFER: {
        const offset = (pkt[1] << 8) | pkt[2];
        const size = pkt[3];
        resp[0] = cmd;
        resp[1] = pkt[1];
        resp[2] = pkt[2];
        resp[3] = size;
        resp.set(this.macroBuffer.subarray(offset, offset + size), 4);
        return resp;
      }
      case VIA_CMD.MACRO_SET_BUFFER: {
        const offset = (pkt[1] << 8) | pkt[2];
        const size = pkt[3];
        this.macroBuffer.set(pkt.subarray(4, 4 + size), offset);
        resp.set(pkt.subarray(0, 4));
        return resp;
      }
      case VIA_CMD.GET_KEYBOARD_VALUE: {
        resp[0] = cmd;
        resp[1] = pkt[1];
        return resp;
      }
      default: {
        resp[0] = 0x01;
        resp[2] = 0x09;
        return resp;
      }
    }
  }

  public async drain(): Promise<void> {}
  public async close(): Promise<void> {}

  private handlePkrgGet(pkt: Uint8Array): Uint8Array {
    const resp = new Uint8Array(VIA_REPORT_SIZE);
    if (!this.pkrgSupported) {
      resp[0] = 0x01;
      resp[2] = 0x09;
      return resp;
    }

    const op = pkt[2];
    resp[0] = VIA_CMD.CUSTOM_GET;
    resp[1] = PKRG_CHANNEL;
    resp[2] = op;

    if (op === PKRG_OP.CAPABILITIES) {
      resp[3] = PKRG_STATUS.OK;
      resp[4] = 80; // P
      resp[5] = 75; // K
      resp[6] = 82; // R
      resp[7] = 71; // G
      resp[8] = PKRG_SUPPORTED_VERSION;
      resp[9] = PKRG_LED_COUNT;
      resp[10] = PKRG_CHUNK_LEDS;
      resp[11] = this.pkrgEnabled ? 1 : 0;
      resp[12] = PKRG_STREAM_LEDS;
      resp[13] = PKRG_STREAM_FRAGMENTS;
      return resp;
    }

    if (op === PKRG_OP.MODE) {
      resp[3] = PKRG_STATUS.OK;
      resp[4] = this.pkrgEnabled ? 1 : 0;
      return resp;
    }

    if (op === PKRG_OP.RGB_CHUNK) {
      const start = pkt[4];
      const count = pkt[5];
      if (count < 1 || count > PKRG_CHUNK_LEDS || start >= PKRG_LED_COUNT || start + count > PKRG_LED_COUNT) {
        resp[3] = PKRG_STATUS.INVALID_RANGE;
        return resp;
      }
      resp[3] = PKRG_STATUS.OK;
      resp[4] = start;
      resp[5] = count;
      for (let i = 0; i < count; i++) {
        const [r, g, b] = this.pkrgActiveFrame[start + i];
        resp[6 + i * 3] = r;
        resp[6 + i * 3 + 1] = g;
        resp[6 + i * 3 + 2] = b;
      }
      return resp;
    }

    resp[3] = PKRG_STATUS.UNSUPPORTED_OP;
    return resp;
  }

  private handlePkrgSet(pkt: Uint8Array): Uint8Array {
    const resp = new Uint8Array(VIA_REPORT_SIZE);
    if (!this.pkrgSupported) {
      resp[0] = 0x01;
      resp[2] = 0x09;
      return resp;
    }

    const op = pkt[2];
    resp[0] = VIA_CMD.CUSTOM_SET;
    resp[1] = PKRG_CHANNEL;
    resp[2] = op;

    if (op === PKRG_OP.MODE) {
      const mode = pkt[4];
      if (mode !== 0 && mode !== 1) {
        resp[3] = PKRG_STATUS.INVALID_MODE;
        return resp;
      }
      this.pkrgEnabled = mode === 1;
      resp[3] = PKRG_STATUS.OK;
      resp[4] = mode;
      return resp;
    }

    if (op === PKRG_OP.RGB_CHUNK) {
      const start = pkt[4];
      const count = pkt[5];
      if (count < 1 || count > PKRG_CHUNK_LEDS || start >= PKRG_LED_COUNT || start + count > PKRG_LED_COUNT) {
        resp[3] = PKRG_STATUS.INVALID_RANGE;
        return resp;
      }
      resp[3] = PKRG_STATUS.OK;
      resp[4] = start;
      resp[5] = count;
      for (let i = 0; i < count; i++) {
        const base = 6 + i * 3;
        const rgb: RgbColor = [pkt[base], pkt[base + 1], pkt[base + 2]];
        this.pkrgActiveFrame[start + i] = rgb;
        resp[base] = rgb[0];
        resp[base + 1] = rgb[1];
        resp[base + 2] = rgb[2];
      }
      return resp;
    }

    if (op === PKRG_OP.STREAM_COMMIT) {
      const frameId = pkt[4];
      if (
        !this.pkrgStagingValid ||
        frameId !== this.pkrgStagingFrameId ||
        this.pkrgExpectedFrag !== PKRG_STREAM_FRAGMENTS
      ) {
        resp[3] = PKRG_STATUS.INCOMPLETE_FRAME;
        resp[4] = frameId;
        return resp;
      }
      this.pkrgActiveFrame = this.pkrgStagingFrame.map((c) => [...c] as RgbColor);
      this.pkrgStagingValid = false;
      resp[3] = PKRG_STATUS.OK;
      resp[4] = frameId;
      return resp;
    }

    resp[3] = PKRG_STATUS.UNSUPPORTED_OP;
    return resp;
  }
}

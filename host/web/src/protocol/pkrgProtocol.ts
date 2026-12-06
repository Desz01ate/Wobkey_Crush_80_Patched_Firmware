import { IViaTransport, PkrgCapabilities, RgbColor } from './types';
import { VIA_CMD } from './viaProtocol';

export const PKRG_CHANNEL = 0x7f;
export const PKRG_LED_COUNT = 92;
export const PKRG_CHUNK_LEDS = 8;
export const PKRG_STREAM_LEDS = 9;
export const PKRG_STREAM_FRAGMENTS = 11;
export const PKRG_SUPPORTED_VERSION = 2;

export const PKRG_OP = {
  CAPABILITIES: 0,
  MODE: 1,
  RGB_CHUNK: 2,
  STREAM_FRAGMENT: 3,
  STREAM_COMMIT: 4,
} as const;

export const PKRG_STATUS = {
  OK: 0,
  UNSUPPORTED_OP: 1,
  INVALID_RANGE: 2,
  INVALID_MODE: 3,
  INCOMPLETE_FRAME: 4,
  BUSY_PENDING_COMMIT: 5,
} as const;

export function createBlackFrame(ledCount = PKRG_LED_COUNT): RgbColor[] {
  return Array.from({ length: ledCount }, () => [0, 0, 0] as RgbColor);
}

export class PkrgClient {
  private readonly transport: IViaTransport;
  private frameSequence = 0;

  public constructor(transport: IViaTransport) {
    this.transport = transport;
  }

  public async probeCapabilities(isWireless: boolean): Promise<PkrgCapabilities | null> {
    const resp = await this.transport.transact(
      new Uint8Array([VIA_CMD.CUSTOM_GET, PKRG_CHANNEL, PKRG_OP.CAPABILITIES]),
      500
    );
    if (!resp || resp.length < 14) {
      return null;
    }

    // Standard VIA reply prefix [0x08, 0x7F, 0x00, status=0] + "PKRG" at bytes 4..7
    if (
      resp[0] !== VIA_CMD.CUSTOM_GET ||
      resp[1] !== PKRG_CHANNEL ||
      resp[2] !== PKRG_OP.CAPABILITIES ||
      resp[3] !== PKRG_STATUS.OK
    ) {
      return null;
    }

    const sig = String.fromCharCode(resp[4], resp[5], resp[6], resp[7]);
    if (sig !== 'PKRG') {
      return null;
    }

    const version = resp[8];
    const ledCount = resp[9];
    const chunkLimit = resp[10];
    const enabled = resp[11] === 1;
    const streamLeds = resp[12];
    const streamFragments = resp[13];

    if (
      version !== PKRG_SUPPORTED_VERSION ||
      ledCount !== PKRG_LED_COUNT ||
      chunkLimit !== PKRG_CHUNK_LEDS ||
      streamLeds !== PKRG_STREAM_LEDS ||
      streamFragments !== PKRG_STREAM_FRAGMENTS
    ) {
      return null;
    }

    return {
      signature: 'PKRG',
      version,
      ledCount,
      chunkLimit,
      enabled,
      streamLeds,
      streamFragments,
      streamingSupported: !isWireless,
    };
  }

  public async getMode(): Promise<boolean> {
    const resp = await this.transport.transact(
      new Uint8Array([VIA_CMD.CUSTOM_GET, PKRG_CHANNEL, PKRG_OP.MODE]),
      500
    );
    this.assertValidReply(resp, VIA_CMD.CUSTOM_GET, PKRG_OP.MODE);
    return resp![4] === 1;
  }

  public async setMode(enabled: boolean): Promise<boolean> {
    const resp = await this.transport.transact(
      new Uint8Array([VIA_CMD.CUSTOM_SET, PKRG_CHANNEL, PKRG_OP.MODE, 0x00, enabled ? 1 : 0]),
      500
    );
    this.assertValidReply(resp, VIA_CMD.CUSTOM_SET, PKRG_OP.MODE);
    return resp![4] === 1;
  }

  public async readAllRgb(): Promise<RgbColor[]> {
    const colors = createBlackFrame(PKRG_LED_COUNT);
    for (let start = 0; start < PKRG_LED_COUNT; start += PKRG_CHUNK_LEDS) {
      const count = Math.min(PKRG_CHUNK_LEDS, PKRG_LED_COUNT - start);
      const resp = await this.transport.transact(
        new Uint8Array([VIA_CMD.CUSTOM_GET, PKRG_CHANNEL, PKRG_OP.RGB_CHUNK, 0x00, start, count]),
        500
      );
      this.assertValidReply(resp, VIA_CMD.CUSTOM_GET, PKRG_OP.RGB_CHUNK);
      for (let i = 0; i < count; i++) {
        const base = 6 + i * 3;
        colors[start + i] = [resp![base], resp![base + 1], resp![base + 2]];
      }
    }
    return colors;
  }

  public async writeFrame(colors: RgbColor[], useStreaming: boolean): Promise<void> {
    if (colors.length !== PKRG_LED_COUNT) {
      throw new RangeError(`Expected ${PKRG_LED_COUNT} LEDs, got ${colors.length}.`);
    }

    if (useStreaming) {
      await this.writeStreamingFrame(colors);
    } else {
      await this.writeChunkedFrame(colors);
    }
  }

  private async writeStreamingFrame(colors: RgbColor[]): Promise<void> {
    const frameId = this.frameSequence & 0xff;
    this.frameSequence = (this.frameSequence + 1) & 0xff;

    for (let fragIdx = 0; fragIdx < PKRG_STREAM_FRAGMENTS; fragIdx++) {
      const startLed = fragIdx * PKRG_STREAM_LEDS;
      const count = Math.min(PKRG_STREAM_LEDS, PKRG_LED_COUNT - startLed);
      const payload = new Uint8Array(5 + PKRG_STREAM_LEDS * 3);
      payload[0] = VIA_CMD.CUSTOM_SET;
      payload[1] = PKRG_CHANNEL;
      payload[2] = PKRG_OP.STREAM_FRAGMENT;
      payload[3] = frameId;
      payload[4] = fragIdx;

      for (let i = 0; i < count; i++) {
        const [r, g, b] = colors[startLed + i];
        const base = 5 + i * 3;
        payload[base] = r & 0xff;
        payload[base + 1] = g & 0xff;
        payload[base + 2] = b & 0xff;
      }

      // Silent fragment — firmware intentionally sends no reply
      await this.transport.write(payload);
    }

    const commitResp = await this.transport.transact(
      new Uint8Array([VIA_CMD.CUSTOM_SET, PKRG_CHANNEL, PKRG_OP.STREAM_COMMIT, 0x00, frameId]),
      500
    );
    this.assertValidReply(commitResp, VIA_CMD.CUSTOM_SET, PKRG_OP.STREAM_COMMIT);
    if (commitResp![4] !== frameId) {
      throw new Error(
        `PKRG frame commit mismatch: expected frameId ${frameId}, got ${commitResp![4]}.`
      );
    }
  }

  private async writeChunkedFrame(colors: RgbColor[]): Promise<void> {
    for (let start = 0; start < PKRG_LED_COUNT; start += PKRG_CHUNK_LEDS) {
      const count = Math.min(PKRG_CHUNK_LEDS, PKRG_LED_COUNT - start);
      const payload = new Uint8Array(6 + count * 3);
      payload[0] = VIA_CMD.CUSTOM_SET;
      payload[1] = PKRG_CHANNEL;
      payload[2] = PKRG_OP.RGB_CHUNK;
      payload[3] = 0x00;
      payload[4] = start;
      payload[5] = count;

      for (let i = 0; i < count; i++) {
        const [r, g, b] = colors[start + i];
        const base = 6 + i * 3;
        payload[base] = r & 0xff;
        payload[base + 1] = g & 0xff;
        payload[base + 2] = b & 0xff;
      }

      const resp = await this.transport.transact(payload, 500);
      this.assertValidReply(resp, VIA_CMD.CUSTOM_SET, PKRG_OP.RGB_CHUNK);
    }
  }

  private assertValidReply(resp: Uint8Array | null, cmd: number, op: number): void {
    if (!resp) {
      throw new Error(`PKRG request (cmd=0x${cmd.toString(16)}, op=${op}) timed out.`);
    }
    if (resp[0] !== cmd || resp[1] !== PKRG_CHANNEL || resp[2] !== op) {
      throw new Error(`Unexpected PKRG reply prefix: [${resp[0]}, ${resp[1]}, ${resp[2]}].`);
    }
    if (resp[3] !== PKRG_STATUS.OK) {
      throw new Error(`PKRG firmware rejected operation ${op} with status ${resp[3]}.`);
    }
  }
}

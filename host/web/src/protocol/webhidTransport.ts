import { IViaTransport, TransportKind, ViaDeviceIdentity } from './types';

export const VIA_USAGE_PAGE = 0xff60;
export const VIA_USAGE = 0x0061;
export const VIA_REPORT_SIZE = 32;

// Hardware safety: NEVER open or write to Interface 3 (0xFF1C) or OTA (0xFFEF)
export const FORBIDDEN_WIRELESS_SWITCH_USAGE_PAGE = 0xff1c;
export const FORBIDDEN_OTA_USAGE_PAGE = 0xffef;

export const CRUSH80_VENDOR_ID = 0x320f;
export const CRUSH80_WIRED_PRODUCT_ID = 0x5055;
export const CRUSH80_WIRELESS_PRODUCT_ID = 0x5088;

export function isWebHidSupported(): boolean {
  return typeof navigator !== 'undefined' && 'hid' in navigator && typeof navigator.hid?.requestDevice === 'function';
}

export function classifyViaDevice(vendorId: number, productId: number, productName?: string): ViaDeviceIdentity {
  const isCrush80 =
    vendorId === CRUSH80_VENDOR_ID &&
    (productId === CRUSH80_WIRED_PRODUCT_ID || productId === CRUSH80_WIRELESS_PRODUCT_ID);

  let transportKind: TransportKind = 'generic';
  if (vendorId === CRUSH80_VENDOR_ID && productId === CRUSH80_WIRED_PRODUCT_ID) {
    transportKind = 'wired';
  } else if (vendorId === CRUSH80_VENDOR_ID && productId === CRUSH80_WIRELESS_PRODUCT_ID) {
    transportKind = 'wireless';
  }

  return {
    vendorId,
    productId,
    productName: productName?.trim() || (isCrush80 ? 'Wobkey Crush 80' : `VIA Device (${vendorId.toString(16).padStart(4, '0')}:${productId.toString(16).padStart(4, '0')})`),
    transportKind,
    isCrush80,
  };
}

export function hasViaCollection(hidDevice: Pick<HIDDevice, 'collections'>): boolean {
  if (!hidDevice.collections || hidDevice.collections.length === 0) {
    return false;
  }
  const hasForbiddenWirelessSwitch = hidDevice.collections.some(
    (c) => c.usagePage === FORBIDDEN_WIRELESS_SWITCH_USAGE_PAGE
  );
  if (hasForbiddenWirelessSwitch) {
    return false;
  }
  return hidDevice.collections.some(
    (c) => c.usagePage === VIA_USAGE_PAGE && (c.usage === undefined || c.usage === VIA_USAGE)
  );
}

export function assertSafeViaDevice(hidDevice: Pick<HIDDevice, 'collections' | 'productName'>): void {
  if (!hidDevice.collections || hidDevice.collections.length === 0) {
    throw new Error('HID device exposes no collections; cannot verify VIA usage page 0xFF60.');
  }

  const forbidden = hidDevice.collections.find(
    (c) =>
      c.usagePage === FORBIDDEN_WIRELESS_SWITCH_USAGE_PAGE ||
      c.usagePage === FORBIDDEN_OTA_USAGE_PAGE
  );
  if (forbidden) {
    throw new Error(
      `Refusing to open forbidden HID interface (usagePage=0x${forbidden.usagePage?.toString(16).toUpperCase()}). ` +
      'Only VIA interface 0xFF60/0x61 is allowed.'
    );
  }

  const viaCol = hidDevice.collections.find((c) => c.usagePage === VIA_USAGE_PAGE);
  if (!viaCol) {
    const pages = hidDevice.collections.map((c) => `0x${(c.usagePage ?? 0).toString(16).toUpperCase()}`).join(', ');
    throw new Error(
      `Refusing to open non-VIA HID interface (${pages || 'none'}). Expected usagePage 0xFF60.`
    );
  }
}

export async function requestViaHidDevice(): Promise<HIDDevice | null> {
  if (!isWebHidSupported()) {
    throw new Error('WebHID is not supported in this browser. Use Chrome, Edge, or Brave.');
  }

  const devices = await navigator.hid.requestDevice({
    filters: [{ usagePage: VIA_USAGE_PAGE, usage: VIA_USAGE }],
  });

  if (!devices.length) {
    return null;
  }

  // Prefer strictly matching VIA collection without forbidden interfaces
  const valid = devices.find(hasViaCollection) ?? devices[0];
  assertSafeViaDevice(valid);
  return valid;
}

export async function listAuthorizedViaDevices(): Promise<HIDDevice[]> {
  if (!isWebHidSupported()) {
    return [];
  }
  const devices = await navigator.hid.getDevices();
  return devices.filter(hasViaCollection);
}

export class WebHidViaTransport implements IViaTransport {
  public readonly device: ViaDeviceIdentity;
  private readonly hidDevice: HIDDevice;
  private readonly rxQueue: Uint8Array[] = [];
  private readonly rxWaiters: Array<(packet: Uint8Array | null) => void> = [];
  private txMutex: Promise<void> = Promise.resolve();
  private closed = false;

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    const view = event.data;
    const raw = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    const copy = new Uint8Array(VIA_REPORT_SIZE);
    copy.set(raw.subarray(0, VIA_REPORT_SIZE));

    const waiter = this.rxWaiters.shift();
    if (waiter) {
      waiter(copy);
    } else {
      this.rxQueue.push(copy);
    }
  };

  private constructor(hidDevice: HIDDevice) {
    this.hidDevice = hidDevice;
    this.device = classifyViaDevice(hidDevice.vendorId, hidDevice.productId, hidDevice.productName);
    this.hidDevice.addEventListener('inputreport', this.onInputReport);
  }

  public static async open(hidDevice: HIDDevice): Promise<WebHidViaTransport> {
    assertSafeViaDevice(hidDevice);
    if (!hidDevice.opened) {
      await hidDevice.open();
    }
    const transport = new WebHidViaTransport(hidDevice);
    await transport.drain(50);
    return transport;
  }

  public async write(payload: Uint8Array): Promise<void> {
    if (this.closed) {
      throw new Error('HID transport is closed.');
    }
    if (payload.length > VIA_REPORT_SIZE) {
      throw new Error(`VIA payload (${payload.length} bytes) exceeds ${VIA_REPORT_SIZE}-byte report limit.`);
    }

    const padded = new Uint8Array(VIA_REPORT_SIZE);
    padded.set(payload);
    await this.hidDevice.sendReport(0, padded);
  }

  public async transact(payload: Uint8Array, timeoutMs = 2000): Promise<Uint8Array | null> {
    const run = async (): Promise<Uint8Array | null> => {
      if (this.closed) {
        throw new Error('HID transport is closed.');
      }
      // Clear any stale buffered replies before issuing a request
      this.rxQueue.length = 0;
      await this.write(payload);
      return await this.readNext(timeoutMs);
    };

    const next = this.txMutex.then(run, run);
    this.txMutex = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  public async drain(idleMs = 50): Promise<void> {
    this.rxQueue.length = 0;
    if (idleMs <= 0) {
      return;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, idleMs));
    this.rxQueue.length = 0;
  }

  public async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.hidDevice.removeEventListener('inputreport', this.onInputReport);
    while (this.rxWaiters.length > 0) {
      const waiter = this.rxWaiters.shift();
      waiter?.(null);
    }
    if (this.hidDevice.opened) {
      await this.hidDevice.close();
    }
  }

  private readNext(timeoutMs: number): Promise<Uint8Array | null> {
    if (this.rxQueue.length > 0) {
      return Promise.resolve(this.rxQueue.shift() ?? null);
    }

    return new Promise<Uint8Array | null>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const idx = this.rxWaiters.indexOf(onPacket);
        if (idx >= 0) {
          this.rxWaiters.splice(idx, 1);
        }
        resolve(null);
      }, timeoutMs);

      const onPacket = (packet: Uint8Array | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(packet);
      };

      this.rxWaiters.push(onPacket);
    });
  }
}

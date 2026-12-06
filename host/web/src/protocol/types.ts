export type TransportKind = 'wired' | 'wireless' | 'generic';

export interface ViaDeviceIdentity {
  vendorId: number;
  productId: number;
  productName: string;
  transportKind: TransportKind;
  isCrush80: boolean;
}

export interface IViaTransport {
  readonly device: ViaDeviceIdentity;
  write(payload: Uint8Array): Promise<void>;
  transact(payload: Uint8Array, timeoutMs?: number): Promise<Uint8Array | null>;
  drain(idleMs?: number): Promise<void>;
  close(): Promise<void>;
}

export interface PkrgCapabilities {
  signature: 'PKRG';
  version: number;
  ledCount: number;
  chunkLimit: number;
  enabled: boolean;
  streamLeds: number;
  streamFragments: number;
  streamingSupported: boolean;
}

export interface ViaCapabilities {
  protocolVersion: number;
  layers: number;
  macroCount: number;
  macroBufferSize: number;
  pkrg: PkrgCapabilities | null;
}

export type RgbColor = [number, number, number];

export interface OemRgbState {
  brightness: number; // 0..9 on Crush 80
  effect: number;     // 0..18 on Crush 80
  speed: number;      // 0..4 on Crush 80
  hue: number;        // 0..255
  saturation: number; // 0..255
}

/**
 * Canonical backup/restore schema compatible with `host/linux/via_backup.py`
 * and `host/windows/Crush80FirmwareInstaller/ViaProtocol.cs`.
 */
export interface ViaConfigData {
  protocol_version?: number;
  layers: number;
  keymap: number[][];
  rgb: Record<string, number[]>;
  matrix_rows: number;
  matrix_cols: number;
}

export interface ViaConfigDataWithExtensions extends ViaConfigData {
  per_key_rgb?: RgbColor[];
  macros?: MacroAction[][];
  layout_options?: Record<string, string | boolean>;
}

export type MacroAction =
  | { type: 'text'; text: string }
  | { type: 'tap'; keycode: number }
  | { type: 'down'; keycode: number }
  | { type: 'up'; keycode: number }
  | { type: 'delay'; ms: number };

export interface ViaOperationProgress {
  percent: number;
  status: string;
}

export interface ViaRestoreResult {
  success: boolean;
  message: string;
  keysWritten: number;
  keysUnchanged: number;
  failedWrites: number;
  rgbRestored: boolean;
  verified: boolean;
}

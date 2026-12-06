import { RgbColor, ViaConfigData, ViaConfigDataWithExtensions } from '../protocol/types';

export type ViaBackupSource = 'manual' | 'pre-flash' | 'imported';

export interface ViaBackupRecord {
  id: string;
  name: string;
  notes: string;
  source: ViaBackupSource;
  createdAtUtc: string;
  deviceName: string;
  vendorId: number;
  productId: number;
  firmwareContext: string;
  protocolVersion: number | null;
  layers: number;
  matrixRows: number;
  matrixCols: number;
  keyCount: number;
  sha256: string;
  rgbSummary: string;
  payload: ViaConfigDataWithExtensions;
}

export interface PerKeyPresetRecord {
  id: string;
  name: string;
  createdAtUtc: string;
  colors: RgbColor[];
}

export interface StoredDeviceDefinition {
  key: string; // "vid:pid" hex
  name: string;
  vendorId: number;
  productId: number;
  rawJson: string;
  importedAtUtc: string;
}

export interface SaveProfileInput {
  name: string;
  notes?: string;
  source?: ViaBackupSource;
  deviceName?: string;
  vendorId?: number;
  productId?: number;
  firmwareContext?: string;
  payload: ViaConfigDataWithExtensions;
}

export interface IProfileRepository {
  listProfiles(): Promise<ViaBackupRecord[]>;
  getProfile(id: string): Promise<ViaBackupRecord | null>;
  saveProfile(input: SaveProfileInput): Promise<ViaBackupRecord>;
  renameProfile(id: string, name: string, notes?: string): Promise<boolean>;
  deleteProfile(id: string): Promise<boolean>;

  listPerKeyPresets(): Promise<PerKeyPresetRecord[]>;
  savePerKeyPreset(name: string, colors: RgbColor[]): Promise<PerKeyPresetRecord>;
  deletePerKeyPreset(id: string): Promise<boolean>;

  listDeviceDefinitions(): Promise<StoredDeviceDefinition[]>;
  getDeviceDefinition(vendorId: number, productId: number): Promise<StoredDeviceDefinition | null>;
  saveDeviceDefinition(def: Omit<StoredDeviceDefinition, 'key' | 'importedAtUtc'>): Promise<StoredDeviceDefinition>;
  deleteDeviceDefinition(key: string): Promise<boolean>;
}

export function formatRgbSummary(rgb: Record<string, number[]> | undefined): string {
  if (!rgb || Object.keys(rgb).length === 0) {
    return 'None';
  }
  const parts: string[] = [];
  if (rgb.effect?.length) parts.push(`Eff ${rgb.effect[0]}`);
  if (rgb.brightness?.length) parts.push(`Bri ${rgb.brightness[0]}`);
  if (rgb.speed?.length) parts.push(`Spd ${rgb.speed[0]}`);
  if (rgb.color && rgb.color.length >= 2) parts.push(`HS (${rgb.color[0]},${rgb.color[1]})`);
  return parts.length > 0 ? parts.join(' · ') : `${Object.keys(rgb).length} setting(s)`;
}

export function stripToCanonicalViaConfig(config: ViaConfigDataWithExtensions): ViaConfigData {
  const out: ViaConfigData = {
    ...(config.protocol_version !== undefined ? { protocol_version: config.protocol_version } : {}),
    layers: config.layers,
    keymap: config.keymap,
    rgb: config.rgb ?? {},
    matrix_rows: config.matrix_rows,
    matrix_cols: config.matrix_cols,
  };
  return out;
}

export function validateViaConfigData(config: ViaConfigDataWithExtensions): void {
  if (!Array.isArray(config.keymap) || config.keymap.length === 0) {
    throw new Error('VIA config contains no keymap layers.');
  }
  if (!Number.isInteger(config.matrix_rows) || config.matrix_rows <= 0 || !Number.isInteger(config.matrix_cols) || config.matrix_cols <= 0) {
    throw new Error(`Invalid matrix dimensions: ${config.matrix_rows}x${config.matrix_cols}.`);
  }
  const expectedPerLayer = config.matrix_rows * config.matrix_cols;
  for (let layerIdx = 0; layerIdx < config.keymap.length; layerIdx++) {
    const layer = config.keymap[layerIdx];
    if (!Array.isArray(layer) || layer.length !== expectedPerLayer) {
      throw new Error(
        `Layer ${layerIdx} has ${Array.isArray(layer) ? layer.length : 0} keys, expected ${expectedPerLayer} (${config.matrix_rows}x${config.matrix_cols}).`
      );
    }
    for (const kc of layer) {
      if (!Number.isInteger(kc) || kc < 0 || kc > 0xffff) {
        throw new Error(`Layer ${layerIdx} contains out-of-range keycode ${String(kc)}.`);
      }
    }
  }
}

/**
 * Validates and parses JSON backups produced by `via_backup.py`, `Crush80FirmwareInstaller`,
 * or Crush80 Studio (including optional Studio extensions).
 */
export function validateAndParseViaConfigJson(jsonText: string): ViaConfigDataWithExtensions {
  let root: Record<string, unknown>;
  try {
    root = JSON.parse(jsonText) as Record<string, unknown>;
  } catch {
    throw new Error('Invalid VIA backup JSON syntax.');
  }

  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw new Error('VIA backup JSON must be a JSON object.');
  }

  const keymap = root.keymap;
  if (!Array.isArray(keymap) || keymap.length === 0 || !Array.isArray(keymap[0])) {
    throw new Error(
      "Invalid VIA backup format: missing numeric 'keymap' layers. " +
        'usevia.app .layout.json files cannot be restored directly (non-standard keycode encoding).'
    );
  }

  for (const layerEl of keymap) {
    if (!Array.isArray(layerEl)) {
      throw new Error("Invalid VIA backup format: each layer in 'keymap' must be an array of integers.");
    }
    for (const keyEl of layerEl) {
      if (typeof keyEl !== 'number' || !Number.isInteger(keyEl)) {
        throw new Error(
          'Invalid VIA backup format: keymap entries must be 16-bit integer keycodes ' +
            '(usevia.app string keycodes are not supported).'
        );
      }
    }
  }

  const matrixRows =
    typeof root.matrix_rows === 'number' && root.matrix_rows > 0 ? root.matrix_rows : 8;
  const matrixCols =
    typeof root.matrix_cols === 'number' && root.matrix_cols > 0 ? root.matrix_cols : 16;
  const layers = typeof root.layers === 'number' && root.layers > 0 ? root.layers : keymap.length;

  const parsed: ViaConfigDataWithExtensions = {
    ...(typeof root.protocol_version === 'number' ? { protocol_version: root.protocol_version } : {}),
    layers,
    keymap: keymap as number[][],
    rgb:
      root.rgb && typeof root.rgb === 'object' && !Array.isArray(root.rgb)
        ? (root.rgb as Record<string, number[]>)
        : {},
    matrix_rows: matrixRows,
    matrix_cols: matrixCols,
  };

  if (Array.isArray(root.per_key_rgb)) {
    parsed.per_key_rgb = root.per_key_rgb as RgbColor[];
  }
  if (Array.isArray(root.macros)) {
    parsed.macros = root.macros as ViaConfigDataWithExtensions['macros'];
  }
  if (root.layout_options && typeof root.layout_options === 'object' && !Array.isArray(root.layout_options)) {
    parsed.layout_options = root.layout_options as Record<string, string | boolean>;
  }

  validateViaConfigData(parsed);
  return parsed;
}

export function exportViaConfigJson(
  config: ViaConfigDataWithExtensions,
  options: { includeExtensions?: boolean } = {}
): string {
  const payload = options.includeExtensions ? config : stripToCanonicalViaConfig(config);
  return JSON.stringify(payload, null, 2);
}

export async function computeCanonicalViaSha256(config: ViaConfigDataWithExtensions): Promise<string> {
  const canonical = JSON.stringify(stripToCanonicalViaConfig(config));
  const bytes = new TextEncoder().encode(canonical);

  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  // Fallback FNV-1a 64-bit hex for non-secure HTTP contexts without SubtleCrypto
  let h1 = 0xcbf29ce484222325n;
  for (const b of bytes) {
    h1 ^= BigInt(b);
    h1 = (h1 * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h1.toString(16).padStart(16, '0');
}

function makeDeviceKey(vendorId: number, productId: number): string {
  return `${vendorId.toString(16).padStart(4, '0')}:${productId.toString(16).padStart(4, '0')}`;
}

function generateId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

const DB_NAME = 'crush80-via-studio';
const DB_VERSION = 1;
const STORE_PROFILES = 'profiles';
const STORE_PRESETS = 'per_key_presets';
const STORE_DEVICES = 'device_definitions';

function openStudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROFILES)) {
        db.createObjectStore(STORE_PROFILES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PRESETS)) {
        db.createObjectStore(STORE_PRESETS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_DEVICES)) {
        db.createObjectStore(STORE_DEVICES, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB.'));
  });
}

function idbReq<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

export class IndexedDbProfileRepository implements IProfileRepository {
  public async listProfiles(): Promise<ViaBackupRecord[]> {
    const db = await openStudioDb();
    try {
      const tx = db.transaction(STORE_PROFILES, 'readonly');
      const items = await idbReq<ViaBackupRecord[]>(tx.objectStore(STORE_PROFILES).getAll());
      return items.sort((a, b) => b.createdAtUtc.localeCompare(a.createdAtUtc));
    } finally {
      db.close();
    }
  }

  public async getProfile(id: string): Promise<ViaBackupRecord | null> {
    const db = await openStudioDb();
    try {
      const tx = db.transaction(STORE_PROFILES, 'readonly');
      const item = await idbReq<ViaBackupRecord | undefined>(tx.objectStore(STORE_PROFILES).get(id));
      return item ?? null;
    } finally {
      db.close();
    }
  }

  public async saveProfile(input: SaveProfileInput): Promise<ViaBackupRecord> {
    validateViaConfigData(input.payload);
    const createdAtUtc = new Date().toISOString();
    const sha256 = await computeCanonicalViaSha256(input.payload);
    const keyCount = input.payload.keymap.reduce((sum, l) => sum + l.length, 0);

    const record: ViaBackupRecord = {
      id: generateId(),
      name: input.name.trim() || `VIA Backup ${createdAtUtc.slice(0, 19).replace('T', ' ')}`,
      notes: input.notes?.trim() ?? '',
      source: input.source ?? 'manual',
      createdAtUtc,
      deviceName: input.deviceName?.trim() || 'Wobkey Crush 80',
      vendorId: input.vendorId ?? 0x320f,
      productId: input.productId ?? 0x5055,
      firmwareContext: input.firmwareContext?.trim() ?? '',
      protocolVersion: input.payload.protocol_version ?? null,
      layers: input.payload.layers,
      matrixRows: input.payload.matrix_rows,
      matrixCols: input.payload.matrix_cols,
      keyCount,
      sha256,
      rgbSummary: formatRgbSummary(input.payload.rgb),
      payload: input.payload,
    };

    const db = await openStudioDb();
    try {
      const tx = db.transaction(STORE_PROFILES, 'readwrite');
      await idbReq(tx.objectStore(STORE_PROFILES).put(record));
      return record;
    } finally {
      db.close();
    }
  }

  public async renameProfile(id: string, name: string, notes?: string): Promise<boolean> {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new Error('Profile name cannot be empty.');
    }
    const existing = await this.getProfile(id);
    if (!existing) return false;

    const updated: ViaBackupRecord = {
      ...existing,
      name: trimmed,
      notes: notes !== undefined ? notes.trim() : existing.notes,
    };

    const db = await openStudioDb();
    try {
      const tx = db.transaction(STORE_PROFILES, 'readwrite');
      await idbReq(tx.objectStore(STORE_PROFILES).put(updated));
      return true;
    } finally {
      db.close();
    }
  }

  public async deleteProfile(id: string): Promise<boolean> {
    const db = await openStudioDb();
    try {
      const tx = db.transaction(STORE_PROFILES, 'readwrite');
      await idbReq(tx.objectStore(STORE_PROFILES).delete(id));
      return true;
    } finally {
      db.close();
    }
  }

  public async listPerKeyPresets(): Promise<PerKeyPresetRecord[]> {
    const db = await openStudioDb();
    try {
      const tx = db.transaction(STORE_PRESETS, 'readonly');
      const items = await idbReq<PerKeyPresetRecord[]>(tx.objectStore(STORE_PRESETS).getAll());
      return items.sort((a, b) => b.createdAtUtc.localeCompare(a.createdAtUtc));
    } finally {
      db.close();
    }
  }

  public async savePerKeyPreset(name: string, colors: RgbColor[]): Promise<PerKeyPresetRecord> {
    const record: PerKeyPresetRecord = {
      id: generateId(),
      name: name.trim() || `Lighting Preset ${new Date().toLocaleTimeString()}`,
      createdAtUtc: new Date().toISOString(),
      colors: colors.map((c) => [c[0] & 0xff, c[1] & 0xff, c[2] & 0xff] as RgbColor),
    };
    const db = await openStudioDb();
    try {
      const tx = db.transaction(STORE_PRESETS, 'readwrite');
      await idbReq(tx.objectStore(STORE_PRESETS).put(record));
      return record;
    } finally {
      db.close();
    }
  }

  public async deletePerKeyPreset(id: string): Promise<boolean> {
    const db = await openStudioDb();
    try {
      const tx = db.transaction(STORE_PRESETS, 'readwrite');
      await idbReq(tx.objectStore(STORE_PRESETS).delete(id));
      return true;
    } finally {
      db.close();
    }
  }

  public async listDeviceDefinitions(): Promise<StoredDeviceDefinition[]> {
    const db = await openStudioDb();
    try {
      const tx = db.transaction(STORE_DEVICES, 'readonly');
      const items = await idbReq<StoredDeviceDefinition[]>(tx.objectStore(STORE_DEVICES).getAll());
      return items.sort((a, b) => a.name.localeCompare(b.name));
    } finally {
      db.close();
    }
  }

  public async getDeviceDefinition(vendorId: number, productId: number): Promise<StoredDeviceDefinition | null> {
    const key = makeDeviceKey(vendorId, productId);
    const db = await openStudioDb();
    try {
      const tx = db.transaction(STORE_DEVICES, 'readonly');
      const item = await idbReq<StoredDeviceDefinition | undefined>(tx.objectStore(STORE_DEVICES).get(key));
      return item ?? null;
    } finally {
      db.close();
    }
  }

  public async saveDeviceDefinition(
    def: Omit<StoredDeviceDefinition, 'key' | 'importedAtUtc'>
  ): Promise<StoredDeviceDefinition> {
    const record: StoredDeviceDefinition = {
      ...def,
      key: makeDeviceKey(def.vendorId, def.productId),
      importedAtUtc: new Date().toISOString(),
    };
    const db = await openStudioDb();
    try {
      const tx = db.transaction(STORE_DEVICES, 'readwrite');
      await idbReq(tx.objectStore(STORE_DEVICES).put(record));
      return record;
    } finally {
      db.close();
    }
  }

  public async deleteDeviceDefinition(key: string): Promise<boolean> {
    const db = await openStudioDb();
    try {
      const tx = db.transaction(STORE_DEVICES, 'readwrite');
      await idbReq(tx.objectStore(STORE_DEVICES).delete(key));
      return true;
    } finally {
      db.close();
    }
  }
}

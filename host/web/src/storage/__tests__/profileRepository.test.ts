import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  IndexedDbProfileRepository,
  exportViaConfigJson,
  validateAndParseViaConfigJson,
} from '../profileRepository';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');

describe('IndexedDbProfileRepository & ViaConfigData compatibility', () => {
  it('imports, validates, stores, renames, exports, and deletes profiles compatibly with via_config.json', async () => {
    const rawJson = fs.readFileSync(
      path.join(REPO_ROOT, 'hardware/layouts/via_config.json'),
      'utf8'
    );
    const parsed = validateAndParseViaConfigJson(rawJson);
    expect(parsed.layers).toBe(4);
    expect(parsed.matrix_rows).toBe(8);
    expect(parsed.matrix_cols).toBe(16);

    const repo = new IndexedDbProfileRepository();
    const saved = await repo.saveProfile({
      name: 'Pre-Flash Backup',
      notes: 'Clean baseline',
      source: 'pre-flash',
      payload: {
        ...parsed,
        per_key_rgb: Array.from({ length: 92 }, () => [10, 20, 30] as [number, number, number]),
      },
    });

    expect(saved.sha256).toBeTruthy();
    expect(saved.rgbSummary).toContain('Eff 6');

    const listed = await repo.listProfiles();
    expect(listed.some((p) => p.id === saved.id)).toBe(true);

    await repo.renameProfile(saved.id, 'Renamed Backup', 'Updated notes');
    const reloaded = await repo.getProfile(saved.id);
    expect(reloaded?.name).toBe('Renamed Backup');
    expect(reloaded?.notes).toBe('Updated notes');

    // Canonical export strips non-standard Studio extensions for via_backup.py & Crush80FirmwareInstaller
    const exportedJson = exportViaConfigJson(reloaded!.payload, { includeExtensions: false });
    const exportedObj = JSON.parse(exportedJson) as Record<string, unknown>;
    expect(exportedObj.per_key_rgb).toBeUndefined();
    expect(exportedObj.keymap).toEqual(parsed.keymap);

    await repo.deleteProfile(saved.id);
    expect(await repo.getProfile(saved.id)).toBeNull();
  });

  it('rejects incompatible usevia.app .layout.json string keycode files', () => {
    const useviaLayout = JSON.stringify({
      name: 'Crush 80',
      layers: [['KC_ESC', 'KC_F1']],
    });
    expect(() => validateAndParseViaConfigJson(useviaLayout)).toThrow(/usevia\.app/i);

    const stringKeymap = JSON.stringify({
      keymap: [['KC_ESC', 'KC_F1']],
    });
    expect(() => validateAndParseViaConfigJson(stringKeymap)).toThrow(/16-bit integer keycodes/i);
  });

  it('persists per-key presets and custom device definitions in IndexedDB', async () => {
    const repo = new IndexedDbProfileRepository();
    const preset = await repo.savePerKeyPreset(
      'Cyber Cyan',
      Array.from({ length: 92 }, () => [0, 255, 255] as [number, number, number])
    );
    const presets = await repo.listPerKeyPresets();
    expect(presets.some((p) => p.id === preset.id && p.colors[0][1] === 255)).toBe(true);
    await repo.deletePerKeyPreset(preset.id);

    const def = await repo.saveDeviceDefinition({
      name: 'Test Board',
      vendorId: 0x1111,
      productId: 0x2222,
      rawJson: '{"name":"Test Board"}',
    });
    expect(def.key).toBe('1111:2222');
    const fetched = await repo.getDeviceDefinition(0x1111, 0x2222);
    expect(fetched?.name).toBe('Test Board');
    await repo.deleteDeviceDefinition('1111:2222');
  });
});

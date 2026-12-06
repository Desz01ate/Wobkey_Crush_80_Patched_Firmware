import { CRUSH80_OEM_EFFECTS, CRUSH80_ZONES } from '../devices/crush80';
import {
  KeycodeCategory,
  buildPickerCatalog,
  describeKeycode,
  resolveKeycodeInput,
  searchKeycodes,
} from '../devices/keycodes';
import { ViaDeviceDefinition } from '../devices/types';
import { PKRG_LED_COUNT, createBlackFrame } from '../protocol/pkrgProtocol';
import {
  IViaTransport,
  MacroAction,
  OemRgbState,
  PkrgCapabilities,
  RgbColor,
  ViaCapabilities,
  ViaRestoreResult,
} from '../protocol/types';
import { ViaBackupRecord } from '../storage/profileRepository';
import { hexToRgb, qmkHsToRgb, rgbToHex, rgbToQmkHsv } from '../utils/color';
import { BridgeMethod } from './bridgeProtocol';

export interface DraftKeyEdit {
  layer: number;
  row: number;
  col: number;
  keycode: number;
}

export interface AppBridgeContext {
  connectionStatus: 'disconnected' | 'connecting' | 'connected';
  activeTab: string;
  transport: IViaTransport | null;
  deviceDef: ViaDeviceDefinition | null;
  capabilities: ViaCapabilities | null;
  draftKeymap: number[][];
  savedKeymap: number[][];
  draftMacros: MacroAction[][];
  savedMacros: MacroAction[][];
  keymapDiffs: Array<{ layer: number; row: number; col: number; oldCode: number; newCode: number }>;
  macrosDirty: boolean;
  dirtyCount: number;
  oemRgb: OemRgbState;
  lightingMode: 'oem' | 'per-key';
  pkrgCaps: PkrgCapabilities | null;
  pkrgEnabled: boolean;
  pkrgColors: RgbColor[];
  profiles: ViaBackupRecord[];
  allowLlmSave: boolean;

  applyDraftKeyBatch: (edits: DraftKeyEdit[]) => void;
  setDraftMacros: (macros: MacroAction[][]) => void;
  undo: () => void;
  discardDraft: () => void;
  selectOemEffect: (effectId: number) => Promise<void>;
  updateOemBrightness: (brightness: number) => void;
  updateOemSpeed: (speed: number) => void;
  updateOemColor: (hue: number, saturation: number) => void;
  saveOemLighting: () => Promise<boolean>;
  applyPerKeyFrame: (colors: RgbColor[]) => Promise<void>;
  saveProfileSnapshot: (name: string, notes: string, includePerKey: boolean) => Promise<ViaBackupRecord>;
  restoreProfileToKeyboard: (record: ViaBackupRecord) => Promise<ViaRestoreResult>;
  savePendingChangesToKeyboard: () => Promise<ViaRestoreResult>;
}

function requireConnectedDevice(ctx: AppBridgeContext): {
  deviceDef: ViaDeviceDefinition;
  capabilities: ViaCapabilities;
} {
  if (ctx.connectionStatus !== 'connected' || !ctx.deviceDef || !ctx.capabilities) {
    throw new Error(
      'No keyboard is connected in Crush80 Studio. Connect a keyboard in the browser tab first.'
    );
  }
  return { deviceDef: ctx.deviceDef, capabilities: ctx.capabilities };
}

function toHex16(code: number): string {
  return `0x${(code & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
}

export async function executeBridgeRequest(
  method: BridgeMethod,
  params: Record<string, unknown>,
  ctx: AppBridgeContext
): Promise<unknown> {
  switch (method) {
    case 'get_keyboard_status': {
      return {
        connectionStatus: ctx.connectionStatus,
        activeTab: ctx.activeTab,
        allowLlmSave: ctx.allowLlmSave,
        dirtyCount: ctx.dirtyCount,
        macrosDirty: ctx.macrosDirty,
        device: ctx.transport?.device ?? null,
        deviceDefinition: ctx.deviceDef
          ? {
              id: ctx.deviceDef.id,
              name: ctx.deviceDef.name,
              isCrush80: ctx.deviceDef.isCrush80,
              matrix: ctx.deviceDef.matrix,
              layerNames: ctx.deviceDef.layerNames,
              physicalKeyCount: ctx.deviceDef.keys.length,
            }
          : null,
        capabilities: ctx.capabilities,
      };
    }

    case 'get_keymap': {
      const { deviceDef, capabilities } = requireConnectedDevice(ctx);
      const requestedLayer = typeof params.layer === 'number' ? params.layer : undefined;
      const includeEmptyMatrix = Boolean(params.includeEmptyMatrix);

      if (
        requestedLayer !== undefined &&
        (requestedLayer < 0 || requestedLayer >= capabilities.layers)
      ) {
        throw new Error(`Invalid layer ${requestedLayer}. Valid layers: 0..${capabilities.layers - 1}.`);
      }

      const layerIndices =
        requestedLayer !== undefined
          ? [requestedLayer]
          : Array.from({ length: capabilities.layers }, (_, i) => i);

      const layers = layerIndices.map((l) => {
        const layerData = ctx.draftKeymap[l] ?? [];
        const savedLayerData = ctx.savedKeymap[l] ?? [];
        const keys = deviceDef.keys.map((k) => {
          const idx = k.row * deviceDef.matrix.cols + k.col;
          const code = layerData[idx] ?? 0;
          const savedCode = savedLayerData[idx] ?? 0;
          const desc = describeKeycode(code, deviceDef);
          return {
            id: k.id,
            row: k.row,
            col: k.col,
            zone: k.zone ?? null,
            ledIndices: k.ledIndices ?? [],
            keycode: code,
            hex: toHex16(code),
            qmkName: desc.qmkName,
            shortLabel: desc.shortLabel,
            friendlyName: desc.friendlyName,
            modified: code !== savedCode,
          };
        });

        const result: Record<string, unknown> = {
          layer: l,
          name: deviceDef.layerNames[l] ?? `Layer ${l}`,
          keys,
        };

        if (includeEmptyMatrix) {
          result.rawMatrix = layerData;
        }
        return result;
      });

      return {
        deviceName: deviceDef.name,
        matrix: deviceDef.matrix,
        layers,
      };
    }

    case 'lookup_keycodes': {
      const query = typeof params.query === 'string' ? params.query : '';
      const category = typeof params.category === 'string' ? (params.category as KeycodeCategory) : undefined;
      const limit = typeof params.limit === 'number' ? Math.max(1, Math.min(100, params.limit)) : 25;

      const catalog = buildPickerCatalog(
        ctx.deviceDef ?? undefined,
        ctx.capabilities?.layers ?? 4,
        ctx.capabilities?.macroCount ?? 16
      );
      const byCategory = category ? catalog.filter((c) => c.category === category) : catalog;
      const matches = searchKeycodes(byCategory, query);

      return {
        totalMatches: matches.length,
        items: matches.slice(0, limit).map((item) => ({
          code: item.code,
          hex: toHex16(item.code),
          qmkName: item.qmkName,
          shortLabel: item.shortLabel,
          friendlyName: item.friendlyName,
          category: item.category,
          description: item.description,
        })),
      };
    }

    case 'set_keys': {
      const { deviceDef, capabilities } = requireConnectedDevice(ctx);
      const rawEdits = params.edits;
      if (!Array.isArray(rawEdits) || rawEdits.length === 0) {
        throw new Error('edits must be a non-empty array of { layer, row, col, keycode }.');
      }

      const resolvedEdits: DraftKeyEdit[] = [];
      const summaries: Array<{
        layer: number;
        row: number;
        col: number;
        oldKeycode: number;
        newKeycode: number;
        newName: string;
      }> = [];

      for (const item of rawEdits) {
        if (!item || typeof item !== 'object') {
          throw new Error('Each edit must be an object.');
        }
        const rec = item as Record<string, unknown>;
        const layer = typeof rec.layer === 'number' ? rec.layer : 0;
        const row = rec.row;
        const col = rec.col;
        const rawKeycode = rec.keycode;

        if (!Number.isInteger(layer) || layer < 0 || layer >= capabilities.layers) {
          throw new Error(`Invalid layer ${String(layer)}. Valid layers: 0..${capabilities.layers - 1}.`);
        }
        if (
          typeof row !== 'number' ||
          !Number.isInteger(row) ||
          row < 0 ||
          row >= deviceDef.matrix.rows
        ) {
          throw new Error(`Invalid row ${String(row)}. Valid rows: 0..${deviceDef.matrix.rows - 1}.`);
        }
        if (
          typeof col !== 'number' ||
          !Number.isInteger(col) ||
          col < 0 ||
          col >= deviceDef.matrix.cols
        ) {
          throw new Error(`Invalid col ${String(col)}. Valid cols: 0..${deviceDef.matrix.cols - 1}.`);
        }

        if (typeof rawKeycode !== 'number' && typeof rawKeycode !== 'string') {
          throw new Error('keycode must be a 16-bit integer or string key name.');
        }
        const resolved = resolveKeycodeInput(rawKeycode, deviceDef);
        if (resolved === null) {
          throw new Error(
            `Could not resolve keycode "${String(rawKeycode)}". Call lookup_keycodes to find valid QMK names or hex codes.`
          );
        }

        const idx = row * deviceDef.matrix.cols + col;
        const oldCode = ctx.draftKeymap[layer]?.[idx] ?? 0;
        const desc = describeKeycode(resolved, deviceDef);

        resolvedEdits.push({ layer, row, col, keycode: resolved });
        summaries.push({
          layer,
          row,
          col,
          oldKeycode: oldCode,
          newKeycode: resolved,
          newName: desc.friendlyName,
        });
      }

      ctx.applyDraftKeyBatch(resolvedEdits);

      return {
        staged: true,
        appliedCount: resolvedEdits.length,
        edits: summaries,
        message: 'Key edits staged in Crush80 Studio draft. Review in UI and save to commit to flash.',
      };
    }

    case 'swap_keys': {
      const { deviceDef, capabilities } = requireConnectedDevice(ctx);
      const layer = typeof params.layer === 'number' ? params.layer : 0;
      const keyA = params.keyA as { row?: number; col?: number } | undefined;
      const keyB = params.keyB as { row?: number; col?: number } | undefined;

      if (!Number.isInteger(layer) || layer < 0 || layer >= capabilities.layers) {
        throw new Error(`Invalid layer ${layer}.`);
      }
      if (
        !keyA ||
        !keyB ||
        typeof keyA.row !== 'number' ||
        typeof keyA.col !== 'number' ||
        typeof keyB.row !== 'number' ||
        typeof keyB.col !== 'number'
      ) {
        throw new Error('keyA and keyB must each specify { row, col }.');
      }

      for (const [label, k] of [
        ['keyA', keyA],
        ['keyB', keyB],
      ] as const) {
        if (
          !Number.isInteger(k.row) ||
          k.row! < 0 ||
          k.row! >= deviceDef.matrix.rows ||
          !Number.isInteger(k.col) ||
          k.col! < 0 ||
          k.col! >= deviceDef.matrix.cols
        ) {
          throw new Error(`${label} (${k.row}, ${k.col}) is outside matrix bounds.`);
        }
      }

      const cols = deviceDef.matrix.cols;
      const codeA = ctx.draftKeymap[layer]?.[keyA.row! * cols + keyA.col!] ?? 0;
      const codeB = ctx.draftKeymap[layer]?.[keyB.row! * cols + keyB.col!] ?? 0;

      ctx.applyDraftKeyBatch([
        { layer, row: keyA.row!, col: keyA.col!, keycode: codeB },
        { layer, row: keyB.row!, col: keyB.col!, keycode: codeA },
      ]);

      return {
        staged: true,
        layer,
        swapped: [
          {
            row: keyA.row,
            col: keyA.col,
            from: describeKeycode(codeA, deviceDef).friendlyName,
            to: describeKeycode(codeB, deviceDef).friendlyName,
          },
          {
            row: keyB.row,
            col: keyB.col,
            from: describeKeycode(codeB, deviceDef).friendlyName,
            to: describeKeycode(codeA, deviceDef).friendlyName,
          },
        ],
      };
    }

    case 'get_pending_changes': {
      const diffs = ctx.keymapDiffs.map((d) => ({
        ...d,
        oldName: describeKeycode(d.oldCode, ctx.deviceDef ?? undefined).friendlyName,
        newName: describeKeycode(d.newCode, ctx.deviceDef ?? undefined).friendlyName,
      }));
      return {
        dirtyCount: ctx.dirtyCount,
        macrosDirty: ctx.macrosDirty,
        allowLlmSave: ctx.allowLlmSave,
        keymapDiffs: diffs,
      };
    }

    case 'undo_changes': {
      if (params.discardAll) {
        ctx.discardDraft();
        return { discardedAll: true, message: 'All unsaved draft changes discarded.' };
      }
      const steps = typeof params.steps === 'number' ? Math.max(1, Math.min(20, Math.floor(params.steps))) : 1;
      for (let i = 0; i < steps; i++) {
        ctx.undo();
      }
      return { undoneSteps: steps };
    }

    case 'get_lighting': {
      requireConnectedDevice(ctx);
      const effectDef =
        CRUSH80_OEM_EFFECTS.find((e) => e.id === ctx.oemRgb.effect) ?? CRUSH80_OEM_EFFECTS[0];
      const includeAllLeds = Boolean(params.includeAllLeds);
      const leds = ctx.pkrgColors
        .map((rgb, index) => ({ index, rgb, hex: rgbToHex(rgb) }))
        .filter((entry) => includeAllLeds || entry.rgb[0] > 0 || entry.rgb[1] > 0 || entry.rgb[2] > 0);

      return {
        lightingMode: ctx.lightingMode,
        oemRgb: {
          ...ctx.oemRgb,
          effectName: effectDef.label,
          effectCode: effectDef.name,
          colorHex: rgbToHex(qmkHsToRgb(ctx.oemRgb.hue, ctx.oemRgb.saturation)),
        },
        availableEffects: CRUSH80_OEM_EFFECTS.map((e) => ({
          id: e.id,
          label: e.label,
          code: e.name,
        })),
        pkrgCaps: ctx.pkrgCaps,
        pkrgEnabled: ctx.pkrgEnabled,
        nonBlackLedCount: ctx.pkrgColors.filter((c) => c[0] > 0 || c[1] > 0 || c[2] > 0).length,
        leds,
      };
    }

    case 'set_oem_lighting': {
      const { deviceDef } = requireConnectedDevice(ctx);
      if (!deviceDef.isCrush80) {
        throw new Error('set_oem_lighting currently targets Crush 80 Channel 3 lighting.');
      }

      if (params.effect !== undefined) {
        let effectId: number | undefined;
        if (typeof params.effect === 'number') {
          effectId = params.effect;
        } else if (typeof params.effect === 'string') {
          const q = params.effect.trim().toLowerCase();
          const found = CRUSH80_OEM_EFFECTS.find(
            (e) =>
              e.label.toLowerCase() === q ||
              e.name.toLowerCase() === q ||
              String(e.id) === q
          );
          effectId = found?.id;
        }
        if (effectId === undefined || effectId < 0 || effectId > 18) {
          throw new Error(`Invalid effect "${String(params.effect)}". Valid IDs: 0..18.`);
        }
        await ctx.selectOemEffect(effectId);
      }

      if (typeof params.brightness === 'number') {
        const b = Math.max(0, Math.min(9, Math.round(params.brightness)));
        ctx.updateOemBrightness(b);
      }
      if (typeof params.speed === 'number') {
        const s = Math.max(0, Math.min(4, Math.round(params.speed)));
        ctx.updateOemSpeed(s);
      }

      if (typeof params.colorHex === 'string') {
        const [h, s] = rgbToQmkHsv(hexToRgb(params.colorHex));
        ctx.updateOemColor(h, s);
      } else if (typeof params.hue === 'number' || typeof params.saturation === 'number') {
        const h =
          typeof params.hue === 'number'
            ? Math.max(0, Math.min(255, Math.round(params.hue)))
            : ctx.oemRgb.hue;
        const s =
          typeof params.saturation === 'number'
            ? Math.max(0, Math.min(255, Math.round(params.saturation)))
            : ctx.oemRgb.saturation;
        ctx.updateOemColor(h, s);
      }

      let savedToFlash = false;
      let blockedBySafetyPolicy = false;
      if (params.saveToFlash) {
        if (!ctx.allowLlmSave) {
          blockedBySafetyPolicy = true;
        } else {
          savedToFlash = await ctx.saveOemLighting();
        }
      }

      return {
        previewApplied: true,
        savedToFlash,
        blockedBySafetyPolicy,
        message: blockedBySafetyPolicy
          ? 'Live OEM lighting applied in RAM, but flash save was blocked because "Allow LLM to Save to Keyboard Flash" is disabled.'
          : 'OEM lighting applied.',
      };
    }

    case 'set_per_key_rgb': {
      const { deviceDef } = requireConnectedDevice(ctx);
      if (!ctx.pkrgCaps) {
        throw new Error(
          'PKRG v2 per-key firmware was not detected on this keyboard. Use set_oem_lighting instead.'
        );
      }

      let nextColors: RgbColor[] = params.clear
        ? createBlackFrame(PKRG_LED_COUNT)
        : ctx.pkrgColors.map((c) => [...c] as RgbColor);

      if (typeof params.fillHex === 'string') {
        const fill = hexToRgb(params.fillHex);
        nextColors = Array.from({ length: PKRG_LED_COUNT }, () => [...fill] as RgbColor);
      }

      if (params.zones && typeof params.zones === 'object') {
        for (const [zoneName, hex] of Object.entries(params.zones as Record<string, unknown>)) {
          if (typeof hex !== 'string') continue;
          const rgb = hexToRgb(hex);
          for (const k of deviceDef.keys) {
            const coord = `${k.row},${k.col}`;
            const matches =
              zoneName === 'wasd'
                ? (CRUSH80_ZONES.wasd as readonly string[]).includes(coord)
                : zoneName === 'arrows'
                  ? (CRUSH80_ZONES.arrows as readonly string[]).includes(coord)
                  : k.zone === zoneName;
            if (matches && k.ledIndices) {
              for (const ledIdx of k.ledIndices) {
                if (ledIdx >= 0 && ledIdx < PKRG_LED_COUNT) {
                  nextColors[ledIdx] = [...rgb];
                }
              }
            }
          }
        }
      }

      if (Array.isArray(params.keys)) {
        for (const entry of params.keys) {
          if (!entry || typeof entry !== 'object') continue;
          const { row, col, colorHex } = entry as { row?: number; col?: number; colorHex?: string };
          if (typeof row !== 'number' || typeof col !== 'number' || typeof colorHex !== 'string') {
            continue;
          }
          const rgb = hexToRgb(colorHex);
          const physKey = deviceDef.keys.find((k) => k.row === row && k.col === col);
          if (!physKey?.ledIndices?.length) {
            throw new Error(`No LED mapping found for key (${row}, ${col}).`);
          }
          for (const ledIdx of physKey.ledIndices) {
            if (ledIdx >= 0 && ledIdx < PKRG_LED_COUNT) {
              nextColors[ledIdx] = [...rgb];
            }
          }
        }
      }

      if (Array.isArray(params.leds)) {
        for (const entry of params.leds) {
          if (!entry || typeof entry !== 'object') continue;
          const { index, colorHex } = entry as { index?: number; colorHex?: string };
          if (
            typeof index !== 'number' ||
            index < 0 ||
            index >= PKRG_LED_COUNT ||
            typeof colorHex !== 'string'
          ) {
            throw new Error(`Invalid LED entry: ${JSON.stringify(entry)}`);
          }
          nextColors[index] = hexToRgb(colorHex);
        }
      }

      await ctx.applyPerKeyFrame(nextColors);

      return {
        applied: true,
        streamingMode: ctx.pkrgCaps.streamingSupported ? 'wired-stream' : 'wireless-chunked',
        nonBlackLedCount: nextColors.filter((c) => c[0] > 0 || c[1] > 0 || c[2] > 0).length,
      };
    }

    case 'get_macros': {
      const { deviceDef, capabilities } = requireConnectedDevice(ctx);
      return {
        macroCount: capabilities.macroCount,
        macroBufferSize: capabilities.macroBufferSize,
        macrosDirty: ctx.macrosDirty,
        macros: ctx.draftMacros.map((actions, index) => ({
          index,
          keycodeName: `M${index}`,
          actions: actions.map((a) =>
            a.type === 'tap' || a.type === 'down' || a.type === 'up'
              ? { ...a, keyName: describeKeycode(a.keycode, deviceDef).friendlyName }
              : a
          ),
        })),
      };
    }

    case 'set_macro': {
      const { deviceDef, capabilities } = requireConnectedDevice(ctx);
      const index = params.index;
      const rawActions = params.actions;
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= capabilities.macroCount) {
        throw new Error(`Invalid macro index ${String(index)}. Valid: 0..${Math.max(0, capabilities.macroCount - 1)}.`);
      }
      if (!Array.isArray(rawActions)) {
        throw new Error('actions must be an array.');
      }

      const parsedActions: MacroAction[] = rawActions.map((raw) => {
        if (!raw || typeof raw !== 'object') {
          throw new Error('Each macro action must be an object.');
        }
        const a = raw as Record<string, unknown>;
        if (a.type === 'text') {
          return { type: 'text', text: String(a.text ?? '') };
        }
        if (a.type === 'delay') {
          const ms = Number(a.ms ?? 0);
          if (!Number.isFinite(ms) || ms < 0) throw new Error('Invalid delay ms.');
          return { type: 'delay', ms: Math.round(ms) };
        }
        if (a.type === 'tap' || a.type === 'down' || a.type === 'up') {
          const rawKey = a.keycode;
          if (typeof rawKey !== 'number' && typeof rawKey !== 'string') {
            throw new Error(`Macro ${a.type} requires keycode.`);
          }
          const kc = resolveKeycodeInput(rawKey, deviceDef);
          if (kc === null || kc > 0xff) {
            throw new Error(`Macro ${a.type} requires a basic 8-bit keycode, got "${String(rawKey)}".`);
          }
          return { type: a.type, keycode: kc };
        }
        throw new Error(`Unsupported macro action type: ${String(a.type)}`);
      });

      const nextMacros = ctx.draftMacros.map((m, idx) => (idx === index ? parsedActions : m));
      while (nextMacros.length < capabilities.macroCount) {
        nextMacros.push([]);
      }
      nextMacros[index] = parsedActions;
      ctx.setDraftMacros(nextMacros);

      return {
        staged: true,
        index,
        actionCount: parsedActions.length,
        message: `Macro M${index} staged in draft. Save changes to write to keyboard flash.`,
      };
    }

    case 'list_profiles': {
      return {
        count: ctx.profiles.length,
        profiles: ctx.profiles.map((p) => ({
          id: p.id,
          name: p.name,
          notes: p.notes,
          source: p.source,
          createdAtUtc: p.createdAtUtc,
          deviceName: p.deviceName,
          layers: p.layers,
          keyCount: p.keyCount,
          rgbSummary: p.rgbSummary,
          hasPerKeyRgb: Boolean(p.payload.per_key_rgb),
          sha256: p.sha256,
        })),
      };
    }

    case 'save_profile_snapshot': {
      requireConnectedDevice(ctx);
      const name = typeof params.name === 'string' && params.name.trim()
        ? params.name.trim()
        : `LLM Snapshot ${new Date().toLocaleTimeString()}`;
      const notes = typeof params.notes === 'string' ? params.notes : 'Saved via MCP';
      const includePerKey = params.includePerKeyRgb !== false;

      const record = await ctx.saveProfileSnapshot(name, notes, includePerKey);
      return {
        saved: true,
        id: record.id,
        name: record.name,
        sha256: record.sha256,
      };
    }

    case 'restore_profile': {
      requireConnectedDevice(ctx);
      const profileId = typeof params.profileId === 'string' ? params.profileId : '';
      const target = ctx.profiles.find((p) => p.id === profileId || p.name === profileId);
      if (!target) {
        throw new Error(`Profile "${profileId}" not found. Call list_profiles to see available IDs.`);
      }

      if (!ctx.allowLlmSave) {
        return {
          committed: false,
          blockedBySafetyPolicy: true,
          profileId: target.id,
          profileName: target.name,
          message:
            'Flash restore blocked by safety policy. Ask the user to enable "Allow LLM to Save to Keyboard Flash" in Crush80 Studio MCP settings, or restore the profile manually in the Profiles tab.',
        };
      }

      const result = await ctx.restoreProfileToKeyboard(target);
      return {
        committed: result.success,
        blockedBySafetyPolicy: false,
        result,
      };
    }

    case 'save_changes_to_keyboard': {
      requireConnectedDevice(ctx);
      if (!ctx.allowLlmSave) {
        return {
          committed: false,
          blockedBySafetyPolicy: true,
          dirtyCount: ctx.dirtyCount,
          message:
            'Flash save blocked by safety policy. Changes remain staged in Crush80 Studio — ask the user to click "Save" in the top bar or enable "Allow LLM to Save to Keyboard Flash" in MCP settings.',
        };
      }

      const result = await ctx.savePendingChangesToKeyboard();
      return {
        committed: result.success,
        blockedBySafetyPolicy: false,
        result,
      };
    }

    default:
      throw new Error(`Unknown bridge method: ${String(method)}`);
  }
}

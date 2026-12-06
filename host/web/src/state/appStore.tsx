import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  IViaTransport,
  MacroAction,
  OemRgbState,
  PkrgCapabilities,
  RgbColor,
  ViaCapabilities,
  ViaConfigDataWithExtensions,
  ViaOperationProgress,
  ViaRestoreResult,
} from '../protocol/types';
import {
  CRUSH80_RGB_CHANNEL,
  CRUSH80_RGB_VALUE_IDS,
  VIA_FALLBACK_LAYER_COUNT,
  ViaClient,
  decodeMacroBuffer,
  encodeMacroBuffer,
} from '../protocol/viaProtocol';
import { PKRG_LED_COUNT, PkrgClient, createBlackFrame } from '../protocol/pkrgProtocol';
import { WebHidViaTransport, requestViaHidDevice } from '../protocol/webhidTransport';
import { createCrush80DeviceDefinition } from '../devices/crush80';
import { parseViaDeviceJson } from '../devices/viaJsonParser';
import {
  Crush80LayoutOptions,
  DEFAULT_CRUSH80_LAYOUT_OPTIONS,
  ViaDeviceDefinition,
} from '../devices/types';
import {
  IProfileRepository,
  IndexedDbProfileRepository,
  PerKeyPresetRecord,
  StoredDeviceDefinition,
  ViaBackupRecord,
  validateAndParseViaConfigJson,
} from '../storage/profileRepository';
import { McpActivityEntry, BridgeMethod } from '../mcp/bridgeProtocol';
import { AppBridgeContext, DraftKeyEdit, executeBridgeRequest } from '../mcp/mcpHandler';
import { BridgeConnectionStatus, McpBridgeClient } from '../mcp/mcpBridgeClient';

export type ActiveTab = 'keymap' | 'lighting' | 'macros' | 'profiles' | 'tester';
export type ThemeMode = 'dark' | 'light';
export type LightingMode = 'oem' | 'per-key';

export interface KeymapDiffItem {
  layer: number;
  row: number;
  col: number;
  oldCode: number;
  newCode: number;
}

interface DraftSnapshot {
  keymap: number[][];
  macros: MacroAction[][];
}

export interface ConnectOptions {
  writeDelayMs?: number;
  saveDelayMs?: number;
  retryBaseDelayMs?: number;
}

export interface AppContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;

  connectionStatus: 'disconnected' | 'connecting' | 'connected';
  connectionError: string | null;
  transport: IViaTransport | null;
  viaClient: ViaClient | null;
  deviceDef: ViaDeviceDefinition | null;
  capabilities: ViaCapabilities | null;
  needsDeviceJson: boolean;

  crush80Layout: Crush80LayoutOptions;
  setCrush80Layout: (next: Crush80LayoutOptions) => void;

  activeLayer: number;
  setActiveLayer: (layer: number) => void;
  selectedKeyId: string | null;
  setSelectedKeyId: (id: string | null) => void;

  savedKeymap: number[][];
  draftKeymap: number[][];
  savedMacros: MacroAction[][];
  draftMacros: MacroAction[][];
  keymapDiffs: KeymapDiffItem[];
  macrosDirty: boolean;
  dirtyCount: number;
  canUndo: boolean;
  canRedo: boolean;
  setDraftKey: (layer: number, row: number, col: number, keycode: number) => void;
  applyDraftKeyBatch: (edits: DraftKeyEdit[]) => void;
  setDraftMacros: (macros: MacroAction[][]) => void;
  undo: () => void;
  redo: () => void;
  discardDraft: () => void;

  oemRgb: OemRgbState;
  genericMenuValues: Record<string, number>;
  lightingMode: LightingMode;
  pkrgCaps: PkrgCapabilities | null;
  pkrgEnabled: boolean;
  pkrgColors: RgbColor[];
  selectOemEffect: (effectId: number) => Promise<void>;
  selectPerKeyMode: () => Promise<void>;
  updateOemBrightness: (brightness: number) => void;
  updateOemSpeed: (speed: number) => void;
  updateOemColor: (hue: number, saturation: number) => void;
  updateGenericMenuValue: (controlId: string, channel: number, valueId: number, values: number[]) => Promise<void>;
  saveOemLighting: () => Promise<boolean>;
  updatePerKeyLeds: (indices: number[], color: RgbColor) => void;
  applyPerKeyFrame: (colors: RgbColor[]) => Promise<void>;

  profiles: ViaBackupRecord[];
  perKeyPresets: PerKeyPresetRecord[];
  storedDevices: StoredDeviceDefinition[];
  refreshStorage: () => Promise<void>;
  saveProfileSnapshot: (name: string, notes: string, includePerKey: boolean) => Promise<ViaBackupRecord>;
  restoreProfileToKeyboard: (record: ViaBackupRecord) => Promise<ViaRestoreResult>;
  deleteProfile: (id: string) => Promise<void>;
  renameProfile: (id: string, name: string, notes?: string) => Promise<void>;
  importProfileJson: (jsonText: string, name?: string) => Promise<ViaBackupRecord>;
  savePerKeyPreset: (name: string) => Promise<void>;
  deletePerKeyPreset: (id: string) => Promise<void>;
  importDeviceDefinitionJson: (jsonText: string) => Promise<ViaDeviceDefinition>;
  deleteDeviceDefinition: (key: string) => Promise<void>;

  saveProgress: ViaOperationProgress | null;
  lastSaveResult: ViaRestoreResult | null;
  clearLastSaveResult: () => void;
  savePendingChangesToKeyboard: () => Promise<ViaRestoreResult>;

  connectWebHid: () => Promise<void>;
  connectWithTransport: (transport: IViaTransport, options?: ConnectOptions) => Promise<void>;
  disconnect: () => Promise<void>;

  mcpEnabled: boolean;
  setMcpEnabled: (enabled: boolean) => void;
  mcpBridgeUrl: string;
  setMcpBridgeUrl: (url: string) => void;
  mcpBridgeToken: string;
  setMcpBridgeToken: (token: string) => void;
  mcpStatus: BridgeConnectionStatus;
  mcpError: string | null;
  allowLlmSave: boolean;
  setAllowLlmSave: (allow: boolean) => void;
  mcpActivity: McpActivityEntry[];
  clearMcpActivity: () => void;
  executeMcpTool: (method: BridgeMethod, params?: Record<string, unknown>) => Promise<unknown>;
}

const AppContext = createContext<AppContextValue | null>(null);

const THEME_STORAGE_KEY = 'crush80_studio_theme';
const LAYOUT_STORAGE_KEY = 'crush80_studio_layout_options';
const MCP_ENABLED_KEY = 'crush80_studio_mcp_enabled';
const MCP_URL_KEY = 'crush80_studio_mcp_url';
const MCP_TOKEN_KEY = 'crush80_studio_mcp_token';
const DEFAULT_MCP_URL = 'ws://127.0.0.1:18080';

function loadInitialMcpToken(): string {
  try {
    return sessionStorage.getItem(MCP_TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

function loadInitialMcpEnabled(): boolean {
  try {
    return localStorage.getItem(MCP_ENABLED_KEY) === 'true';
  } catch {
    return false;
  }
}

function loadInitialMcpUrl(): string {
  try {
    return localStorage.getItem(MCP_URL_KEY) || DEFAULT_MCP_URL;
  } catch {
    return DEFAULT_MCP_URL;
  }
}

function loadInitialTheme(): ThemeMode {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    if (val === 'light' || val === 'dark') return val;
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

function loadInitialCrush80Layout(): Crush80LayoutOptions {
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_CRUSH80_LAYOUT_OPTIONS, ...JSON.parse(raw) };
    }
  } catch {
    // ignore
  }
  return DEFAULT_CRUSH80_LAYOUT_OPTIONS;
}

function cloneKeymap(km: number[][]): number[][] {
  return km.map((layer) => [...layer]);
}

function cloneMacros(macros: MacroAction[][]): MacroAction[][] {
  return macros.map((m) => m.map((a) => ({ ...a })));
}

export interface AppProviderProps {
  children: React.ReactNode;
  repository?: IProfileRepository;
}

export const AppProvider: React.FC<AppProviderProps> = ({ children, repository }) => {
  const repo = useMemo(() => repository ?? new IndexedDbProfileRepository(), [repository]);

  const [theme, setTheme] = useState<ThemeMode>(loadInitialTheme);
  const [activeTab, setActiveTab] = useState<ActiveTab>('keymap');
  const [connectionStatus, setConnectionStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [connectionError, setConnectionError] = useState<string | null>(null);

  const [transport, setTransport] = useState<IViaTransport | null>(null);
  const [viaClient, setViaClient] = useState<ViaClient | null>(null);
  const [pkrgClient, setPkrgClient] = useState<PkrgClient | null>(null);
  const [deviceDef, setDeviceDef] = useState<ViaDeviceDefinition | null>(null);
  const [capabilities, setCapabilities] = useState<ViaCapabilities | null>(null);
  const [needsDeviceJson, setNeedsDeviceJson] = useState(false);

  const [crush80Layout, setCrush80LayoutState] = useState<Crush80LayoutOptions>(loadInitialCrush80Layout);
  const [activeLayer, setActiveLayer] = useState(0);
  const [selectedKeyId, setSelectedKeyId] = useState<string | null>(null);

  const [savedKeymap, setSavedKeymap] = useState<number[][]>([]);
  const [draftKeymap, setDraftKeymap] = useState<number[][]>([]);
  const [savedMacros, setSavedMacros] = useState<MacroAction[][]>([]);
  const [draftMacros, setDraftMacrosState] = useState<MacroAction[][]>([]);
  const [past, setPast] = useState<DraftSnapshot[]>([]);
  const [future, setFuture] = useState<DraftSnapshot[]>([]);

  const [oemRgb, setOemRgb] = useState<OemRgbState>({
    brightness: 9,
    effect: 6,
    speed: 2,
    hue: 180,
    saturation: 255,
  });
  const [genericMenuValues, setGenericMenuValues] = useState<Record<string, number>>({});
  const [lightingMode, setLightingMode] = useState<LightingMode>('oem');
  const [pkrgCaps, setPkrgCaps] = useState<PkrgCapabilities | null>(null);
  const [pkrgEnabled, setPkrgEnabled] = useState(false);
  const [pkrgColors, setPkrgColors] = useState<RgbColor[]>(() => createBlackFrame());

  const [profiles, setProfiles] = useState<ViaBackupRecord[]>([]);
  const [perKeyPresets, setPerKeyPresets] = useState<PerKeyPresetRecord[]>([]);
  const [storedDevices, setStoredDevices] = useState<StoredDeviceDefinition[]>([]);

  const [saveProgress, setSaveProgress] = useState<ViaOperationProgress | null>(null);
  const [lastSaveResult, setLastSaveResult] = useState<ViaRestoreResult | null>(null);

  const [mcpEnabled, setMcpEnabledState] = useState<boolean>(loadInitialMcpEnabled);
  const [mcpBridgeUrl, setMcpBridgeUrlState] = useState<string>(loadInitialMcpUrl);
  const [mcpBridgeToken, setMcpBridgeTokenState] = useState<string>(loadInitialMcpToken);
  const [mcpStatus, setMcpStatus] = useState<BridgeConnectionStatus>('off');
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [allowLlmSave, setAllowLlmSave] = useState<boolean>(false);
  const [mcpActivity, setMcpActivity] = useState<McpActivityEntry[]>([]);

  const oemDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const perKeyPendingRef = useRef<RgbColor[] | null>(null);
  const perKeyFlushingRef = useRef(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const refreshStorage = useCallback(async () => {
    const [p, presets, defs] = await Promise.all([
      repo.listProfiles(),
      repo.listPerKeyPresets(),
      repo.listDeviceDefinitions(),
    ]);
    setProfiles(p);
    setPerKeyPresets(presets);
    setStoredDevices(defs);
  }, [repo]);

  useEffect(() => {
    void refreshStorage();
  }, [refreshStorage]);

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  }, []);

  const setCrush80Layout = useCallback((next: Crush80LayoutOptions) => {
    setCrush80LayoutState(next);
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    setDeviceDef((prev) => {
      if (!prev || !prev.isCrush80) return prev;
      return createCrush80DeviceDefinition(next, prev.productId);
    });
  }, []);

  const connectWithTransport = useCallback(
    async (nextTransport: IViaTransport, options: ConnectOptions = {}) => {
      setConnectionStatus('connecting');
      setConnectionError(null);
      setNeedsDeviceJson(false);

      try {
        const client = new ViaClient(nextTransport, {
          writeDelayMs: options.writeDelayMs,
          saveDelayMs: options.saveDelayMs,
          retryBaseDelayMs: options.retryBaseDelayMs,
        });
        const pkrg = new PkrgClient(nextTransport);

        const protocolVersion = (await client.getProtocolVersion()) ?? 11;
        const layers = (await client.getLayerCount()) ?? VIA_FALLBACK_LAYER_COUNT;

        let resolvedDef: ViaDeviceDefinition | null = null;
        if (nextTransport.device.isCrush80) {
          resolvedDef = createCrush80DeviceDefinition(crush80Layout, nextTransport.device.productId);
        } else {
          const stored = await repo.getDeviceDefinition(
            nextTransport.device.vendorId,
            nextTransport.device.productId
          );
          if (stored) {
            resolvedDef = parseViaDeviceJson(stored.rawJson, protocolVersion);
          } else {
            setNeedsDeviceJson(true);
          }
        }

        const rows = resolvedDef?.matrix.rows ?? 8;
        const cols = resolvedDef?.matrix.cols ?? 16;

        const keymap = await client.readKeymap(layers, rows, cols);
        const macroCount = await client.getMacroCount();
        const macroBufferSize = macroCount > 0 ? await client.getMacroBufferSize() : 0;
        let macros: MacroAction[][] = [];
        if (macroCount > 0 && macroBufferSize > 0) {
          const rawMacroBuf = await client.readMacroBuffer(macroBufferSize);
          macros = decodeMacroBuffer(rawMacroBuf, macroCount);
        }

        let probedPkrg: PkrgCapabilities | null = null;
        let initialPkrgColors = createBlackFrame(PKRG_LED_COUNT);
        let initialOemRgb: OemRgbState = {
          brightness: 9,
          effect: 6,
          speed: 2,
          hue: 180,
          saturation: 255,
        };

        if (nextTransport.device.isCrush80) {
          const { state } = await client.readCrush80OemRgb();
          initialOemRgb = state;

          probedPkrg = await pkrg.probeCapabilities(
            nextTransport.device.transportKind === 'wireless'
          );
          if (probedPkrg) {
            initialPkrgColors = await pkrg.readAllRgb();
          }
        } else if (resolvedDef?.menus?.length) {
          const menuVals: Record<string, number> = {};
          for (const sec of resolvedDef.menus) {
            for (const grp of sec.content) {
              for (const ctrl of grp.content) {
                const [id, ch, valId] = ctrl.content;
                const vals = await client.getCustomValue(ch, valId);
                if (vals && vals.length > 0) {
                  menuVals[id] = vals[0];
                }
              }
            }
          }
          setGenericMenuValues(menuVals);
        }

        setTransport(nextTransport);
        setViaClient(client);
        setPkrgClient(pkrg);
        setDeviceDef(resolvedDef);
        setCapabilities({
          protocolVersion,
          layers,
          macroCount,
          macroBufferSize,
          pkrg: probedPkrg,
        });

        setSavedKeymap(cloneKeymap(keymap));
        setDraftKeymap(cloneKeymap(keymap));
        setSavedMacros(cloneMacros(macros));
        setDraftMacrosState(cloneMacros(macros));
        setPast([]);
        setFuture([]);
        setActiveLayer(0);
        setSelectedKeyId(resolvedDef?.keys[0]?.id ?? null);

        setOemRgb(initialOemRgb);
        setPkrgCaps(probedPkrg);
        setPkrgEnabled(probedPkrg?.enabled ?? false);
        setPkrgColors(initialPkrgColors);
        setLightingMode(probedPkrg?.enabled ? 'per-key' : 'oem');

        setConnectionStatus('connected');
        setActiveTab('keymap');
      } catch (err) {
        setConnectionStatus('disconnected');
        setConnectionError(err instanceof Error ? err.message : 'Failed to connect to VIA device.');
      }
    },
    [crush80Layout, repo]
  );

  const connectWebHid = useCallback(async () => {
    setConnectionError(null);
    try {
      const hidDevice = await requestViaHidDevice();
      if (!hidDevice) return;
      const webTransport = await WebHidViaTransport.open(hidDevice);
      await connectWithTransport(webTransport);
    } catch (err) {
      setConnectionStatus('disconnected');
      setConnectionError(err instanceof Error ? err.message : 'WebHID connection failed.');
    }
  }, [connectWithTransport]);

  const disconnect = useCallback(async () => {
    if (transport) {
      await transport.close();
    }
    setTransport(null);
    setViaClient(null);
    setPkrgClient(null);
    setDeviceDef(null);
    setCapabilities(null);
    setSavedKeymap([]);
    setDraftKeymap([]);
    setSavedMacros([]);
    setDraftMacrosState([]);
    setPast([]);
    setFuture([]);
    setPkrgCaps(null);
    setPkrgEnabled(false);
    setNeedsDeviceJson(false);
    setConnectionStatus('disconnected');
    setConnectionError(null);
  }, [transport]);

  const keymapDiffs = useMemo<KeymapDiffItem[]>(() => {
    if (!deviceDef || savedKeymap.length === 0 || draftKeymap.length === 0) return [];
    const cols = deviceDef.matrix.cols;
    const diffs: KeymapDiffItem[] = [];
    for (let l = 0; l < savedKeymap.length; l++) {
      const sLayer = savedKeymap[l] ?? [];
      const dLayer = draftKeymap[l] ?? [];
      for (let i = 0; i < sLayer.length; i++) {
        if (sLayer[i] !== dLayer[i]) {
          diffs.push({
            layer: l,
            row: Math.floor(i / cols),
            col: i % cols,
            oldCode: sLayer[i],
            newCode: dLayer[i],
          });
        }
      }
    }
    return diffs;
  }, [deviceDef, savedKeymap, draftKeymap]);

  const macrosDirty = useMemo(() => {
    return JSON.stringify(savedMacros) !== JSON.stringify(draftMacros);
  }, [savedMacros, draftMacros]);

  const dirtyCount = keymapDiffs.length + (macrosDirty ? 1 : 0);

  const setDraftKey = useCallback(
    (layer: number, row: number, col: number, keycode: number) => {
      if (!deviceDef) return;
      const idx = row * deviceDef.matrix.cols + col;
      setDraftKeymap((prev) => {
        if (!prev[layer] || prev[layer][idx] === keycode) return prev;
        setPast((p) => [...p.slice(-49), { keymap: cloneKeymap(prev), macros: cloneMacros(draftMacros) }]);
        setFuture([]);
        const next = cloneKeymap(prev);
        next[layer][idx] = keycode & 0xffff;
        return next;
      });
    },
    [deviceDef, draftMacros]
  );

  const applyDraftKeyBatch = useCallback(
    (edits: DraftKeyEdit[]) => {
      if (!deviceDef || edits.length === 0) return;
      setDraftKeymap((prev) => {
        let changed = false;
        const next = cloneKeymap(prev);
        for (const e of edits) {
          if (!next[e.layer]) continue;
          const idx = e.row * deviceDef.matrix.cols + e.col;
          const code = e.keycode & 0xffff;
          if (idx >= 0 && idx < next[e.layer].length && next[e.layer][idx] !== code) {
            next[e.layer][idx] = code;
            changed = true;
          }
        }
        if (!changed) return prev;
        setPast((p) => [...p.slice(-49), { keymap: cloneKeymap(prev), macros: cloneMacros(draftMacros) }]);
        setFuture([]);
        return next;
      });
    },
    [deviceDef, draftMacros]
  );

  const setDraftMacros = useCallback(
    (macros: MacroAction[][]) => {
      setPast((p) => [...p.slice(-49), { keymap: cloneKeymap(draftKeymap), macros: cloneMacros(draftMacros) }]);
      setFuture([]);
      setDraftMacrosState(cloneMacros(macros));
    },
    [draftKeymap, draftMacros]
  );

  const undo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const last = prevPast[prevPast.length - 1];
      setFuture((f) => [...f, { keymap: cloneKeymap(draftKeymap), macros: cloneMacros(draftMacros) }]);
      setDraftKeymap(cloneKeymap(last.keymap));
      setDraftMacrosState(cloneMacros(last.macros));
      return prevPast.slice(0, -1);
    });
  }, [draftKeymap, draftMacros]);

  const redo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[prevFuture.length - 1];
      setPast((p) => [...p, { keymap: cloneKeymap(draftKeymap), macros: cloneMacros(draftMacros) }]);
      setDraftKeymap(cloneKeymap(next.keymap));
      setDraftMacrosState(cloneMacros(next.macros));
      return prevFuture.slice(0, -1);
    });
  }, [draftKeymap, draftMacros]);

  const discardDraft = useCallback(() => {
    setDraftKeymap(cloneKeymap(savedKeymap));
    setDraftMacrosState(cloneMacros(savedMacros));
    setPast([]);
    setFuture([]);
  }, [savedKeymap, savedMacros]);

  const savePendingChangesToKeyboard = useCallback(async (): Promise<ViaRestoreResult> => {
    if (!viaClient || !deviceDef) {
      throw new Error('No keyboard connected.');
    }

    setSaveProgress({ percent: 2, status: 'Preparing save…' });
    try {
      let result: ViaRestoreResult = {
        success: true,
        message: 'No keymap changes needed.',
        keysWritten: 0,
        keysUnchanged: savedKeymap.reduce((s, l) => s + l.length, 0),
        failedWrites: 0,
        rgbRestored: true,
        verified: true,
      };

      if (keymapDiffs.length > 0) {
        result = await viaClient.applyKeymapAndVerify(
          draftKeymap,
          deviceDef.matrix.rows,
          deviceDef.matrix.cols,
          { onProgress: (p) => setSaveProgress(p) }
        );
        if (!result.success) {
          setLastSaveResult(result);
          return result;
        }
      }

      if (macrosDirty && capabilities && capabilities.macroBufferSize > 0) {
        setSaveProgress({ percent: 92, status: 'Writing macro buffer…' });
        const encoded = encodeMacroBuffer(draftMacros, capabilities.macroBufferSize);
        const ok = await viaClient.writeMacroBuffer(encoded);
        if (!ok) {
          const failRes: ViaRestoreResult = {
            ...result,
            success: false,
            message: 'Failed to write macro buffer to keyboard.',
            verified: false,
          };
          setLastSaveResult(failRes);
          return failRes;
        }
        await viaClient.saveConfig();
      }

      setSavedKeymap(cloneKeymap(draftKeymap));
      setSavedMacros(cloneMacros(draftMacros));
      setPast([]);
      setFuture([]);
      setSaveProgress({ percent: 100, status: 'All changes saved and verified.' });
      setLastSaveResult(result);
      return result;
    } finally {
      setSaveProgress(null);
    }
  }, [viaClient, deviceDef, savedKeymap, keymapDiffs.length, draftKeymap, macrosDirty, capabilities, draftMacros]);

  const scheduleOemWrite = useCallback(
    (valueId: number, values: number[], immediate = false) => {
      if (!viaClient) return;
      if (immediate) {
        void viaClient.setCustomValue(CRUSH80_RGB_CHANNEL, valueId, values);
        return;
      }
      if (oemDebounceRef.current) {
        clearTimeout(oemDebounceRef.current);
      }
      oemDebounceRef.current = setTimeout(() => {
        void viaClient.setCustomValue(CRUSH80_RGB_CHANNEL, valueId, values);
      }, 45);
    },
    [viaClient]
  );

  const selectOemEffect = useCallback(
    async (effectId: number) => {
      if (pkrgClient && pkrgCaps && pkrgEnabled) {
        await pkrgClient.setMode(false);
        setPkrgEnabled(false);
      }
      setLightingMode('oem');
      setOemRgb((prev) => ({ ...prev, effect: effectId }));
      if (viaClient) {
        await viaClient.setCustomValue(CRUSH80_RGB_CHANNEL, CRUSH80_RGB_VALUE_IDS.effect, [effectId]);
      }
    },
    [pkrgClient, pkrgCaps, pkrgEnabled, viaClient]
  );

  const selectPerKeyMode = useCallback(async () => {
    if (!pkrgClient || !pkrgCaps || !viaClient) return;
    setLightingMode('per-key');
    setOemRgb((prev) => ({ ...prev, effect: 6 }));
    await viaClient.setCustomValue(CRUSH80_RGB_CHANNEL, CRUSH80_RGB_VALUE_IDS.effect, [6]);
    await pkrgClient.setMode(true);
    setPkrgEnabled(true);
    await pkrgClient.writeFrame(pkrgColors, pkrgCaps.streamingSupported);
  }, [pkrgClient, pkrgCaps, viaClient, pkrgColors]);

  const updateOemBrightness = useCallback(
    (brightness: number) => {
      setOemRgb((prev) => ({ ...prev, brightness }));
      scheduleOemWrite(CRUSH80_RGB_VALUE_IDS.brightness, [brightness], true);
    },
    [scheduleOemWrite]
  );

  const updateOemSpeed = useCallback(
    (speed: number) => {
      setOemRgb((prev) => ({ ...prev, speed }));
      scheduleOemWrite(CRUSH80_RGB_VALUE_IDS.speed, [speed], true);
    },
    [scheduleOemWrite]
  );

  const updateOemColor = useCallback(
    (hue: number, saturation: number) => {
      setOemRgb((prev) => ({ ...prev, hue, saturation }));
      scheduleOemWrite(CRUSH80_RGB_VALUE_IDS.color, [hue, saturation]);
    },
    [scheduleOemWrite]
  );

  const updateGenericMenuValue = useCallback(
    async (controlId: string, channel: number, valueId: number, values: number[]) => {
      setGenericMenuValues((prev) => ({ ...prev, [controlId]: values[0] ?? 0 }));
      if (viaClient) {
        await viaClient.setCustomValue(channel, valueId, values);
      }
    },
    [viaClient]
  );

  const saveOemLighting = useCallback(async (): Promise<boolean> => {
    if (!viaClient) return false;
    return await viaClient.saveConfig();
  }, [viaClient]);

  const flushPerKeyQueue = useCallback(async () => {
    if (perKeyFlushingRef.current || !pkrgClient || !pkrgCaps) return;
    perKeyFlushingRef.current = true;
    try {
      while (perKeyPendingRef.current) {
        const frame = perKeyPendingRef.current;
        perKeyPendingRef.current = null;
        await pkrgClient.writeFrame(frame, pkrgCaps.streamingSupported);
      }
    } finally {
      perKeyFlushingRef.current = false;
    }
  }, [pkrgClient, pkrgCaps]);

  const updatePerKeyLeds = useCallback(
    (indices: number[], color: RgbColor) => {
      setPkrgColors((prev) => {
        const next = prev.map((c) => [...c] as RgbColor);
        for (const idx of indices) {
          if (idx >= 0 && idx < next.length) {
            next[idx] = [color[0], color[1], color[2]];
          }
        }
        perKeyPendingRef.current = next;
        void flushPerKeyQueue();
        return next;
      });
    },
    [flushPerKeyQueue]
  );

  const applyPerKeyFrame = useCallback(
    async (colors: RgbColor[]) => {
      const normalized = colors.slice(0, PKRG_LED_COUNT).map((c) => [...c] as RgbColor);
      while (normalized.length < PKRG_LED_COUNT) normalized.push([0, 0, 0]);
      setPkrgColors(normalized);
      if (pkrgClient && pkrgCaps) {
        if (!pkrgEnabled) {
          await viaClient?.setCustomValue(CRUSH80_RGB_CHANNEL, CRUSH80_RGB_VALUE_IDS.effect, [6]);
          await pkrgClient.setMode(true);
          setPkrgEnabled(true);
          setLightingMode('per-key');
        }
        await pkrgClient.writeFrame(normalized, pkrgCaps.streamingSupported);
      }
    },
    [pkrgClient, pkrgCaps, pkrgEnabled, viaClient]
  );

  const saveProfileSnapshot = useCallback(
    async (name: string, notes: string, includePerKey: boolean): Promise<ViaBackupRecord> => {
      const payload: ViaConfigDataWithExtensions = {
        protocol_version: capabilities?.protocolVersion ?? 11,
        layers: draftKeymap.length || 4,
        keymap: cloneKeymap(draftKeymap),
        rgb: {
          brightness: [oemRgb.brightness, 0, 0, 0, 0],
          effect: [oemRgb.effect, 0, 0, 0, 0],
          speed: [oemRgb.speed, 0, 0, 0, 0],
          color: [oemRgb.hue, oemRgb.saturation, 0, 0, 0],
        },
        matrix_rows: deviceDef?.matrix.rows ?? 8,
        matrix_cols: deviceDef?.matrix.cols ?? 16,
        ...(includePerKey && pkrgCaps ? { per_key_rgb: pkrgColors.map((c) => [...c] as RgbColor) } : {}),
        ...(draftMacros.length > 0 ? { macros: cloneMacros(draftMacros) } : {}),
      };

      const saved = await repo.saveProfile({
        name,
        notes,
        source: 'manual',
        deviceName: deviceDef?.name ?? transport?.device.productName ?? 'Wobkey Crush 80',
        vendorId: deviceDef?.vendorId ?? transport?.device.vendorId ?? 0x320f,
        productId: deviceDef?.productId ?? transport?.device.productId ?? 0x5055,
        payload,
      });
      await refreshStorage();
      return saved;
    },
    [capabilities, draftKeymap, oemRgb, deviceDef, pkrgCaps, pkrgColors, draftMacros, repo, transport, refreshStorage]
  );

  const restoreProfileToKeyboard = useCallback(
    async (record: ViaBackupRecord): Promise<ViaRestoreResult> => {
      if (!viaClient) {
        throw new Error('Connect a keyboard before restoring a profile.');
      }
      setSaveProgress({ percent: 2, status: `Restoring "${record.name}"…` });
      try {
        const res = await viaClient.applyKeymapAndVerify(
          record.payload.keymap,
          record.matrixRows,
          record.matrixCols,
          {
            rgb: record.payload.rgb,
            onProgress: (p) => setSaveProgress(p),
          }
        );

        if (res.success) {
          setSavedKeymap(cloneKeymap(record.payload.keymap));
          setDraftKeymap(cloneKeymap(record.payload.keymap));
          setPast([]);
          setFuture([]);

          if (record.payload.rgb) {
            const { brightness, effect, speed, color } = record.payload.rgb;
            setOemRgb((prev) => ({
              brightness: brightness?.[0] ?? prev.brightness,
              effect: effect?.[0] ?? prev.effect,
              speed: speed?.[0] ?? prev.speed,
              hue: color?.[0] ?? prev.hue,
              saturation: color?.[1] ?? prev.saturation,
            }));
          }

          if (record.payload.per_key_rgb && pkrgClient && pkrgCaps) {
            await applyPerKeyFrame(record.payload.per_key_rgb);
          }
        }
        setLastSaveResult(res);
        return res;
      } finally {
        setSaveProgress(null);
      }
    },
    [viaClient, pkrgClient, pkrgCaps, applyPerKeyFrame]
  );

  const deleteProfile = useCallback(
    async (id: string) => {
      await repo.deleteProfile(id);
      await refreshStorage();
    },
    [repo, refreshStorage]
  );

  const renameProfile = useCallback(
    async (id: string, name: string, notes?: string) => {
      await repo.renameProfile(id, name, notes);
      await refreshStorage();
    },
    [repo, refreshStorage]
  );

  const importProfileJson = useCallback(
    async (jsonText: string, name?: string) => {
      const config = validateAndParseViaConfigJson(jsonText);
      const record = await repo.saveProfile({
        name: name?.trim() || `Imported Backup ${new Date().toLocaleDateString()}`,
        notes: 'Imported from JSON',
        source: 'imported',
        deviceName: deviceDef?.name ?? 'Wobkey Crush 80',
        vendorId: deviceDef?.vendorId ?? 0x320f,
        productId: deviceDef?.productId ?? 0x5055,
        payload: config,
      });
      await refreshStorage();
      return record;
    },
    [repo, deviceDef, refreshStorage]
  );

  const savePerKeyPreset = useCallback(
    async (name: string) => {
      await repo.savePerKeyPreset(name, pkrgColors);
      await refreshStorage();
    },
    [repo, pkrgColors, refreshStorage]
  );

  const deletePerKeyPreset = useCallback(
    async (id: string) => {
      await repo.deletePerKeyPreset(id);
      await refreshStorage();
    },
    [repo, refreshStorage]
  );

  const importDeviceDefinitionJson = useCallback(
    async (jsonText: string): Promise<ViaDeviceDefinition> => {
      const def = parseViaDeviceJson(jsonText, capabilities?.protocolVersion ?? 11);
      await repo.saveDeviceDefinition({
        name: def.name,
        vendorId: def.vendorId,
        productId: def.productId,
        rawJson: jsonText,
      });
      await refreshStorage();

      // If we are connected to this exact VID:PID, activate immediately and re-read keymap if matrix differs
      if (
        transport &&
        transport.device.vendorId === def.vendorId &&
        transport.device.productId === def.productId
      ) {
        setDeviceDef(def);
        setNeedsDeviceJson(false);
        if (viaClient) {
          const km = await viaClient.readKeymap(
            capabilities?.layers ?? 4,
            def.matrix.rows,
            def.matrix.cols
          );
          setSavedKeymap(cloneKeymap(km));
          setDraftKeymap(cloneKeymap(km));
          setSelectedKeyId(def.keys[0]?.id ?? null);
        }
      }
      return def;
    },
    [repo, capabilities, refreshStorage, transport, viaClient]
  );

  const deleteDeviceDefinition = useCallback(
    async (key: string) => {
      await repo.deleteDeviceDefinition(key);
      await refreshStorage();
    },
    [repo, refreshStorage]
  );

  const clearLastSaveResult = useCallback(() => setLastSaveResult(null), []);

  const setMcpEnabled = useCallback((enabled: boolean) => {
    setMcpEnabledState(enabled);
    try {
      localStorage.setItem(MCP_ENABLED_KEY, String(enabled));
    } catch {
      // ignore
    }
  }, []);

  const setMcpBridgeUrl = useCallback((url: string) => {
    const clean = url.trim() || DEFAULT_MCP_URL;
    setMcpBridgeUrlState(clean);
    try {
      localStorage.setItem(MCP_URL_KEY, clean);
    } catch {
      // ignore
    }
  }, []);

  const setMcpBridgeToken = useCallback((token: string) => {
    const clean = token.trim();
    setMcpBridgeTokenState(clean);
    try {
      if (clean) {
        sessionStorage.setItem(MCP_TOKEN_KEY, clean);
      } else {
        sessionStorage.removeItem(MCP_TOKEN_KEY);
      }
    } catch {
      // ignore
    }
  }, []);

  const clearMcpActivity = useCallback(() => setMcpActivity([]), []);

  const appendMcpActivity = useCallback((method: string, summary: string, ok: boolean) => {
    const entry: McpActivityEntry = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      timestamp: new Date().toLocaleTimeString(),
      method,
      summary,
      ok,
    };
    setMcpActivity((prev) => [entry, ...prev].slice(0, 15));
  }, []);

  const bridgeCtx: AppBridgeContext = {
    connectionStatus,
    activeTab,
    transport,
    deviceDef,
    capabilities,
    draftKeymap,
    savedKeymap,
    draftMacros,
    savedMacros,
    keymapDiffs,
    macrosDirty,
    dirtyCount,
    oemRgb,
    lightingMode,
    pkrgCaps,
    pkrgEnabled,
    pkrgColors,
    profiles,
    allowLlmSave,
    applyDraftKeyBatch,
    setDraftMacros,
    undo,
    discardDraft,
    selectOemEffect,
    updateOemBrightness,
    updateOemSpeed,
    updateOemColor,
    saveOemLighting,
    applyPerKeyFrame,
    saveProfileSnapshot,
    restoreProfileToKeyboard,
    savePendingChangesToKeyboard,
  };

  const latestBridgeCtxRef = useRef<AppBridgeContext>(bridgeCtx);
  latestBridgeCtxRef.current = bridgeCtx;

  const executeMcpTool = useCallback(
    async (method: BridgeMethod, params: Record<string, unknown> = {}) => {
      try {
        const result = await executeBridgeRequest(method, params, latestBridgeCtxRef.current);
        appendMcpActivity(method, 'OK', true);
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendMcpActivity(method, msg, false);
        throw err;
      }
    },
    [appendMcpActivity]
  );

  const bridgeClientRef = useRef<McpBridgeClient | null>(null);
  if (!bridgeClientRef.current) {
    bridgeClientRef.current = new McpBridgeClient({
      onStatusChange: (status, error) => {
        setMcpStatus(status);
        setMcpError(error ?? null);
      },
      onRequest: (method, params) => executeMcpTool(method, params),
      getHelloPayload: () => ({
        clientVersion: '0.1.0',
        connected: latestBridgeCtxRef.current.connectionStatus === 'connected',
        allowLlmSave: latestBridgeCtxRef.current.allowLlmSave,
        deviceName: latestBridgeCtxRef.current.deviceDef?.name ?? null,
      }),
    });
  }

  useEffect(() => {
    const client = bridgeClientRef.current;
    if (!client) return;
    if (mcpEnabled) {
      client.connect(mcpBridgeUrl, mcpBridgeToken);
    } else {
      client.disconnect();
      setMcpError(null);
    }
    return () => {
      client.disconnect();
    };
  }, [mcpEnabled, mcpBridgeUrl, mcpBridgeToken]);

  useEffect(() => {
    bridgeClientRef.current?.sendHello();
  }, [connectionStatus, allowLlmSave, deviceDef]);

  const value: AppContextValue = {
    theme,
    toggleTheme,
    activeTab,
    setActiveTab,
    connectionStatus,
    connectionError,
    transport,
    viaClient,
    deviceDef,
    capabilities,
    needsDeviceJson,
    crush80Layout,
    setCrush80Layout,
    activeLayer,
    setActiveLayer,
    selectedKeyId,
    setSelectedKeyId,
    savedKeymap,
    draftKeymap,
    savedMacros,
    draftMacros,
    keymapDiffs,
    macrosDirty,
    dirtyCount,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    setDraftKey,
    applyDraftKeyBatch,
    setDraftMacros,
    undo,
    redo,
    discardDraft,
    oemRgb,
    genericMenuValues,
    lightingMode,
    pkrgCaps,
    pkrgEnabled,
    pkrgColors,
    selectOemEffect,
    selectPerKeyMode,
    updateOemBrightness,
    updateOemSpeed,
    updateOemColor,
    updateGenericMenuValue,
    saveOemLighting,
    updatePerKeyLeds,
    applyPerKeyFrame,
    profiles,
    perKeyPresets,
    storedDevices,
    refreshStorage,
    saveProfileSnapshot,
    restoreProfileToKeyboard,
    deleteProfile,
    renameProfile,
    importProfileJson,
    savePerKeyPreset,
    deletePerKeyPreset,
    importDeviceDefinitionJson,
    deleteDeviceDefinition,
    saveProgress,
    lastSaveResult,
    clearLastSaveResult,
    savePendingChangesToKeyboard,
    connectWebHid,
    connectWithTransport,
    disconnect,
    mcpEnabled,
    setMcpEnabled,
    mcpBridgeUrl,
    setMcpBridgeUrl,
    mcpBridgeToken,
    setMcpBridgeToken,
    mcpStatus,
    mcpError,
    allowLlmSave,
    setAllowLlmSave,
    mcpActivity,
    clearMcpActivity,
    executeMcpTool,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

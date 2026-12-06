export type BridgeMethod =
  | 'get_keyboard_status'
  | 'get_keymap'
  | 'lookup_keycodes'
  | 'set_keys'
  | 'swap_keys'
  | 'get_pending_changes'
  | 'undo_changes'
  | 'get_lighting'
  | 'set_oem_lighting'
  | 'set_per_key_rgb'
  | 'get_macros'
  | 'set_macro'
  | 'list_profiles'
  | 'save_profile_snapshot'
  | 'restore_profile'
  | 'save_changes_to_keyboard';

export interface BridgeRequestMessage {
  type: 'request';
  id: string;
  method: BridgeMethod;
  params: Record<string, unknown>;
}

export interface BridgeResponseMessage {
  type: 'response';
  id: string;
  ok: boolean;
  data?: unknown;
  error?: string;
}

export interface BridgeHelloMessage {
  type: 'hello';
  clientVersion: string;
  connected: boolean;
  allowLlmSave: boolean;
  deviceName: string | null;
}

export interface McpActivityEntry {
  id: string;
  timestamp: string;
  method: string;
  summary: string;
  ok: boolean;
}

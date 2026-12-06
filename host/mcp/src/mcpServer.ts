import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { IBridgeClient } from './bridgeServer.js';

function jsonResult(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: message,
      },
    ],
  };
}

export function createCrush80McpServer(bridge: IBridgeClient): McpServer {
  const server = new McpServer({
    name: 'crush80-via-studio',
    version: '0.1.0',
  });

  async function runTool(method: string, params: Record<string, unknown> = {}, timeoutMs = 15000) {
    try {
      const data = await bridge.call(method, params, timeoutMs);
      return jsonResult(data);
    } catch (err) {
      return errorResult(err);
    }
  }

  // 1. Status & Discovery
  server.tool(
    'get_keyboard_status',
    'Get connection status, connected device identity (Crush 80 or generic VIA), PKRG v2 per-key capability, layer count, macro capacity, pending draft count, and whether LLM flash saves are allowed.',
    {},
    async () => runTool('get_keyboard_status')
  );

  // 2. Keymap Read
  server.tool(
    'get_keymap',
    'Read the current draft keymap for one layer or all layers, including each physical key coordinate (row, col), current keycode, QMK name, human label, LED indices, and modified status.',
    {
      layer: z.number().int().min(0).max(15).optional().describe('Optional layer index (e.g. 0=Base Win, 1=Fn, 2=Base Mac). Omit to return all layers.'),
      includeEmptyMatrix: z.boolean().optional().describe('Include the full raw 16-bit matrix array per layer.'),
    },
    async (args) => runTool('get_keymap', args)
  );

  // 3. Keycode Search
  server.tool(
    'lookup_keycodes',
    'Search supported QMK/VIA keycodes, media keys, layer switchers, RGB controls, macros, and Crush 80 custom keycodes by name, QMK symbol, alias, or hex code.',
    {
      query: z.string().optional().describe('Search text such as "mute", "winlock", "bluetooth", "MO(1)", "0x7F05", or leave empty to list top entries.'),
      category: z
        .enum(['basic', 'modifiers', 'navigation', 'media', 'layers', 'lighting', 'macros', 'numpad', 'custom', 'special'])
        .optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    async (args) => runTool('lookup_keycodes', args)
  );

  // 4. Staged Key Remap
  server.tool(
    'set_keys',
    'Stage one or more key remaps into the Crush80 Studio draft (with Undo/Redo). Accepts numeric keycodes, hex ("0x7F05"), QMK names ("KC_ESC", "MO(1)", "LCTL(KC_C)"), human combos ("Ctrl+Shift+Esc"), or Crush 80 custom labels ("WINLOCK", "BT 1"). Does not write flash until saved.',
    {
      edits: z
        .array(
          z.object({
            layer: z.number().int().min(0).max(15).default(0),
            row: z.number().int().min(0).max(15),
            col: z.number().int().min(0).max(31),
            keycode: z.union([z.number().int().min(0).max(65535), z.string().min(1)]),
          })
        )
        .min(1),
    },
    async (args) => runTool('set_keys', args)
  );

  // 5. Swap Keys
  server.tool(
    'swap_keys',
    'Swap the keycodes of two physical matrix positions (row, col) on a layer in a single undoable staged edit (e.g. swap Caps Lock (3,0) and Escape (0,0)).',
    {
      layer: z.number().int().min(0).max(15).default(0),
      keyA: z.object({ row: z.number().int().min(0), col: z.number().int().min(0) }),
      keyB: z.object({ row: z.number().int().min(0), col: z.number().int().min(0) }),
    },
    async (args) => runTool('swap_keys', args)
  );

  // 6. Pending Changes
  server.tool(
    'get_pending_changes',
    'Inspect all unsaved keymap diffs and macro draft status currently staged in Crush80 Studio.',
    {},
    async () => runTool('get_pending_changes')
  );

  // 7. Undo / Discard
  server.tool(
    'undo_changes',
    'Undo one or more staged edits, or discard all unsaved draft changes back to the keyboard baseline.',
    {
      steps: z.number().int().min(1).max(20).optional().describe('Number of undo steps (default 1).'),
      discardAll: z.boolean().optional().describe('Set true to discard all unsaved draft changes.'),
    },
    async (args) => runTool('undo_changes', args)
  );

  // 8. Lighting Read
  server.tool(
    'get_lighting',
    'Read current OEM lighting settings (effect, brightness, speed, hue/sat, hex color), available effects, and PKRG v2 per-key RGB status/LED colors.',
    {
      includeAllLeds: z.boolean().optional().describe('Include all 92 LEDs even if black (default returns only lit LEDs).'),
    },
    async (args) => runTool('get_lighting', args)
  );

  // 9. OEM Lighting Control
  server.tool(
    'set_oem_lighting',
    'Preview Crush 80 built-in OEM lighting live in RAM (disables PKRG per-key override automatically if active). Setting saveToFlash=true commits to flash only if user enabled Allow LLM Flash Saves.',
    {
      effect: z.union([z.number().int().min(0).max(18), z.string()]).optional().describe('Effect ID (0..18) or name like "Wave", "Breathe", "Solid Color".'),
      brightness: z.number().int().min(0).max(9).optional(),
      speed: z.number().int().min(0).max(4).optional(),
      colorHex: z.string().regex(/^#?[0-9a-fA-F]{6}$/).optional().describe('Hex RGB color e.g. "#38bdf8" (converted to QMK Hue/Sat).'),
      hue: z.number().int().min(0).max(255).optional(),
      saturation: z.number().int().min(0).max(255).optional(),
      saveToFlash: z.boolean().optional(),
    },
    async (args) => runTool('set_oem_lighting', args)
  );

  // 10. Per-Key RGB Control (PKRG v2)
  server.tool(
    'set_per_key_rgb',
    'Enable PKRG v2 per-key custom mode (Effect 6 + PKRG mode 1) and paint individual keys, zones (wasd, arrows, f-row, modifiers, alphas, space), or full board colors live over wired/wireless PKRG.',
    {
      clear: z.boolean().optional().describe('Start from all-black before applying other edits.'),
      fillHex: z.string().regex(/^#?[0-9a-fA-F]{6}$/).optional().describe('Fill all 92 LEDs with this hex color.'),
      zones: z
        .record(
          z.enum(['wasd', 'arrows', 'f-row', 'modifiers', 'alphas', 'space']),
          z.string().regex(/^#?[0-9a-fA-F]{6}$/)
        )
        .optional(),
      keys: z
        .array(
          z.object({
            row: z.number().int().min(0),
            col: z.number().int().min(0),
            colorHex: z.string().regex(/^#?[0-9a-fA-F]{6}$/),
          })
        )
        .optional(),
      leds: z
        .array(
          z.object({
            index: z.number().int().min(0).max(91),
            colorHex: z.string().regex(/^#?[0-9a-fA-F]{6}$/),
          })
        )
        .optional(),
    },
    async (args) => runTool('set_per_key_rgb', args)
  );

  // 11. Macros Read
  server.tool(
    'get_macros',
    'Read all VIA macro slots and buffer capacity.',
    {},
    async () => runTool('get_macros')
  );

  // 12. Macro Stage
  server.tool(
    'set_macro',
    'Stage actions for a VIA macro slot (M0..M15). Accepts text, delay (ms), and tap/down/up key actions.',
    {
      index: z.number().int().min(0).max(31),
      actions: z.array(
        z.discriminatedUnion('type', [
          z.object({ type: z.literal('text'), text: z.string() }),
          z.object({ type: z.literal('delay'), ms: z.number().int().min(0).max(99999) }),
          z.object({ type: z.literal('tap'), keycode: z.union([z.number().int().min(0).max(255), z.string()]) }),
          z.object({ type: z.literal('down'), keycode: z.union([z.number().int().min(0).max(255), z.string()]) }),
          z.object({ type: z.literal('up'), keycode: z.union([z.number().int().min(0).max(255), z.string()]) }),
        ])
      ),
    },
    async (args) => runTool('set_macro', args)
  );

  // 13. Profiles List
  server.tool(
    'list_profiles',
    'List saved keymap & RGB backup profiles stored in Crush80 Studio IndexedDB.',
    {},
    async () => runTool('list_profiles')
  );

  // 14. Save Profile Snapshot
  server.tool(
    'save_profile_snapshot',
    'Save the current draft keymap, OEM RGB, macros, and optional per-key RGB as a named local backup profile in IndexedDB.',
    {
      name: z.string().min(1),
      notes: z.string().optional(),
      includePerKeyRgb: z.boolean().optional(),
    },
    async (args) => runTool('save_profile_snapshot', args)
  );

  // 15. Restore Profile (Safety-gated)
  server.tool(
    'restore_profile',
    'Restore a saved profile by ID or name to the keyboard with full readback verification. Blocked unless "Allow LLM to Save to Keyboard Flash" is enabled in Crush80 Studio.',
    {
      profileId: z.string().min(1),
    },
    async (args) => runTool('restore_profile', args, 60000)
  );

  // 16. Commit Draft to Flash (Safety-gated)
  server.tool(
    'save_changes_to_keyboard',
    'Commit all staged keymap & macro draft edits to keyboard flash (0x05 + 0x09 SAVE + full 0x12 readback verification). Blocked by default unless user enabled "Allow LLM to Save to Keyboard Flash".',
    {},
    async () => runTool('save_changes_to_keyboard', {}, 60000)
  );

  // MCP Resources for direct context inspection
  server.resource('keyboard-status', 'crush80://status', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify(await bridge.call('get_keyboard_status'), null, 2),
      },
    ],
  }));

  server.resource('keyboard-keymap', 'crush80://keymap', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify(await bridge.call('get_keymap', {}), null, 2),
      },
    ],
  }));

  server.resource('keyboard-lighting', 'crush80://lighting', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify(await bridge.call('get_lighting', {}), null, 2),
      },
    ],
  }));

  return server;
}

# Wobkey Crush 80 & VIA WebHID Peripheral Manager Design

## 1. Overview & Goals
`host/web/` provides a streamlined, zero-install **WebHID VIA peripheral manager** ("Crush80 Studio") designed specifically around a clean, Wootility-inspired workflow rather than the generic multi-pane UX of `usevia.app`.

- **First-class Wobkey Crush 80 support** out of the box:
  - Wired USB (`0x320F:0x5055`) — full VIA keymap, macros, OEM Channel 3 lighting, and PKRG v2 frame-streaming per-key RGB.
  - 2.4 GHz Wireless Dongle (`0x320F:0x5088`) — VIA keymap, macros, OEM lighting, and chunked PKRG fallback with an explicit **Experimental Wireless** badge.
- **Generic VIA peripheral support**: Any VIA-compatible keyboard (`usagePage: 0xFF60`, `usage: 0x61`) can connect; users import its standard VIA v2/v3 JSON definition once and it is persisted locally in IndexedDB.
- **Portability & Schema Parity**: Storage and protocol abstractions mirror `host/windows/Crush80FirmwareInstaller` (`ViaProtocol.cs`, `ViaBackupStore.cs`) and `host/linux/via_backup.py` so keymap backup/restore files are 100% interchangeable across all three tools, and future installer features can be ported cleanly.

## 2. Hardware Safety Boundaries (Non-Negotiable)
1. **Never request, open, or write to Interface 3 (`usagePage: 0xFF1C`)**. WebHID device selection filters strictly to `{ usagePage: 0xFF60, usage: 0x61 }`, and `WebHidViaTransport.open` explicitly rejects any collection whose `usagePage !== 0xFF60` or `usagePage === 0xFF1C`.
2. **Never issue OTA (`0xFFEF`) or wireless-switching commands**.
3. **Serialized HID I/O**: All VIA requests run through a promise mutex so IN/OUT report pairs never interleave.
4. **Layer-boundary-safe reads**: `0x12` (`GET_BUFFER`) reads never cross a 256-byte layer boundary (firmware returns `0xFFFF` on cross-boundary reads).
5. **Verified persistence**: Keymap saves diff against current device bytes, write changed entries (including `0x0000` / `0xFFFF`) via `0x05`, send `0x09` (`SAVE_CONFIG`), and perform a full `0x12` readback verification.

## 3. UX & Architecture
### Staged Keymap/Macro Edits + Live Lighting
- **Keymap & Macros** use a working draft against the last synced device snapshot with full **Undo / Redo**, modified-key visual indicators, and a top-bar `"Save N Changes"` action that runs diff-only write + `0x09` save + full readback verification.
- **Lighting** previews live over HID (debounced smoothly during slider/color drags) and unifies **OEM Effects** (Channel 3) and **Per-Key Custom RGB** (Channel `0x7F`, PKRG v2) into a single Lighting workspace:
  - Selecting **Per-Key Custom** sets Effect 6 (`LIGHT_MODE`), enables PKRG mode `1`, and uploads the 92-LED frame (streaming 11 fragments + commit on wired; 12 chunks on wireless).
  - Selecting any **OEM Effect** disables PKRG mode `0` first, then applies the OEM effect.
  - Because per-key MCU RAM is volatile across power cycles, local per-key color presets can be saved and re-applied in one click.

### Workspace Layout (Wootility-Style)
- **TopBar**: Navigation (`Keymap`, `Lighting`, `Macros`, `Profiles`, `Key Tester`), device connection & PKRG status pills, staged Save/Undo/Redo/Discard bar, Dark/Light theme toggle, Disconnect.
- **KeymapView**: Layer tabs, Crush 80 physical layout toggles (`ANSI`/`ISO`, `Standard`/`Split Backspace`, `Standard`/`Split Spacebar`, `F13`), proportional unit-based `KeyboardCanvas`, and a slide-in right **Key Inspector Drawer** with `"Press key/combo to bind"` live capture, search, category filters (including `Crush 80 Custom`), and raw hex input.
- **ProfilesView**: IndexedDB backup/profile manager using canonical `ViaConfigData` JSON (`protocol_version`, `layers`, `keymap`, `rgb`, `matrix_rows`, `matrix_cols`) plus optional non-breaking extensions (`per_key_rgb`, `macros`, `layout_options`), with Diff & Verified Restore, JSON import/export, and imported VIA device definition management.
- **KeyTesterView**: Live `KeyboardEvent` visualizer + optional VIA switch matrix poll (`0x02, 0x03`).

## 4. Verification Strategy
All automated verification runs hardware-free via `MockViaTransport` in Vitest (`npm test`), TypeScript (`npm run typecheck`), and Vite production build (`npm run build`).

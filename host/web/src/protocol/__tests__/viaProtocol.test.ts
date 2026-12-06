import { describe, expect, it } from 'vitest';
import { MockViaTransport } from '../mockTransport';
import {
  VIA_CMD,
  ViaClient,
  decodeMacroBuffer,
  encodeMacroBuffer,
} from '../viaProtocol';
import { assertSafeViaDevice, hasViaCollection } from '../webhidTransport';

describe('ViaClient & WebHID safety', () => {
  it('refuses to open Interface 3 (0xFF1C) or non-VIA (0xFFEF / 0x0001) interfaces', () => {
    expect(() =>
      assertSafeViaDevice({
        productName: 'Crush 80 Wireless Switch',
        collections: [{ usagePage: 0xff1c, usage: 0x01 }] as unknown as HIDCollectionInfo[],
      })
    ).toThrow(/forbidden/i);

    expect(() =>
      assertSafeViaDevice({
        productName: 'Crush 80 OTA',
        collections: [{ usagePage: 0xffef, usage: 0x01 }] as unknown as HIDCollectionInfo[],
      })
    ).toThrow(/forbidden/i);

    expect(() =>
      assertSafeViaDevice({
        productName: 'Keyboard HID',
        collections: [{ usagePage: 0x0001, usage: 0x06 }] as unknown as HIDCollectionInfo[],
      })
    ).toThrow(/non-VIA/i);

    expect(
      hasViaCollection({
        collections: [{ usagePage: 0xff60, usage: 0x61 }] as unknown as HIDCollectionInfo[],
      })
    ).toBe(true);

    expect(
      hasViaCollection({
        collections: [{ usagePage: 0xff1c, usage: 0x01 }] as unknown as HIDCollectionInfo[],
      })
    ).toBe(false);
  });

  it('reads keymap layer-by-layer without ever crossing a 256-byte layer boundary', async () => {
    const transport = new MockViaTransport();
    const client = new ViaClient(transport, { writeDelayMs: 0, saveDelayMs: 0 });

    const keymap = await client.readKeymap(4, 8, 16);
    expect(keymap).toHaveLength(4);
    expect(keymap[0]).toHaveLength(128);
    expect(keymap[0][0]).toBe(41); // Esc
    expect(keymap[1][0]).toBe(41);

    // Inspect every 0x12 GET_BUFFER command sent and verify none crosses 256-byte layer boundary
    const getBufCalls = transport.sentReports.filter((r) => r[0] === VIA_CMD.GET_BUFFER);
    expect(getBufCalls.length).toBe(4 * 10); // 256 bytes / 28 = 10 reads per layer
    for (const pkt of getBufCalls) {
      const offset = (pkt[1] << 8) | pkt[2];
      const size = pkt[3];
      expect(Math.floor(offset / 256)).toBe(Math.floor((offset + size - 1) / 256));
    }
  });

  it('writes only changed keycodes (including 0x0000 and 0xFFFF), saves with 0x09, and verifies readback', async () => {
    const transport = new MockViaTransport();
    const client = new ViaClient(transport, { writeDelayMs: 0, saveDelayMs: 0 });

    const target = await client.readKeymap(4, 8, 16);
    target[0][0] = 0x0000; // disable Esc intentionally
    target[0][1] = 0xffff; // boundary/disabled keycode
    target[1][16] = 0x7f05; // custom Crush 80 WinLock

    const res = await client.applyKeymapAndVerify(target, 8, 16);
    expect(res.success).toBe(true);
    expect(res.verified).toBe(true);
    expect(res.keysWritten).toBe(3);
    expect(res.keysUnchanged).toBe(512 - 3);
    expect(transport.saveCount).toBe(1);

    // Now test verification failure detection when readback after SAVE is corrupted
    const target2 = await client.readKeymap(4, 8, 16);
    target2[0][2] = 0x0004;
    transport.saveCount = 0;
    transport.corruptNextPostSaveRead = true;
    const failRes = await client.applyKeymapAndVerify(target2, 8, 16);
    expect(failRes.success).toBe(false);
    expect(failRes.verified).toBe(false);
    expect(failRes.message).toMatch(/verification failed/i);
  });

  it('round-trips VIA macro buffer encode and decode', () => {
    const macros = [
      [
        { type: 'text' as const, text: 'git status' },
        { type: 'delay' as const, ms: 45 },
        { type: 'tap' as const, keycode: 0x28 },
      ],
      [
        { type: 'down' as const, keycode: 0xe0 },
        { type: 'tap' as const, keycode: 0x06 },
        { type: 'up' as const, keycode: 0xe0 },
      ],
      [],
      [],
    ];

    const buf = encodeMacroBuffer(macros, 256);
    expect(buf).toHaveLength(256);
    const decoded = decodeMacroBuffer(buf, 4);
    expect(decoded).toEqual(macros);
  });
});

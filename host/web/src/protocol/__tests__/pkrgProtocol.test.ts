import { describe, expect, it } from 'vitest';
import { MockViaTransport } from '../mockTransport';
import {
  PKRG_CHANNEL,
  PKRG_LED_COUNT,
  PKRG_OP,
  PKRG_STREAM_FRAGMENTS,
  PkrgClient,
  createBlackFrame,
} from '../pkrgProtocol';
import { VIA_CMD } from '../viaProtocol';

describe('PkrgClient (PKRG v2)', () => {
  it('probes PKRG v2 capabilities and rejects unsupported firmware', async () => {
    const transport = new MockViaTransport({ pkrgSupported: true, pkrgEnabled: false });
    const pkrg = new PkrgClient(transport);

    const caps = await pkrg.probeCapabilities(false);
    expect(caps).not.toBeNull();
    expect(caps?.signature).toBe('PKRG');
    expect(caps?.version).toBe(2);
    expect(caps?.ledCount).toBe(92);
    expect(caps?.streamingSupported).toBe(true);

    const wirelessCaps = await pkrg.probeCapabilities(true);
    expect(wirelessCaps?.streamingSupported).toBe(false);

    const unpatched = new MockViaTransport({ pkrgSupported: false });
    const unpatchedPkrg = new PkrgClient(unpatched);
    expect(await unpatchedPkrg.probeCapabilities(false)).toBeNull();
  });

  it('streams 11 silent fragments + 1 commit ACK on wired and wraps frame IDs mod 256', async () => {
    const transport = new MockViaTransport({ pkrgSupported: true });
    const pkrg = new PkrgClient(transport);

    await pkrg.setMode(true);
    expect(transport.pkrgEnabled).toBe(true);

    const frame = createBlackFrame(PKRG_LED_COUNT);
    frame[0] = [255, 0, 0]; // Esc red
    frame[1] = [0, 255, 0]; // F1 green
    frame[91] = [0, 0, 255]; // Right arrow blue

    await pkrg.writeFrame(frame, true);

    const fragments = transport.sentReports.filter(
      (r) => r[0] === VIA_CMD.CUSTOM_SET && r[1] === PKRG_CHANNEL && r[2] === PKRG_OP.STREAM_FRAGMENT
    );
    const commits = transport.sentReports.filter(
      (r) => r[0] === VIA_CMD.CUSTOM_SET && r[1] === PKRG_CHANNEL && r[2] === PKRG_OP.STREAM_COMMIT
    );
    expect(fragments).toHaveLength(PKRG_STREAM_FRAGMENTS);
    expect(commits).toHaveLength(1);
    expect(commits[0][4]).toBe(0);

    const readBack = await pkrg.readAllRgb();
    expect(readBack[0]).toEqual([255, 0, 0]);
    expect(readBack[1]).toEqual([0, 255, 0]);
    expect(readBack[91]).toEqual([0, 0, 255]);

    // Verify frame ID wraps cleanly across 255 -> 0
    for (let i = 1; i <= 256; i++) {
      await pkrg.writeFrame(frame, true);
    }
    const lastCommit = transport.sentReports
      .filter((r) => r[0] === VIA_CMD.CUSTOM_SET && r[1] === PKRG_CHANNEL && r[2] === PKRG_OP.STREAM_COMMIT)
      .pop();
    expect(lastCommit?.[4]).toBe(0);
  });

  it('uses 12 acknowledged 8-LED chunks in wireless fallback mode', async () => {
    const transport = new MockViaTransport({
      device: { productId: 0x5088, transportKind: 'wireless' },
      pkrgSupported: true,
    });
    const pkrg = new PkrgClient(transport);

    const frame = createBlackFrame(PKRG_LED_COUNT);
    frame[10] = [12, 34, 56];
    frame[91] = [200, 100, 50];

    await pkrg.writeFrame(frame, false);

    const chunkSets = transport.sentReports.filter(
      (r) => r[0] === VIA_CMD.CUSTOM_SET && r[1] === PKRG_CHANNEL && r[2] === PKRG_OP.RGB_CHUNK
    );
    expect(chunkSets).toHaveLength(12); // ceil(92 / 8) = 12
    expect(transport.pkrgActiveFrame[10]).toEqual([12, 34, 56]);
    expect(transport.pkrgActiveFrame[91]).toEqual([200, 100, 50]);
  });
});

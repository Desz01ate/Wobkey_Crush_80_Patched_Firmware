using System.IO;
using Microsoft.Data.Sqlite;
using Xunit;

namespace Crush80FirmwareInstaller.Tests;

public sealed class ViaBackupTests
{
    private sealed class FakeViaTransport : IViaTransport
    {
        public int ProtocolVersion { get; set; } = 11;
        public int Layers { get; }
        public int Rows { get; }
        public int Cols { get; }
        public int[] Keymap { get; }
        public Dictionary<byte, byte[]> Rgb { get; } = new()
        {
            [1] = [5, 0, 0, 0, 0],
            [2] = [6, 0, 0, 0, 0],
            [3] = [2, 0, 0, 0, 0],
            [4] = [128, 255, 0, 0, 0]
        };

        public bool DiscardKeyWrites { get; set; }
        public bool FailSaveCommand { get; set; }
        public int FailNextSetKeycodeCalls { get; set; }
        public int SetKeycodeCalls { get; private set; }
        public int SaveCalls { get; private set; }
        public bool CrossedLayerBoundary { get; private set; }

        public FakeViaTransport(int layers = 4, int rows = 8, int cols = 16, int initialKeycode = 4)
        {
            Layers = layers;
            Rows = rows;
            Cols = cols;
            Keymap = new int[layers * rows * cols];
            Array.Fill(Keymap, initialKeycode);
        }

        public Task<byte[]?> TransactAsync(ReadOnlyMemory<byte> payload, TimeSpan timeout, CancellationToken cancellationToken)
        {
            var req = payload.Span;
            var cmd = req[0];
            var resp = new byte[ViaProtocolConstants.ReportPayloadSize];
            resp[0] = cmd;

            switch (cmd)
            {
                case ViaProtocolConstants.CmdGetProtocolVersion:
                    resp[1] = (byte)((ProtocolVersion >> 8) & 0xFF);
                    resp[2] = (byte)(ProtocolVersion & 0xFF);
                    return Task.FromResult<byte[]?>(resp);

                case ViaProtocolConstants.CmdGetLayerCount:
                    resp[1] = (byte)Layers;
                    return Task.FromResult<byte[]?>(resp);

                case ViaProtocolConstants.CmdGetBuffer:
                {
                    var offset = (req[1] << 8) | req[2];
                    var size = req[3];
                    var layerBytes = Rows * Cols * 2;
                    if (offset / layerBytes != (offset + size - 1) / layerBytes)
                    {
                        CrossedLayerBoundary = true;
                        Array.Fill(resp, (byte)0xFF, 4, size);
                        return Task.FromResult<byte[]?>(resp);
                    }

                    resp[1] = req[1];
                    resp[2] = req[2];
                    resp[3] = req[3];
                    for (var i = 0; i < size; i++)
                    {
                        var bytePos = offset + i;
                        var keyIdx = bytePos / 2;
                        var kc = Keymap[keyIdx];
                        resp[4 + i] = (byte)((bytePos % 2 == 0) ? ((kc >> 8) & 0xFF) : (kc & 0xFF));
                    }

                    return Task.FromResult<byte[]?>(resp);
                }

                case ViaProtocolConstants.CmdSetKeycode:
                {
                    SetKeycodeCalls++;
                    if (FailNextSetKeycodeCalls > 0)
                    {
                        FailNextSetKeycodeCalls--;
                        return Task.FromResult<byte[]?>(null);
                    }

                    var layer = req[1];
                    var row = req[2];
                    var col = req[3];
                    var kc = (req[4] << 8) | req[5];
                    if (!DiscardKeyWrites)
                    {
                        Keymap[layer * Rows * Cols + row * Cols + col] = kc;
                    }

                    req[..6].CopyTo(resp);
                    return Task.FromResult<byte[]?>(resp);
                }

                case ViaProtocolConstants.CmdCustomGet:
                {
                    var valueId = req[2];
                    resp[1] = req[1];
                    resp[2] = valueId;
                    if (Rgb.TryGetValue(valueId, out var vals))
                    {
                        vals.CopyTo(resp.AsSpan(3));
                    }

                    return Task.FromResult<byte[]?>(resp);
                }

                case ViaProtocolConstants.CmdCustomSet:
                {
                    var valueId = req[2];
                    var vals = new byte[5];
                    req.Slice(3, Math.Min(5, req.Length - 3)).CopyTo(vals);
                    Rgb[valueId] = vals;
                    req[..Math.Min(8, req.Length)].CopyTo(resp);
                    return Task.FromResult<byte[]?>(resp);
                }

                case ViaProtocolConstants.CmdSaveConfig:
                    SaveCalls++;
                    if (FailSaveCommand)
                    {
                        return Task.FromResult<byte[]?>(null);
                    }

                    return Task.FromResult<byte[]?>(resp);

                default:
                    throw new InvalidOperationException($"Unexpected VIA command 0x{cmd:X2}");
            }
        }

        public Task DrainAsync(TimeSpan idleWindow, CancellationToken cancellationToken) => Task.CompletedTask;

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private static ViaBackupService CreateFastService(IViaTransport transport) =>
        new(
            transport,
            commandTimeout: TimeSpan.FromSeconds(1),
            writeDelay: TimeSpan.Zero,
            saveDelay: TimeSpan.Zero,
            retryBaseDelay: TimeSpan.Zero);

    [Fact]
    public async Task BackupAsync_ReadsAllLayersWithoutCrossingLayerBoundariesAndCapturesRgb()
    {
        await using var transport = new FakeViaTransport(layers: 4, initialKeycode: 0x0004);
        transport.Keymap[0] = 0x0029;        // Layer 0, key 0
        transport.Keymap[127] = 0x5260;      // Layer 0, last key
        transport.Keymap[128] = 0x0000;      // Layer 1, first key (KC_NO)
        transport.Keymap[511] = 0xFFFF;      // Layer 3, last key

        var service = CreateFastService(transport);
        var config = await service.BackupAsync(progress: null, CancellationToken.None);

        Assert.False(transport.CrossedLayerBoundary);
        Assert.Equal(11, config.ProtocolVersion);
        Assert.Equal(4, config.Layers);
        Assert.Equal(512, config.TotalKeyCount);
        Assert.Equal(0x0029, config.Keymap[0][0]);
        Assert.Equal(0x5260, config.Keymap[0][127]);
        Assert.Equal(0x0000, config.Keymap[1][0]);
        Assert.Equal(0xFFFF, config.Keymap[3][127]);
        Assert.Equal(5, config.Rgb["brightness"][0]);
        Assert.Equal(6, config.Rgb["effect"][0]);
        Assert.Equal(128, config.Rgb["color"][0]);
        Assert.Equal(255, config.Rgb["color"][1]);
    }

    [Fact]
    public async Task RestoreAsync_WritesOnlyChangedKeysIncludingDisabledAndVerifies()
    {
        await using var transport = new FakeViaTransport(layers: 2, initialKeycode: 4);
        var wantedLayer0 = Enumerable.Repeat(4, 128).ToList();
        wantedLayer0[0] = 0x0000;
        wantedLayer0[1] = 0xFFFF;
        wantedLayer0[127] = 0x5260;
        var wantedLayer1 = Enumerable.Repeat(4, 128).ToList();
        wantedLayer1[10] = 0x001E;

        var backup = new ViaConfigData
        {
            ProtocolVersion = 11,
            Layers = 2,
            MatrixRows = 8,
            MatrixCols = 16,
            Keymap = [wantedLayer0, wantedLayer1],
            Rgb = new Dictionary<string, List<int>>
            {
                ["brightness"] = [9, 0, 0, 0, 0],
                ["color"] = [42, 200, 0, 0, 0]
            }
        };

        var service = CreateFastService(transport);
        var result = await service.RestoreAsync(backup, progress: null, CancellationToken.None);

        Assert.True(result.Success);
        Assert.True(result.Verified);
        Assert.Equal(4, result.KeysWritten);
        Assert.Equal(252, result.KeysUnchanged);
        Assert.Equal(4, transport.SetKeycodeCalls);
        Assert.Equal(1, transport.SaveCalls);
        Assert.Equal(0x0000, transport.Keymap[0]);
        Assert.Equal(0xFFFF, transport.Keymap[1]);
        Assert.Equal(0x5260, transport.Keymap[127]);
        Assert.Equal(0x001E, transport.Keymap[128 + 10]);
        Assert.Equal(9, transport.Rgb[1][0]);
        Assert.Equal(42, transport.Rgb[4][0]);
        Assert.Equal(200, transport.Rgb[4][1]);
    }

    [Fact]
    public async Task RestoreAsync_DiscardedWritesAreRejectedByReadbackVerification()
    {
        await using var transport = new FakeViaTransport(layers: 1, initialKeycode: 4)
        {
            DiscardKeyWrites = true
        };

        var wanted = Enumerable.Repeat(4, 128).ToList();
        wanted[5] = 0x0000;
        var backup = new ViaConfigData
        {
            Layers = 1,
            MatrixRows = 8,
            MatrixCols = 16,
            Keymap = [wanted]
        };

        var service = CreateFastService(transport);
        var result = await service.RestoreAsync(backup, progress: null, CancellationToken.None);

        Assert.False(result.Success);
        Assert.False(result.Verified);
        Assert.Contains("verification failed", result.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task RestoreAsync_RetriesTransientSetKeycodeFailureAndSucceeds()
    {
        await using var transport = new FakeViaTransport(layers: 1, initialKeycode: 4)
        {
            FailNextSetKeycodeCalls = 2
        };

        var wanted = Enumerable.Repeat(4, 128).ToList();
        wanted[3] = 0x002B;
        var backup = new ViaConfigData
        {
            Layers = 1,
            MatrixRows = 8,
            MatrixCols = 16,
            Keymap = [wanted]
        };

        var service = CreateFastService(transport);
        var result = await service.RestoreAsync(backup, progress: null, CancellationToken.None);

        Assert.True(result.Success);
        Assert.Equal(3, transport.SetKeycodeCalls); // 2 failures + 1 success
        Assert.Equal(0x002B, transport.Keymap[3]);
    }

    [Fact]
    public async Task RestoreAsync_FailsWhenSaveCommandNotAcknowledged()
    {
        await using var transport = new FakeViaTransport(layers: 1, initialKeycode: 4)
        {
            FailSaveCommand = true
        };

        var wanted = Enumerable.Repeat(4, 128).ToList();
        wanted[0] = 0x0029;
        var backup = new ViaConfigData
        {
            Layers = 1,
            MatrixRows = 8,
            MatrixCols = 16,
            Keymap = [wanted]
        };

        var service = CreateFastService(transport);
        var result = await service.RestoreAsync(backup, progress: null, CancellationToken.None);

        Assert.False(result.Success);
        Assert.Contains("0x09", result.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void ViaConfigData_RejectsUseViaStringKeycodeLayoutJson()
    {
        const string useViaLayoutJson = """
            {
              "name": "Crush 80",
              "layers": [
                ["KC_ESC", "KC_F1"]
              ]
            }
            """;

        Assert.Throws<InvalidDataException>(() => ViaConfigData.FromJson(useViaLayoutJson));
    }

    [Fact]
    public void ViaBackupStore_SupportsSqliteCrudAndJsonExportImportRoundTrip()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"crush80-via-tests-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempDir);
        try
        {
            var dbPath = Path.Combine(tempDir, "via_backups.db");
            var store = new ViaBackupStore(dbPath);
            store.Initialize();

            var layer0 = Enumerable.Repeat(4, 128).ToList();
            layer0[0] = 0x0029;
            layer0[42] = 0x5260;

            var config = new ViaConfigData
            {
                ProtocolVersion = 11,
                Layers = 1,
                MatrixRows = 8,
                MatrixCols = 16,
                Keymap = [layer0],
                Rgb = new Dictionary<string, List<int>>
                {
                    ["brightness"] = [7, 0, 0, 0, 0],
                    ["effect"] = [6, 0, 0, 0, 0],
                    ["color"] = [170, 255, 0, 0, 0]
                }
            };

            var saved = store.SaveBackup(
                name: "Daily Keymap",
                config: config,
                source: ViaBackupSource.Manual,
                notes: "Before trying v1.06",
                deviceName: "Wobkey Crush 80");

            Assert.True(saved.Id > 0);
            Assert.Equal("Daily Keymap", saved.Name);
            Assert.Equal(ViaBackupSource.Manual, saved.Source);
            Assert.Equal(128, saved.KeyCount);

            var list = store.ListBackups();
            Assert.Single(list);
            Assert.Equal(saved.Sha256, list[0].Sha256);

            Assert.True(store.RenameBackup(saved.Id, "Main Layout", "Updated notes"));
            var renamed = store.GetById(saved.Id);
            Assert.NotNull(renamed);
            Assert.Equal("Main Layout", renamed.Name);
            Assert.Equal("Updated notes", renamed.Notes);

            // Export to JSON (via_backup.py compatible) and re-import into SQLite
            var exportPath = Path.Combine(tempDir, "exported.json");
            store.ExportToJsonFile(saved.Id, exportPath);
            Assert.True(File.Exists(exportPath));

            var imported = store.ImportFromJsonFile(exportPath, customName: "Re-imported");
            Assert.Equal(ViaBackupSource.Imported, imported.Source);
            Assert.Equal(saved.Sha256, imported.Sha256);
            Assert.Equal(2, store.ListBackups().Count);

            Assert.True(store.DeleteBackup(saved.Id));
            Assert.Null(store.GetById(saved.Id));
            Assert.Single(store.ListBackups());
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            if (Directory.Exists(tempDir))
            {
                Directory.Delete(tempDir, recursive: true);
            }
        }
    }
}

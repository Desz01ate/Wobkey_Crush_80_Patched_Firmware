using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Crush80FirmwareInstaller;

public static class ViaProtocolConstants
{
    public const ushort DefaultVendorId = 0x320F;
    public const ushort DefaultProductId = 0x5055;
    public const ushort ViaUsagePage = 0xFF60;
    public const ushort ViaUsage = 0x61;
    public const byte ViaReportId = 0x00;
    public const int ReportPayloadSize = 32;
    public const int MaxBufferChunkSize = 28;

    public const byte CmdGetProtocolVersion = 0x01;
    public const byte CmdSetKeycode = 0x05;
    public const byte CmdCustomSet = 0x07;
    public const byte CmdCustomGet = 0x08;
    public const byte CmdSaveConfig = 0x09;
    public const byte CmdGetLayerCount = 0x11;
    public const byte CmdGetBuffer = 0x12;

    public const int DefaultMatrixRows = 8;
    public const int DefaultMatrixCols = 16;
    public const int FallbackLayerCount = 4;

    public const byte CustomChannel = 3;

    public static readonly IReadOnlyDictionary<byte, string> CustomRgbIds = new Dictionary<byte, string>
    {
        [1] = "brightness",
        [2] = "effect",
        [3] = "speed",
        [4] = "color"
    };
}

public sealed class ViaConfigData
{
    [JsonPropertyName("protocol_version")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? ProtocolVersion { get; set; }

    [JsonPropertyName("layers")]
    public int Layers { get; set; }

    [JsonPropertyName("keymap")]
    public List<List<int>> Keymap { get; set; } = [];

    [JsonPropertyName("rgb")]
    public Dictionary<string, List<int>> Rgb { get; set; } = new(StringComparer.Ordinal);

    [JsonPropertyName("matrix_rows")]
    public int MatrixRows { get; set; } = ViaProtocolConstants.DefaultMatrixRows;

    [JsonPropertyName("matrix_cols")]
    public int MatrixCols { get; set; } = ViaProtocolConstants.DefaultMatrixCols;

    public static JsonSerializerOptions JsonOptions { get; } = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = false
    };

    public int TotalKeyCount => Keymap.Sum(layer => layer.Count);

    public string ToJson() => JsonSerializer.Serialize(this, JsonOptions);

    public string ComputeSha256()
    {
        var canonical = JsonSerializer.Serialize(this, new JsonSerializerOptions { WriteIndented = false });
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(canonical));
        return Convert.ToHexStringLower(hash);
    }

    public string FormatRgbSummary()
    {
        if (Rgb.Count == 0)
        {
            return "None";
        }

        var parts = new List<string>();
        if (Rgb.TryGetValue("effect", out var eff) && eff.Count > 0)
        {
            parts.Add($"Eff {eff[0]}");
        }
        if (Rgb.TryGetValue("brightness", out var bri) && bri.Count > 0)
        {
            parts.Add($"Bri {bri[0]}");
        }
        if (Rgb.TryGetValue("speed", out var spd) && spd.Count > 0)
        {
            parts.Add($"Spd {spd[0]}");
        }
        if (Rgb.TryGetValue("color", out var col) && col.Count >= 2)
        {
            parts.Add($"HS ({col[0]},{col[1]})");
        }

        return parts.Count > 0 ? string.Join(" · ", parts) : $"{Rgb.Count} setting(s)";
    }

    public static ViaConfigData FromJson(string json)
    {
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;
        if (root.ValueKind != JsonValueKind.Object)
        {
            throw new InvalidDataException("VIA backup JSON must be an object.");
        }

        if (!root.TryGetProperty("keymap", out var keymapElement) ||
            keymapElement.ValueKind != JsonValueKind.Array ||
            keymapElement.GetArrayLength() == 0 ||
            keymapElement[0].ValueKind != JsonValueKind.Array)
        {
            throw new InvalidDataException(
                "Invalid VIA backup format: missing numeric 'keymap' layers. " +
                "usevia.app .layout.json files cannot be restored directly (non-standard keycode encoding).");
        }

        foreach (var layerEl in keymapElement.EnumerateArray())
        {
            if (layerEl.ValueKind != JsonValueKind.Array)
            {
                throw new InvalidDataException("Invalid VIA backup format: each layer in 'keymap' must be an array of integers.");
            }

            foreach (var keyEl in layerEl.EnumerateArray())
            {
                if (keyEl.ValueKind != JsonValueKind.Number)
                {
                    throw new InvalidDataException(
                        "Invalid VIA backup format: keymap entries must be 16-bit integer keycodes " +
                        "(usevia.app string keycodes are not supported).");
                }
            }
        }

        var config = JsonSerializer.Deserialize<ViaConfigData>(json, JsonOptions)
                     ?? throw new InvalidDataException("Unable to deserialize VIA backup JSON.");

        if (config.Layers <= 0)
        {
            config.Layers = config.Keymap.Count;
        }

        if (config.MatrixRows <= 0)
        {
            config.MatrixRows = ViaProtocolConstants.DefaultMatrixRows;
        }

        if (config.MatrixCols <= 0)
        {
            config.MatrixCols = ViaProtocolConstants.DefaultMatrixCols;
        }

        config.Rgb ??= new Dictionary<string, List<int>>(StringComparer.Ordinal);
        config.Validate();
        return config;
    }

    public void Validate()
    {
        if (Keymap is null || Keymap.Count == 0)
        {
            throw new InvalidDataException("VIA backup contains no keymap layers.");
        }

        if (MatrixRows <= 0 || MatrixCols <= 0)
        {
            throw new InvalidDataException($"Invalid matrix dimensions: {MatrixRows}x{MatrixCols}.");
        }

        var expectedKeysPerLayer = MatrixRows * MatrixCols;
        for (var layerIdx = 0; layerIdx < Keymap.Count; layerIdx++)
        {
            var layer = Keymap[layerIdx];
            if (layer is null || layer.Count == 0)
            {
                throw new InvalidDataException($"Layer {layerIdx} is empty.");
            }

            if (layer.Count != expectedKeysPerLayer)
            {
                throw new InvalidDataException(
                    $"Layer {layerIdx} has {layer.Count} keys, expected {expectedKeysPerLayer} ({MatrixRows}x{MatrixCols}).");
            }

            foreach (var keycode in layer)
            {
                if (keycode < 0 || keycode > ushort.MaxValue)
                {
                    throw new InvalidDataException($"Layer {layerIdx} contains out-of-range keycode {keycode}.");
                }
            }
        }
    }
}

public interface IViaTransport : IAsyncDisposable
{
    Task<byte[]?> TransactAsync(ReadOnlyMemory<byte> payload, TimeSpan timeout, CancellationToken cancellationToken);
    Task DrainAsync(TimeSpan idleWindow, CancellationToken cancellationToken);
}

public sealed class HidViaTransport : IViaTransport
{
    private readonly HidDevice _device;
    private readonly int _outputReportLength;

    private HidViaTransport(HidDevice device, int outputReportLength)
    {
        _device = device;
        _outputReportLength = outputReportLength;
    }

    public static async Task<HidViaTransport> OpenAsync(HidDeviceInfo deviceInfo, CancellationToken cancellationToken)
    {
        if (deviceInfo.UsagePage != ViaProtocolConstants.ViaUsagePage)
        {
            throw new InvalidOperationException(
                $"Refusing to open non-VIA HID usage page 0x{deviceInfo.UsagePage:X4} (expected 0x{ViaProtocolConstants.ViaUsagePage:X4}).");
        }

        if (deviceInfo.OutputReportLength < ViaProtocolConstants.ReportPayloadSize + 1)
        {
            throw new InvalidOperationException(
                $"VIA interface output report length {deviceInfo.OutputReportLength} is smaller than required 33 bytes.");
        }

        var device = HidDevice.Open(deviceInfo, ViaProtocolConstants.ViaReportId);
        try
        {
            await device.DrainAsync(TimeSpan.FromMilliseconds(50), cancellationToken);
            return new HidViaTransport(device, deviceInfo.OutputReportLength);
        }
        catch
        {
            await device.DisposeAsync();
            throw;
        }
    }

    public async Task<byte[]?> TransactAsync(ReadOnlyMemory<byte> payload, TimeSpan timeout, CancellationToken cancellationToken)
    {
        if (payload.Length > ViaProtocolConstants.ReportPayloadSize)
        {
            throw new ArgumentOutOfRangeException(nameof(payload), "VIA payload exceeds 32 bytes.");
        }

        var report = new byte[_outputReportLength];
        report[0] = ViaProtocolConstants.ViaReportId;
        payload.Span.CopyTo(report.AsSpan(1));

        await _device.WriteAsync(report, cancellationToken);
        var response = await _device.ReadResponseAsync(timeout, cancellationToken);
        if (response is null || response.Length <= 1)
        {
            return null;
        }

        return response[1..];
    }

    public Task DrainAsync(TimeSpan idleWindow, CancellationToken cancellationToken) =>
        _device.DrainAsync(idleWindow, cancellationToken);

    public ValueTask DisposeAsync() => _device.DisposeAsync();
}

public sealed record ViaOperationProgress(int Percent, string Status);

public sealed record ViaRestoreResult(
    bool Success,
    string Message,
    int KeysWritten,
    int KeysUnchanged,
    int FailedWrites,
    bool RgbRestored,
    bool Verified);

public sealed class ViaBackupService
{
    private readonly IViaTransport _transport;
    private readonly TimeSpan _commandTimeout;
    private readonly TimeSpan _writeDelay;
    private readonly TimeSpan _saveDelay;
    private readonly TimeSpan _retryBaseDelay;

    public ViaBackupService(
        IViaTransport transport,
        TimeSpan? commandTimeout = null,
        TimeSpan? writeDelay = null,
        TimeSpan? saveDelay = null,
        TimeSpan? retryBaseDelay = null)
    {
        _transport = transport;
        _commandTimeout = commandTimeout ?? TimeSpan.FromSeconds(2);
        _writeDelay = writeDelay ?? TimeSpan.FromMilliseconds(50);
        _saveDelay = saveDelay ?? TimeSpan.FromMilliseconds(200);
        _retryBaseDelay = retryBaseDelay ?? TimeSpan.FromMilliseconds(100);
    }

    public static HidDeviceInfo? FindViaDevice(
        ushort vendorId = ViaProtocolConstants.DefaultVendorId,
        ushort productId = ViaProtocolConstants.DefaultProductId) =>
        HidDeviceEnumerator.Find(vendorId, productId, ViaProtocolConstants.ViaUsagePage, ViaProtocolConstants.ViaUsage)
        ?? HidDeviceEnumerator.Find(vendorId, productId, ViaProtocolConstants.ViaUsagePage);

    public async Task<int?> GetProtocolVersionAsync(CancellationToken cancellationToken)
    {
        var resp = await _transport.TransactAsync(new[] { ViaProtocolConstants.CmdGetProtocolVersion }, _commandTimeout, cancellationToken);
        if (resp is not null && resp.Length >= 3 && resp[0] == ViaProtocolConstants.CmdGetProtocolVersion)
        {
            return (resp[1] << 8) | resp[2];
        }

        return null;
    }

    public async Task<int?> GetLayerCountAsync(CancellationToken cancellationToken)
    {
        var resp = await _transport.TransactAsync(new[] { ViaProtocolConstants.CmdGetLayerCount }, _commandTimeout, cancellationToken);
        if (resp is not null && resp.Length >= 2 && resp[0] == ViaProtocolConstants.CmdGetLayerCount)
        {
            return resp[1];
        }

        return null;
    }

    public async Task<byte[]?> GetBufferAsync(int offset, int size, CancellationToken cancellationToken)
    {
        if (size <= 0 || size > ViaProtocolConstants.MaxBufferChunkSize)
        {
            throw new ArgumentOutOfRangeException(nameof(size), $"Chunk size must be 1..{ViaProtocolConstants.MaxBufferChunkSize}.");
        }

        var cmd = new byte[]
        {
            ViaProtocolConstants.CmdGetBuffer,
            (byte)((offset >> 8) & 0xFF),
            (byte)(offset & 0xFF),
            (byte)size
        };

        var resp = await _transport.TransactAsync(cmd, _commandTimeout, cancellationToken);
        if (resp is not null && resp.Length >= 4 + size && resp[0] == ViaProtocolConstants.CmdGetBuffer)
        {
            return resp[4..(4 + size)];
        }

        return null;
    }

    public async Task<bool> SetKeycodeAsync(int layer, int row, int col, int keycode, CancellationToken cancellationToken, int retries = 3)
    {
        var cmd = new byte[]
        {
            ViaProtocolConstants.CmdSetKeycode,
            (byte)layer,
            (byte)row,
            (byte)col,
            (byte)((keycode >> 8) & 0xFF),
            (byte)(keycode & 0xFF)
        };

        for (var attempt = 0; attempt < retries; attempt++)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                var resp = await _transport.TransactAsync(cmd, _commandTimeout, cancellationToken);
                if (resp is not null && resp.Length > 0 && resp[0] == ViaProtocolConstants.CmdSetKeycode)
                {
                    return true;
                }
            }
            catch (IOException)
            {
                // Retry on transient HID read/write errors while keyboard is writing flash
            }

            if (_retryBaseDelay > TimeSpan.Zero)
            {
                await Task.Delay(_retryBaseDelay * (attempt + 1), cancellationToken);
            }

            await _transport.DrainAsync(TimeSpan.FromMilliseconds(20), cancellationToken);
        }

        return false;
    }

    public async Task<List<int>?> GetCustomAsync(byte channel, byte valueId, CancellationToken cancellationToken)
    {
        var resp = await _transport.TransactAsync(
            new[] { ViaProtocolConstants.CmdCustomGet, channel, valueId },
            _commandTimeout,
            cancellationToken);

        if (resp is not null && resp.Length >= 4 && resp[0] == ViaProtocolConstants.CmdCustomGet)
        {
            var count = Math.Min(5, resp.Length - 3);
            var values = new List<int>(count);
            for (var i = 0; i < count; i++)
            {
                values.Add(resp[3 + i]);
            }

            return values;
        }

        return null;
    }

    public async Task<bool> SetCustomAsync(byte channel, byte valueId, IReadOnlyList<int> values, CancellationToken cancellationToken)
    {
        var cmd = new byte[3 + values.Count];
        cmd[0] = ViaProtocolConstants.CmdCustomSet;
        cmd[1] = channel;
        cmd[2] = valueId;
        for (var i = 0; i < values.Count; i++)
        {
            cmd[3 + i] = (byte)(values[i] & 0xFF);
        }

        var resp = await _transport.TransactAsync(cmd, _commandTimeout, cancellationToken);
        return resp is not null && resp.Length > 0 && resp[0] == ViaProtocolConstants.CmdCustomSet;
    }

    public async Task<ViaConfigData> BackupAsync(
        IProgress<ViaOperationProgress>? progress,
        CancellationToken cancellationToken)
    {
        var config = new ViaConfigData
        {
            MatrixRows = ViaProtocolConstants.DefaultMatrixRows,
            MatrixCols = ViaProtocolConstants.DefaultMatrixCols
        };

        progress?.Report(new ViaOperationProgress(2, "Reading VIA protocol version…"));
        config.ProtocolVersion = await GetProtocolVersionAsync(cancellationToken);

        progress?.Report(new ViaOperationProgress(5, "Reading layer count…"));
        var layers = await GetLayerCountAsync(cancellationToken) ?? ViaProtocolConstants.FallbackLayerCount;
        if (layers <= 0)
        {
            layers = ViaProtocolConstants.FallbackLayerCount;
        }

        config.Layers = layers;

        var keysPerLayer = config.MatrixRows * config.MatrixCols;
        var layerBytes = keysPerLayer * 2;
        var totalBytes = layers * layerBytes;
        var buffer = new byte[totalBytes];

        for (var layer = 0; layer < layers; layer++)
        {
            var layerOffset = layer * layerBytes;
            var offset = 0;
            while (offset < layerBytes)
            {
                cancellationToken.ThrowIfCancellationRequested();
                // Never cross layer boundary — firmware returns 0xFFFF for cross-boundary reads.
                var size = Math.Min(ViaProtocolConstants.MaxBufferChunkSize, layerBytes - offset);
                var chunk = await GetBufferAsync(layerOffset + offset, size, cancellationToken)
                            ?? throw new IOException($"Failed to read keymap buffer at layer {layer}, offset {offset}.");

                Buffer.BlockCopy(chunk, 0, buffer, layerOffset + offset, size);
                offset += size;

                var percent = 5 + (layerOffset + offset) * 80 / totalBytes;
                progress?.Report(new ViaOperationProgress(percent, $"Reading keymap layer {layer + 1}/{layers}…"));
            }
        }

        config.Keymap = new List<List<int>>(layers);
        for (var layer = 0; layer < layers; layer++)
        {
            var layerKeys = new List<int>(keysPerLayer);
            for (var keyIdx = 0; keyIdx < keysPerLayer; keyIdx++)
            {
                var off = (layer * keysPerLayer + keyIdx) * 2;
                var keycode = (buffer[off] << 8) | buffer[off + 1];
                layerKeys.Add(keycode);
            }

            config.Keymap.Add(layerKeys);
        }

        var rgbIndex = 0;
        foreach (var (valueId, name) in ViaProtocolConstants.CustomRgbIds)
        {
            cancellationToken.ThrowIfCancellationRequested();
            rgbIndex++;
            var percent = 85 + rgbIndex * 15 / ViaProtocolConstants.CustomRgbIds.Count;
            progress?.Report(new ViaOperationProgress(percent, $"Reading RGB {name}…"));

            var values = await GetCustomAsync(ViaProtocolConstants.CustomChannel, valueId, cancellationToken);
            if (values is not null)
            {
                config.Rgb[name] = values;
            }
        }

        config.Validate();
        progress?.Report(new ViaOperationProgress(100, $"Backup read complete ({layers} layers, {config.TotalKeyCount} keys)."));
        return config;
    }

    public async Task<ViaRestoreResult> RestoreAsync(
        ViaConfigData config,
        IProgress<ViaOperationProgress>? progress,
        CancellationToken cancellationToken)
    {
        config.Validate();

        var layers = config.Keymap.Count;
        var cols = config.MatrixCols;
        var currentLayers = new List<List<int>>(layers);

        // Step 1: Read current keymap so we only write changed entries (including KC_NO/0xFFFF).
        for (var layerIdx = 0; layerIdx < layers; layerIdx++)
        {
            var layerSize = config.Keymap[layerIdx].Count * 2;
            var currentBytes = new byte[layerSize];
            for (var offset = 0; offset < layerSize; offset += ViaProtocolConstants.MaxBufferChunkSize)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var size = Math.Min(ViaProtocolConstants.MaxBufferChunkSize, layerSize - offset);
                var chunk = await GetBufferAsync(layerIdx * layerSize + offset, size, cancellationToken);
                if (chunk is null)
                {
                    return new ViaRestoreResult(
                        false,
                        $"Could not read current keymap for layer {layerIdx} before restoring.",
                        0,
                        0,
                        0,
                        false,
                        false);
                }

                Buffer.BlockCopy(chunk, 0, currentBytes, offset, size);
            }

            var currentKeys = new List<int>(config.Keymap[layerIdx].Count);
            for (var i = 0; i < layerSize; i += 2)
            {
                currentKeys.Add((currentBytes[i] << 8) | currentBytes[i + 1]);
            }

            currentLayers.Add(currentKeys);
            progress?.Report(new ViaOperationProgress(
                (layerIdx + 1) * 15 / layers,
                $"Comparing current layer {layerIdx + 1}/{layers}…"));
        }

        // Step 2: Write changed keycodes one at a time via CMD_SET_KEYCODE (0x05).
        var totalKeys = config.TotalKeyCount;
        var processed = 0;
        var written = 0;
        var failed = 0;

        for (var layerIdx = 0; layerIdx < layers; layerIdx++)
        {
            var layerData = config.Keymap[layerIdx];
            for (var keyIdx = 0; keyIdx < layerData.Count; keyIdx++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                processed++;
                var keycode = layerData[keyIdx];
                if (currentLayers[layerIdx][keyIdx] == keycode)
                {
                    continue;
                }

                var row = keyIdx / cols;
                var col = keyIdx % cols;
                var ok = await SetKeycodeAsync(layerIdx, row, col, keycode, cancellationToken);
                if (!ok)
                {
                    failed++;
                }

                written++;
                var percent = 15 + processed * 60 / Math.Max(1, totalKeys);
                progress?.Report(new ViaOperationProgress(percent, $"Writing keymap ({written} changed)…"));

                if (_writeDelay > TimeSpan.Zero)
                {
                    await Task.Delay(_writeDelay, cancellationToken);
                }
            }
        }

        var unchanged = totalKeys - written;

        // Step 3: Restore RGB settings via custom channel 3.
        var rgbRestored = true;
        if (config.Rgb is { Count: > 0 })
        {
            progress?.Report(new ViaOperationProgress(78, "Restoring RGB settings…"));
            foreach (var (name, values) in config.Rgb)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var match = ViaProtocolConstants.CustomRgbIds.FirstOrDefault(kvp => kvp.Value == name);
                if (match.Key == 0)
                {
                    continue;
                }

                var ok = await SetCustomAsync(ViaProtocolConstants.CustomChannel, match.Key, values, cancellationToken);
                if (!ok)
                {
                    failed++;
                    rgbRestored = false;
                }
            }
        }

        // Step 4: Save configuration to flash (0x09) if all writes succeeded.
        if (failed > 0)
        {
            return new ViaRestoreResult(
                false,
                $"Restore finished with {failed} write failure(s) ({written} keys written, {unchanged} unchanged).",
                written,
                unchanged,
                failed,
                rgbRestored,
                false);
        }

        progress?.Report(new ViaOperationProgress(82, "Saving configuration to keyboard…"));
        var saveResponse = await _transport.TransactAsync(
            new[] { ViaProtocolConstants.CmdSaveConfig },
            _commandTimeout,
            cancellationToken);

        if (saveResponse is null || saveResponse.Length == 0 || saveResponse[0] != ViaProtocolConstants.CmdSaveConfig)
        {
            return new ViaRestoreResult(
                false,
                "Configuration SAVE command (0x09) was not acknowledged by the keyboard.",
                written,
                unchanged,
                failed,
                rgbRestored,
                false);
        }

        if (_saveDelay > TimeSpan.Zero)
        {
            await Task.Delay(_saveDelay, cancellationToken);
        }

        // Step 5: Full keymap readback verification (an ACK alone does not prove persistence).
        for (var layerIdx = 0; layerIdx < layers; layerIdx++)
        {
            var layerData = config.Keymap[layerIdx];
            var expected = new byte[layerData.Count * 2];
            for (var i = 0; i < layerData.Count; i++)
            {
                expected[i * 2] = (byte)((layerData[i] >> 8) & 0xFF);
                expected[i * 2 + 1] = (byte)(layerData[i] & 0xFF);
            }

            for (var offset = 0; offset < expected.Length; offset += ViaProtocolConstants.MaxBufferChunkSize)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var size = Math.Min(ViaProtocolConstants.MaxBufferChunkSize, expected.Length - offset);
                var actual = await GetBufferAsync(layerIdx * expected.Length + offset, size, cancellationToken);
                if (actual is null || !actual.AsSpan().SequenceEqual(expected.AsSpan(offset, size)))
                {
                    return new ViaRestoreResult(
                        false,
                        $"Keymap verification failed at layer {layerIdx}, byte {offset}.",
                        written,
                        unchanged,
                        failed,
                        rgbRestored,
                        false);
                }
            }

            progress?.Report(new ViaOperationProgress(
                85 + (layerIdx + 1) * 15 / layers,
                $"Verifying layer {layerIdx + 1}/{layers}…"));
        }

        progress?.Report(new ViaOperationProgress(100, "Restore complete and verified."));
        return new ViaRestoreResult(
            true,
            $"Restore complete: {written} key(s) written, {unchanged} unchanged; all keymap bytes verified.",
            written,
            unchanged,
            0,
            rgbRestored,
            true);
    }
}

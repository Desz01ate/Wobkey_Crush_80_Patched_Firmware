using System.Globalization;
using System.IO;
using Microsoft.Data.Sqlite;

namespace Crush80FirmwareInstaller;

public static class ViaBackupSource
{
    public const string Manual = "manual";
    public const string PreFlash = "pre-flash";
    public const string Imported = "imported";
}

public sealed class ViaBackupRecord
{
    public required long Id { get; init; }
    public required string Name { get; init; }
    public required string Notes { get; init; }
    public required string Source { get; init; }
    public required DateTimeOffset CreatedAtUtc { get; init; }
    public required string DeviceName { get; init; }
    public required string FirmwareContext { get; init; }
    public int? ProtocolVersion { get; init; }
    public required int Layers { get; init; }
    public required int MatrixRows { get; init; }
    public required int MatrixCols { get; init; }
    public required int KeyCount { get; init; }
    public required string Sha256 { get; init; }
    public required string RgbSummary { get; init; }
    public required string PayloadJson { get; init; }

    public string SourceBadgeText => Source switch
    {
        ViaBackupSource.PreFlash => "PRE-FLASH",
        ViaBackupSource.Imported => "IMPORTED",
        _ => "MANUAL"
    };

    public string CreatedAtLocalFormatted =>
        CreatedAtUtc.ToLocalTime().ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture);

    public string ShortSha256 =>
        Sha256.Length >= 12 ? Sha256[..12] : Sha256;

    public string DetailsSummary
    {
        get
        {
            var proto = ProtocolVersion.HasValue ? $"VIA v{ProtocolVersion.Value}" : "VIA";
            var summary = $"{Layers} layers ({KeyCount} keys) • {proto} • RGB: {RgbSummary} • SHA {ShortSha256}";
            if (!string.IsNullOrWhiteSpace(FirmwareContext))
            {
                summary += $" • Before: {FirmwareContext}";
            }

            return summary;
        }
    }

    public bool HasNotes => !string.IsNullOrWhiteSpace(Notes);

    public ViaConfigData ParseConfig() => ViaConfigData.FromJson(PayloadJson);
}

public sealed class ViaBackupStore
{
    public string DatabasePath { get; }

    public ViaBackupStore(string? databasePath = null)
    {
        DatabasePath = string.IsNullOrWhiteSpace(databasePath)
            ? GetDefaultDatabasePath()
            : databasePath;
    }

    public static string GetDefaultDatabaseDirectory()
    {
        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return Path.Combine(localAppData, "Crush80FirmwareInstaller");
    }

    public static string GetDefaultDatabasePath() =>
        Path.Combine(GetDefaultDatabaseDirectory(), "via_backups.db");

    public void Initialize()
    {
        var directory = Path.GetDirectoryName(DatabasePath);
        if (!string.IsNullOrEmpty(directory) && !Directory.Exists(directory))
        {
            Directory.CreateDirectory(directory);
        }

        using var connection = OpenConnection();
        using var pragma = connection.CreateCommand();
        pragma.CommandText = "PRAGMA journal_mode = WAL;";
        pragma.ExecuteNonQuery();

        using var command = connection.CreateCommand();
        command.CommandText = """
            CREATE TABLE IF NOT EXISTS via_backups (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                notes TEXT NOT NULL DEFAULT '',
                source TEXT NOT NULL DEFAULT 'manual',
                created_at_utc TEXT NOT NULL,
                device_name TEXT NOT NULL DEFAULT '',
                firmware_context TEXT NOT NULL DEFAULT '',
                protocol_version INTEGER NULL,
                layers INTEGER NOT NULL,
                matrix_rows INTEGER NOT NULL,
                matrix_cols INTEGER NOT NULL,
                key_count INTEGER NOT NULL,
                sha256 TEXT NOT NULL,
                rgb_summary TEXT NOT NULL DEFAULT 'None',
                payload_json TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_via_backups_created_at
                ON via_backups(created_at_utc DESC, id DESC);
            """;
        command.ExecuteNonQuery();
    }

    public ViaBackupRecord SaveBackup(
        string name,
        ViaConfigData config,
        string source = ViaBackupSource.Manual,
        string notes = "",
        string deviceName = "",
        string firmwareContext = "")
    {
        config.Validate();
        Initialize();

        var effectiveName = string.IsNullOrWhiteSpace(name)
            ? $"VIA Backup {DateTime.Now:yyyy-MM-dd HH:mm:ss}"
            : name.Trim();
        var effectiveNotes = notes?.Trim() ?? string.Empty;
        var effectiveSource = string.IsNullOrWhiteSpace(source) ? ViaBackupSource.Manual : source.Trim();
        var createdAtUtc = DateTimeOffset.UtcNow;
        var payloadJson = config.ToJson();
        var sha256 = config.ComputeSha256();
        var rgbSummary = config.FormatRgbSummary();

        using var connection = OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT INTO via_backups (
                name, notes, source, created_at_utc, device_name, firmware_context,
                protocol_version, layers, matrix_rows, matrix_cols, key_count,
                sha256, rgb_summary, payload_json
            )
            VALUES (
                $name, $notes, $source, $created_at_utc, $device_name, $firmware_context,
                $protocol_version, $layers, $matrix_rows, $matrix_cols, $key_count,
                $sha256, $rgb_summary, $payload_json
            );
            SELECT last_insert_rowid();
            """;

        command.Parameters.AddWithValue("$name", effectiveName);
        command.Parameters.AddWithValue("$notes", effectiveNotes);
        command.Parameters.AddWithValue("$source", effectiveSource);
        command.Parameters.AddWithValue("$created_at_utc", createdAtUtc.ToString("O", CultureInfo.InvariantCulture));
        command.Parameters.AddWithValue("$device_name", deviceName?.Trim() ?? string.Empty);
        command.Parameters.AddWithValue("$firmware_context", firmwareContext?.Trim() ?? string.Empty);
        command.Parameters.AddWithValue("$protocol_version", (object?)config.ProtocolVersion ?? DBNull.Value);
        command.Parameters.AddWithValue("$layers", config.Layers);
        command.Parameters.AddWithValue("$matrix_rows", config.MatrixRows);
        command.Parameters.AddWithValue("$matrix_cols", config.MatrixCols);
        command.Parameters.AddWithValue("$key_count", config.TotalKeyCount);
        command.Parameters.AddWithValue("$sha256", sha256);
        command.Parameters.AddWithValue("$rgb_summary", rgbSummary);
        command.Parameters.AddWithValue("$payload_json", payloadJson);

        var id = Convert.ToInt64(command.ExecuteScalar(), CultureInfo.InvariantCulture);

        return new ViaBackupRecord
        {
            Id = id,
            Name = effectiveName,
            Notes = effectiveNotes,
            Source = effectiveSource,
            CreatedAtUtc = createdAtUtc,
            DeviceName = deviceName?.Trim() ?? string.Empty,
            FirmwareContext = firmwareContext?.Trim() ?? string.Empty,
            ProtocolVersion = config.ProtocolVersion,
            Layers = config.Layers,
            MatrixRows = config.MatrixRows,
            MatrixCols = config.MatrixCols,
            KeyCount = config.TotalKeyCount,
            Sha256 = sha256,
            RgbSummary = rgbSummary,
            PayloadJson = payloadJson
        };
    }

    public IReadOnlyList<ViaBackupRecord> ListBackups()
    {
        Initialize();

        var records = new List<ViaBackupRecord>();
        using var connection = OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT id, name, notes, source, created_at_utc, device_name, firmware_context,
                   protocol_version, layers, matrix_rows, matrix_cols, key_count,
                   sha256, rgb_summary, payload_json
            FROM via_backups
            ORDER BY created_at_utc DESC, id DESC;
            """;

        using var reader = command.ExecuteReader();
        while (reader.Read())
        {
            records.Add(ReadRecord(reader));
        }

        return records;
    }

    public ViaBackupRecord? GetById(long id)
    {
        Initialize();

        using var connection = OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT id, name, notes, source, created_at_utc, device_name, firmware_context,
                   protocol_version, layers, matrix_rows, matrix_cols, key_count,
                   sha256, rgb_summary, payload_json
            FROM via_backups
            WHERE id = $id;
            """;
        command.Parameters.AddWithValue("$id", id);

        using var reader = command.ExecuteReader();
        return reader.Read() ? ReadRecord(reader) : null;
    }

    public bool RenameBackup(long id, string newName, string? newNotes = null)
    {
        if (string.IsNullOrWhiteSpace(newName))
        {
            throw new ArgumentException("Backup name cannot be empty.", nameof(newName));
        }

        Initialize();

        using var connection = OpenConnection();
        using var command = connection.CreateCommand();
        if (newNotes is null)
        {
            command.CommandText = "UPDATE via_backups SET name = $name WHERE id = $id;";
        }
        else
        {
            command.CommandText = "UPDATE via_backups SET name = $name, notes = $notes WHERE id = $id;";
            command.Parameters.AddWithValue("$notes", newNotes.Trim());
        }

        command.Parameters.AddWithValue("$name", newName.Trim());
        command.Parameters.AddWithValue("$id", id);
        return command.ExecuteNonQuery() > 0;
    }

    public bool DeleteBackup(long id)
    {
        Initialize();

        using var connection = OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM via_backups WHERE id = $id;";
        command.Parameters.AddWithValue("$id", id);
        return command.ExecuteNonQuery() > 0;
    }

    public void ExportToJsonFile(long id, string filePath)
    {
        var record = GetById(id)
                     ?? throw new InvalidOperationException($"Backup #{id} was not found.");

        var directory = Path.GetDirectoryName(filePath);
        if (!string.IsNullOrEmpty(directory) && !Directory.Exists(directory))
        {
            Directory.CreateDirectory(directory);
        }

        // Re-serialize through ViaConfigData so exported JSON is always pretty-printed
        // and directly compatible with host/linux/via_backup.py.
        var config = record.ParseConfig();
        File.WriteAllText(filePath, config.ToJson());
    }

    public ViaBackupRecord ImportFromJsonFile(string filePath, string? customName = null, string notes = "")
    {
        if (!File.Exists(filePath))
        {
            throw new FileNotFoundException("VIA backup JSON file not found.", filePath);
        }

        var json = File.ReadAllText(filePath);
        var config = ViaConfigData.FromJson(json);
        var name = string.IsNullOrWhiteSpace(customName)
            ? Path.GetFileNameWithoutExtension(filePath)
            : customName.Trim();

        return SaveBackup(
            name: name,
            config: config,
            source: ViaBackupSource.Imported,
            notes: string.IsNullOrWhiteSpace(notes) ? $"Imported from {Path.GetFileName(filePath)}" : notes);
    }

    private SqliteConnection OpenConnection()
    {
        var builder = new SqliteConnectionStringBuilder
        {
            DataSource = DatabasePath,
            Mode = SqliteOpenMode.ReadWriteCreate
        };
        var connection = new SqliteConnection(builder.ConnectionString);
        connection.Open();
        return connection;
    }

    private static ViaBackupRecord ReadRecord(SqliteDataReader reader)
    {
        var createdRaw = reader.GetString(4);
        var createdAt = DateTimeOffset.TryParse(
            createdRaw,
            CultureInfo.InvariantCulture,
            DateTimeStyles.RoundtripKind,
            out var parsed)
            ? parsed
            : DateTimeOffset.UtcNow;

        return new ViaBackupRecord
        {
            Id = reader.GetInt64(0),
            Name = reader.GetString(1),
            Notes = reader.GetString(2),
            Source = reader.GetString(3),
            CreatedAtUtc = createdAt,
            DeviceName = reader.GetString(5),
            FirmwareContext = reader.GetString(6),
            ProtocolVersion = reader.IsDBNull(7) ? null : reader.GetInt32(7),
            Layers = reader.GetInt32(8),
            MatrixRows = reader.GetInt32(9),
            MatrixCols = reader.GetInt32(10),
            KeyCount = reader.GetInt32(11),
            Sha256 = reader.GetString(12),
            RgbSummary = reader.GetString(13),
            PayloadJson = reader.GetString(14)
        };
    }
}

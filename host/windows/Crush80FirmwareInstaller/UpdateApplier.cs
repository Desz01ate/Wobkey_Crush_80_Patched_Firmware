using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Windows;

namespace Crush80FirmwareInstaller;

public sealed record UpdateApplyRequest(
    int ParentPid,
    string SourceDirectory,
    string TargetDirectory,
    string ExecutableName,
    string? UpdateRootDirectory,
    string? PreviousVersion);

public sealed record UpdateApplyResult(
    bool Success,
    int FilesCopied,
    bool RolledBack,
    string Message);

public static class UpdateApplier
{
    public const string ApplyUpdateFlag = "--apply-update";
    public const string PidFlag = "--pid";
    public const string SourceFlag = "--source";
    public const string TargetFlag = "--target";
    public const string ExeFlag = "--exe";
    public const string CleanupFlag = "--cleanup";
    public const string PreviousVersionFlag = "--previous-version";
    public const string CleanupUpdateFlag = "--cleanup-update";
    public const string UpdatedFromFlag = "--updated-from";

    public static bool TryParseApplyArgs(string[] args, out UpdateApplyRequest? request)
    {
        request = null;
        if (args is null || args.Length == 0 || !args.Contains(ApplyUpdateFlag, StringComparer.OrdinalIgnoreCase))
        {
            return false;
        }

        int? parentPid = null;
        string? source = null;
        string? target = null;
        string? exe = null;
        string? cleanup = null;
        string? previousVersion = null;

        for (var i = 0; i < args.Length; i++)
        {
            var arg = args[i];
            if (string.Equals(arg, ApplyUpdateFlag, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (i + 1 >= args.Length)
            {
                continue;
            }

            var value = args[i + 1];
            if (string.Equals(arg, PidFlag, StringComparison.OrdinalIgnoreCase) &&
                int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedPid))
            {
                parentPid = parsedPid;
                i++;
            }
            else if (string.Equals(arg, SourceFlag, StringComparison.OrdinalIgnoreCase))
            {
                source = value;
                i++;
            }
            else if (string.Equals(arg, TargetFlag, StringComparison.OrdinalIgnoreCase))
            {
                target = value;
                i++;
            }
            else if (string.Equals(arg, ExeFlag, StringComparison.OrdinalIgnoreCase))
            {
                exe = value;
                i++;
            }
            else if (string.Equals(arg, CleanupFlag, StringComparison.OrdinalIgnoreCase))
            {
                cleanup = value;
                i++;
            }
            else if (string.Equals(arg, PreviousVersionFlag, StringComparison.OrdinalIgnoreCase))
            {
                previousVersion = value;
                i++;
            }
        }

        if (!parentPid.HasValue ||
            string.IsNullOrWhiteSpace(source) ||
            string.IsNullOrWhiteSpace(target) ||
            string.IsNullOrWhiteSpace(exe))
        {
            return false;
        }

        request = new UpdateApplyRequest(
            ParentPid: parentPid.Value,
            SourceDirectory: source,
            TargetDirectory: target,
            ExecutableName: exe,
            UpdateRootDirectory: string.IsNullOrWhiteSpace(cleanup) ? null : cleanup,
            PreviousVersion: string.IsNullOrWhiteSpace(previousVersion) ? null : previousVersion);
        return true;
    }

    public static bool TryParseCleanupArgs(string[] args, out string? cleanupDirectory, out string? updatedFromVersion)
    {
        cleanupDirectory = null;
        updatedFromVersion = null;
        if (args is null || args.Length == 0)
        {
            return false;
        }

        for (var i = 0; i < args.Length - 1; i++)
        {
            if (string.Equals(args[i], CleanupUpdateFlag, StringComparison.OrdinalIgnoreCase))
            {
                cleanupDirectory = args[i + 1];
                i++;
            }
            else if (string.Equals(args[i], UpdatedFromFlag, StringComparison.OrdinalIgnoreCase))
            {
                updatedFromVersion = args[i + 1];
                i++;
            }
        }

        return !string.IsNullOrWhiteSpace(cleanupDirectory) || !string.IsNullOrWhiteSpace(updatedFromVersion);
    }

    public static IReadOnlyList<string> BuildApplyArguments(UpdateApplyRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);

        var args = new List<string>
        {
            ApplyUpdateFlag,
            PidFlag, request.ParentPid.ToString(CultureInfo.InvariantCulture),
            SourceFlag, request.SourceDirectory,
            TargetFlag, request.TargetDirectory,
            ExeFlag, request.ExecutableName
        };

        if (!string.IsNullOrWhiteSpace(request.UpdateRootDirectory))
        {
            args.Add(CleanupFlag);
            args.Add(request.UpdateRootDirectory);
        }

        if (!string.IsNullOrWhiteSpace(request.PreviousVersion))
        {
            args.Add(PreviousVersionFlag);
            args.Add(request.PreviousVersion);
        }

        return args;
    }

    public static bool IsDirectoryWritable(string directory)
    {
        if (string.IsNullOrWhiteSpace(directory) || !Directory.Exists(directory))
        {
            return false;
        }

        var testFile = Path.Combine(directory, $".crush80-write-test-{Guid.NewGuid():N}.tmp");
        try
        {
            using (File.Create(testFile, 1, FileOptions.DeleteOnClose))
            {
                // Intentionally empty; creation + DeleteOnClose verifies write/delete access.
            }

            return true;
        }
        catch (UnauthorizedAccessException)
        {
            return false;
        }
        catch (IOException)
        {
            return false;
        }
    }

    public static void LaunchUpdaterHelper(
        PreparedUpdate preparedUpdate,
        string targetDirectory,
        string executableName,
        string currentVersion,
        bool requireElevation)
    {
        ArgumentNullException.ThrowIfNull(preparedUpdate);

        var helperExePath = Path.Combine(preparedUpdate.StagingDirectory, executableName);
        if (!File.Exists(helperExePath))
        {
            throw new FileNotFoundException($"Staged updater executable was not found at '{helperExePath}'.", helperExePath);
        }

        var request = new UpdateApplyRequest(
            ParentPid: Environment.ProcessId,
            SourceDirectory: preparedUpdate.StagingDirectory,
            TargetDirectory: Path.GetFullPath(targetDirectory),
            ExecutableName: executableName,
            UpdateRootDirectory: preparedUpdate.UpdateRootDirectory,
            PreviousVersion: currentVersion);

        var startInfo = new ProcessStartInfo
        {
            FileName = helperExePath,
            WorkingDirectory = preparedUpdate.StagingDirectory,
            UseShellExecute = requireElevation
        };

        if (requireElevation)
        {
            startInfo.Verb = "runas";
        }

        foreach (var arg in BuildApplyArguments(request))
        {
            startInfo.ArgumentList.Add(arg);
        }

        using var process = Process.Start(startInfo)
            ?? throw new InvalidOperationException("Failed to start the staged updater process.");
    }

    public static UpdateApplyResult ApplyUpdate(
        string sourceDirectory,
        string targetDirectory,
        string backupDirectory,
        int retryCount = 20,
        int retryDelayMs = 250)
    {
        var fullSource = NormalizeDirectoryPath(sourceDirectory);
        var fullTarget = NormalizeDirectoryPath(targetDirectory);
        var fullBackup = NormalizeDirectoryPath(backupDirectory);

        if (!Directory.Exists(fullSource))
        {
            return new UpdateApplyResult(false, 0, false, $"Staged update directory '{fullSource}' does not exist.");
        }

        if (!Directory.Exists(fullTarget))
        {
            return new UpdateApplyResult(false, 0, false, $"Target installation directory '{fullTarget}' does not exist.");
        }

        if (string.Equals(fullSource, fullTarget, StringComparison.OrdinalIgnoreCase))
        {
            return new UpdateApplyResult(false, 0, false, "Source and target directories cannot be the same.");
        }

        var sourceFiles = Directory.GetFiles(fullSource, "*", SearchOption.AllDirectories);
        if (sourceFiles.Length == 0)
        {
            return new UpdateApplyResult(false, 0, false, "Staged update directory contains no files.");
        }

        Directory.CreateDirectory(fullBackup);

        var backedUpFiles = new List<(string BackupPath, string TargetPath)>();
        var newlyCreatedFiles = new List<string>();
        var copiedCount = 0;

        try
        {
            foreach (var sourceFile in sourceFiles)
            {
                var relativePath = Path.GetRelativePath(fullSource, sourceFile);
                var targetFile = Path.Combine(fullTarget, relativePath);
                var targetParent = Path.GetDirectoryName(targetFile);
                if (!string.IsNullOrEmpty(targetParent))
                {
                    Directory.CreateDirectory(targetParent);
                }

                if (File.Exists(targetFile))
                {
                    var backupFile = Path.Combine(fullBackup, relativePath);
                    var backupParent = Path.GetDirectoryName(backupFile);
                    if (!string.IsNullOrEmpty(backupParent))
                    {
                        Directory.CreateDirectory(backupParent);
                    }

                    CopyWithRetry(targetFile, backupFile, retryCount, retryDelayMs);
                    backedUpFiles.Add((backupFile, targetFile));
                }
                else
                {
                    newlyCreatedFiles.Add(targetFile);
                }

                CopyWithRetry(sourceFile, targetFile, retryCount, retryDelayMs);
                copiedCount++;
            }

            return new UpdateApplyResult(true, copiedCount, false, $"Successfully updated {copiedCount} file(s).");
        }
        catch (Exception ex)
        {
            var rollbackSuccess = TryRollback(backedUpFiles, newlyCreatedFiles, retryCount, retryDelayMs);
            var rollbackNote = rollbackSuccess
                ? "Original files were restored."
                : "Automatic rollback could not restore all files.";
            return new UpdateApplyResult(
                false,
                copiedCount,
                rollbackSuccess,
                $"Failed to apply update: {ex.Message} {rollbackNote}");
        }
    }

    public static int RunApplyMode(UpdateApplyRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);

        WaitForProcessExit(request.ParentPid, TimeSpan.FromSeconds(30));

        var backupBase = !string.IsNullOrWhiteSpace(request.UpdateRootDirectory)
            ? request.UpdateRootDirectory
            : Path.Combine(Path.GetTempPath(), $"Crush80UpdateBackup-{Guid.NewGuid():N}");
        var backupDirectory = Path.Combine(backupBase, "backup");

        var result = ApplyUpdate(request.SourceDirectory, request.TargetDirectory, backupDirectory);
        if (!result.Success)
        {
            MessageBox.Show(
                result.Message,
                "Update Failed",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
            return 1;
        }

        var updatedExePath = Path.Combine(request.TargetDirectory, request.ExecutableName);
        if (!File.Exists(updatedExePath))
        {
            MessageBox.Show(
                $"Update copied files, but '{updatedExePath}' was not found.",
                "Update Failed",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
            return 1;
        }

        var relaunchInfo = new ProcessStartInfo
        {
            FileName = updatedExePath,
            WorkingDirectory = request.TargetDirectory,
            UseShellExecute = false
        };

        if (!string.IsNullOrWhiteSpace(request.UpdateRootDirectory))
        {
            relaunchInfo.ArgumentList.Add(CleanupUpdateFlag);
            relaunchInfo.ArgumentList.Add(request.UpdateRootDirectory);
        }

        if (!string.IsNullOrWhiteSpace(request.PreviousVersion))
        {
            relaunchInfo.ArgumentList.Add(UpdatedFromFlag);
            relaunchInfo.ArgumentList.Add(request.PreviousVersion);
        }

        Process.Start(relaunchInfo);
        return 0;
    }

    public static async Task CleanupUpdateDirectoryAsync(
        string? specificDirectory,
        string? updatesBaseDirectory = null,
        TimeSpan? staleAge = null)
    {
        if (!string.IsNullOrWhiteSpace(specificDirectory))
        {
            for (var attempt = 0; attempt < 30; attempt++)
            {
                try
                {
                    if (!Directory.Exists(specificDirectory))
                    {
                        break;
                    }

                    Directory.Delete(specificDirectory, recursive: true);
                    break;
                }
                catch
                {
                    await Task.Delay(500).ConfigureAwait(false);
                }
            }
        }

        var baseDir = string.IsNullOrWhiteSpace(updatesBaseDirectory)
            ? Path.Combine(ViaBackupStore.GetDefaultDatabaseDirectory(), "updates")
            : updatesBaseDirectory;
        var maxAge = staleAge ?? TimeSpan.FromHours(24);
        var cutoffUtc = DateTime.UtcNow - maxAge;

        try
        {
            if (!Directory.Exists(baseDir))
            {
                return;
            }

            foreach (var dir in Directory.GetDirectories(baseDir))
            {
                try
                {
                    var createdUtc = Directory.GetCreationTimeUtc(dir);
                    if (createdUtc < cutoffUtc)
                    {
                        Directory.Delete(dir, recursive: true);
                    }
                }
                catch
                {
                    // Best-effort cleanup of stale directories.
                }
            }
        }
        catch
        {
            // Best-effort cleanup.
        }
    }

    private static void WaitForProcessExit(int pid, TimeSpan timeout)
    {
        try
        {
            using var process = Process.GetProcessById(pid);
            process.WaitForExit((int)timeout.TotalMilliseconds);
        }
        catch (ArgumentException)
        {
            // Process has already exited.
        }
        catch (InvalidOperationException)
        {
            // Process is no longer running.
        }
    }

    private static void CopyWithRetry(string sourceFile, string destinationFile, int retryCount, int retryDelayMs)
    {
        Exception? lastException = null;
        for (var attempt = 0; attempt <= retryCount; attempt++)
        {
            try
            {
                File.Copy(sourceFile, destinationFile, overwrite: true);
                return;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                lastException = ex;
                if (attempt == retryCount)
                {
                    break;
                }

                Thread.Sleep(retryDelayMs);
            }
        }

        throw lastException ?? new IOException($"Unable to copy '{sourceFile}' to '{destinationFile}'.");
    }

    private static bool TryRollback(
        IEnumerable<(string BackupPath, string TargetPath)> backedUpFiles,
        IEnumerable<string> newlyCreatedFiles,
        int retryCount,
        int retryDelayMs)
    {
        var allSucceeded = true;

        foreach (var (backupPath, targetPath) in backedUpFiles)
        {
            try
            {
                if (File.Exists(backupPath))
                {
                    CopyWithRetry(backupPath, targetPath, Math.Min(retryCount, 5), retryDelayMs);
                }
            }
            catch
            {
                allSucceeded = false;
            }
        }

        foreach (var newFile in newlyCreatedFiles)
        {
            try
            {
                if (File.Exists(newFile))
                {
                    File.Delete(newFile);
                }
            }
            catch
            {
                allSucceeded = false;
            }
        }

        return allSucceeded;
    }

    private static string NormalizeDirectoryPath(string path) =>
        Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
}

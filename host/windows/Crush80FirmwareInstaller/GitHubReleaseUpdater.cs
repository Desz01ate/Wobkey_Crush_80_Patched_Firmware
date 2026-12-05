using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;

namespace Crush80FirmwareInstaller;

public sealed record ReleaseAssetInfo(
    string Name,
    string DownloadUrl,
    long Size,
    string? Digest);

public sealed record GitHubReleaseInfo(
    string TagName,
    string Name,
    string Body,
    string HtmlUrl,
    bool IsPrerelease,
    DateTimeOffset? PublishedAt,
    ReleaseAssetInfo Asset,
    ReleaseAssetInfo? ChecksumAsset);

public sealed record UpdateCheckResult(
    bool UpdateAvailable,
    string CurrentVersionDisplay,
    AppVersion? CurrentVersion,
    GitHubReleaseInfo? LatestRelease,
    AppVersion? LatestVersion,
    string Message);

public sealed record UpdateDownloadProgress(
    long BytesDownloaded,
    long? TotalBytes,
    int Percent,
    string Status);

public sealed record PreparedUpdate(
    GitHubReleaseInfo Release,
    string UpdateRootDirectory,
    string ZipPath,
    string StagingDirectory,
    string ComputedSha256,
    bool ChecksumVerified);

public sealed class GitHubReleaseUpdater : IDisposable
{
    public const string DefaultExecutableName = "Crush80FirmwareInstaller.exe";
    private static readonly TimeSpan MetadataRequestTimeout = TimeSpan.FromSeconds(15);
    private const int MaxChecksumBytes = 4096;

    private readonly UpdateSettings _settings;
    private readonly string _currentVersionRaw;
    private readonly string _currentVersionDisplay;
    private readonly HttpClient _httpClient;
    private readonly bool _ownsHttpClient;
    private readonly string _updatesBaseDirectory;

    public GitHubReleaseUpdater(
        UpdateSettings settings,
        string currentVersionRaw,
        HttpClient? httpClient = null,
        string? updatesBaseDirectory = null)
    {
        _settings = settings ?? throw new ArgumentNullException(nameof(settings));
        _currentVersionRaw = string.IsNullOrWhiteSpace(currentVersionRaw) ? "0.0.0" : currentVersionRaw.Trim();
        _currentVersionDisplay = AppVersion.TryParse(_currentVersionRaw, out var parsed)
            ? parsed.DisplayString
            : _currentVersionRaw.Split('+')[0].Trim();

        if (httpClient is null)
        {
            _httpClient = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
            _ownsHttpClient = true;
        }
        else
        {
            _httpClient = httpClient;
            _ownsHttpClient = false;
        }

        _updatesBaseDirectory = string.IsNullOrWhiteSpace(updatesBaseDirectory)
            ? Path.Combine(ViaBackupStore.GetDefaultDatabaseDirectory(), "updates")
            : updatesBaseDirectory;
    }

    public async Task<UpdateCheckResult> CheckForUpdateAsync(CancellationToken cancellationToken = default)
    {
        if (!_settings.Enabled)
        {
            AppVersion? disabledCurrent = AppVersion.TryParse(_currentVersionRaw, out var parsedCurrent) ? parsedCurrent : null;
            return new UpdateCheckResult(
                UpdateAvailable: false,
                CurrentVersionDisplay: _currentVersionDisplay,
                CurrentVersion: disabledCurrent,
                LatestRelease: null,
                LatestVersion: null,
                Message: "Automatic updates are disabled in firmware-catalog.json.");
        }

        var endpoint = _settings.IncludePrereleases
            ? $"https://api.github.com/repos/{Uri.EscapeDataString(_settings.GitHubOwner)}/{Uri.EscapeDataString(_settings.GitHubRepo)}/releases?per_page=15"
            : $"https://api.github.com/repos/{Uri.EscapeDataString(_settings.GitHubOwner)}/{Uri.EscapeDataString(_settings.GitHubRepo)}/releases/latest";

        using var metadataCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        metadataCts.CancelAfter(MetadataRequestTimeout);

        using var request = CreateGitHubApiRequest(HttpMethod.Get, endpoint);
        using var response = await _httpClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, metadataCts.Token).ConfigureAwait(false);

        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            AppVersion? current = AppVersion.TryParse(_currentVersionRaw, out var parsed) ? parsed : null;
            return new UpdateCheckResult(
                UpdateAvailable: false,
                CurrentVersionDisplay: _currentVersionDisplay,
                CurrentVersion: current,
                LatestRelease: null,
                LatestVersion: null,
                Message: "No published GitHub releases were found.");
        }

        EnsureSuccessOrThrowRateLimit(response);

        await using var stream = await response.Content.ReadAsStreamAsync(metadataCts.Token).ConfigureAwait(false);
        using var document = await JsonDocument.ParseAsync(stream, cancellationToken: metadataCts.Token).ConfigureAwait(false);

        GitHubReleaseInfo? release = _settings.IncludePrereleases
            ? SelectBestReleaseFromArray(document.RootElement)
            : ParseReleaseElement(document.RootElement);

        AppVersion? currentVersion = AppVersion.TryParse(_currentVersionRaw, out var parsedCur) ? parsedCur : null;

        if (release is null)
        {
            return new UpdateCheckResult(
                UpdateAvailable: false,
                CurrentVersionDisplay: _currentVersionDisplay,
                CurrentVersion: currentVersion,
                LatestRelease: null,
                LatestVersion: null,
                Message: "No Windows installer release package was found on GitHub.");
        }

        AppVersion? latestVersion = AppVersion.TryParse(release.TagName, out var parsedLatest) ? parsedLatest : null;
        bool updateAvailable;
        if (currentVersion.HasValue && latestVersion.HasValue)
        {
            updateAvailable = latestVersion.Value > currentVersion.Value;
        }
        else if (!currentVersion.HasValue && !latestVersion.HasValue)
        {
            updateAvailable = !string.Equals(_currentVersionDisplay, release.TagName, StringComparison.OrdinalIgnoreCase);
        }
        else
        {
            updateAvailable = false;
        }

        var latestDisplay = latestVersion?.DisplayString ?? release.TagName;
        var message = updateAvailable
            ? $"Update available: {latestDisplay} (current {_currentVersionDisplay})."
            : $"You are running the latest version ({_currentVersionDisplay}).";

        return new UpdateCheckResult(
            UpdateAvailable: updateAvailable,
            CurrentVersionDisplay: _currentVersionDisplay,
            CurrentVersion: currentVersion,
            LatestRelease: release,
            LatestVersion: latestVersion,
            Message: message);
    }

    public async Task<PreparedUpdate> DownloadAndStageAsync(
        GitHubReleaseInfo release,
        IProgress<UpdateDownloadProgress>? progress = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(release);
        ValidateDownloadUrl(release.Asset.DownloadUrl);
        if (release.ChecksumAsset is not null)
        {
            ValidateDownloadUrl(release.ChecksumAsset.DownloadUrl);
        }

        var safeTag = SanitizePathSegment(release.TagName);
        var updateRootDir = Path.Combine(
            _updatesBaseDirectory,
            $"update-{safeTag}-{DateTime.UtcNow:yyyyMMddHHmmss}-{Guid.NewGuid().ToString("N")[..6]}");
        var zipPath = Path.Combine(updateRootDir, "release.zip");
        var extractDir = Path.Combine(updateRootDir, "staging");

        Directory.CreateDirectory(updateRootDir);

        try
        {
            progress?.Report(new UpdateDownloadProgress(0, release.Asset.Size > 0 ? release.Asset.Size : null, 0, $"Downloading {release.Asset.Name}…"));

            string computedSha256;
            using (var downloadRequest = CreateDownloadRequest(release.Asset.DownloadUrl))
            using (var response = await _httpClient.SendAsync(downloadRequest, HttpCompletionOption.ResponseHeadersRead, cancellationToken).ConfigureAwait(false))
            {
                EnsureSuccessOrThrowRateLimit(response);

                var totalBytes = response.Content.Headers.ContentLength
                    ?? (release.Asset.Size > 0 ? release.Asset.Size : null);

                await using var contentStream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
                await using var fileStream = new FileStream(zipPath, FileMode.Create, FileAccess.Write, FileShare.None, bufferSize: 81920, useAsync: true);
                using var hasher = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);

                var buffer = new byte[81920];
                long totalRead = 0;
                var lastReportedPercent = -1;

                while (true)
                {
                    var bytesRead = await contentStream.ReadAsync(buffer.AsMemory(0, buffer.Length), cancellationToken).ConfigureAwait(false);
                    if (bytesRead == 0)
                    {
                        break;
                    }

                    await fileStream.WriteAsync(buffer.AsMemory(0, bytesRead), cancellationToken).ConfigureAwait(false);
                    hasher.AppendData(buffer, 0, bytesRead);
                    totalRead += bytesRead;

                    var percent = totalBytes is > 0
                        ? (int)Math.Clamp((totalRead * 100L) / totalBytes.Value, 0, 100)
                        : 0;

                    if (percent != lastReportedPercent)
                    {
                        lastReportedPercent = percent;
                        var status = totalBytes is > 0
                            ? $"Downloading {release.Asset.Name}… {FormatBytes(totalRead)} / {FormatBytes(totalBytes.Value)}"
                            : $"Downloading {release.Asset.Name}… {FormatBytes(totalRead)}";
                        progress?.Report(new UpdateDownloadProgress(totalRead, totalBytes, percent, status));
                    }
                }

                await fileStream.FlushAsync(cancellationToken).ConfigureAwait(false);
                computedSha256 = Convert.ToHexString(hasher.GetHashAndReset()).ToLowerInvariant();
            }

            progress?.Report(new UpdateDownloadProgress(release.Asset.Size, release.Asset.Size > 0 ? release.Asset.Size : null, 100, "Verifying SHA-256 checksum…"));

            var expectedSha256 = await ResolveExpectedSha256Async(release, cancellationToken).ConfigureAwait(false);
            var checksumVerified = false;
            if (!string.IsNullOrEmpty(expectedSha256))
            {
                if (!string.Equals(expectedSha256, computedSha256, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidDataException(
                        $"SHA-256 checksum mismatch for {release.Asset.Name}. Expected {expectedSha256}, computed {computedSha256}.");
                }

                checksumVerified = true;
            }

            progress?.Report(new UpdateDownloadProgress(release.Asset.Size, release.Asset.Size > 0 ? release.Asset.Size : null, 100, "Extracting update package…"));

            ExtractArchiveSafely(zipPath, extractDir);
            var payloadRoot = ResolvePayloadRoot(extractDir, DefaultExecutableName);

            var catalogPath = Path.Combine(payloadRoot, CatalogLoader.FileName);
            if (!File.Exists(catalogPath))
            {
                throw new InvalidDataException($"Update package is missing required file '{CatalogLoader.FileName}'.");
            }

            return new PreparedUpdate(
                Release: release,
                UpdateRootDirectory: updateRootDir,
                ZipPath: zipPath,
                StagingDirectory: payloadRoot,
                ComputedSha256: computedSha256,
                ChecksumVerified: checksumVerified);
        }
        catch
        {
            TryDeleteDirectory(updateRootDir);
            throw;
        }
    }

    private async Task<string?> ResolveExpectedSha256Async(GitHubReleaseInfo release, CancellationToken cancellationToken)
    {
        if (!string.IsNullOrWhiteSpace(release.Asset.Digest))
        {
            var digest = release.Asset.Digest.Trim();
            if (digest.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase))
            {
                var hex = digest["sha256:".Length..].Trim();
                if (IsValidSha256Hex(hex))
                {
                    return hex.ToLowerInvariant();
                }
            }
        }

        if (release.ChecksumAsset is null)
        {
            return null;
        }

        using var checksumCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        checksumCts.CancelAfter(MetadataRequestTimeout);

        using var request = CreateDownloadRequest(release.ChecksumAsset.DownloadUrl);
        using var response = await _httpClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, checksumCts.Token).ConfigureAwait(false);
        EnsureSuccessOrThrowRateLimit(response);

        await using var stream = await response.Content.ReadAsStreamAsync(checksumCts.Token).ConfigureAwait(false);
        using var ms = new MemoryStream();
        var buffer = new byte[1024];
        int read;
        while ((read = await stream.ReadAsync(buffer, checksumCts.Token).ConfigureAwait(false)) > 0)
        {
            if (ms.Length + read > MaxChecksumBytes)
            {
                throw new InvalidDataException("Checksum asset exceeded maximum allowed size.");
            }

            ms.Write(buffer, 0, read);
        }

        var text = System.Text.Encoding.UTF8.GetString(ms.ToArray());
        return ParseSha256Text(text, release.Asset.Name);
    }

    public static string? ParseSha256Text(string? text, string expectedAssetName)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return null;
        }

        var lines = text.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        string? fallbackSingleHash = null;

        foreach (var line in lines)
        {
            var parts = line.Split([' ', '\t'], StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length == 0)
            {
                continue;
            }

            var candidateHash = parts[0].Trim();
            if (!IsValidSha256Hex(candidateHash))
            {
                continue;
            }

            if (parts.Length == 1)
            {
                fallbackSingleHash ??= candidateHash.ToLowerInvariant();
                continue;
            }

            var fileNamePart = parts[1].Trim().TrimStart('*');
            var fileName = Path.GetFileName(fileNamePart);
            if (string.Equals(fileName, expectedAssetName, StringComparison.OrdinalIgnoreCase))
            {
                return candidateHash.ToLowerInvariant();
            }

            fallbackSingleHash ??= candidateHash.ToLowerInvariant();
        }

        return lines.Length == 1 ? fallbackSingleHash : null;
    }

    public static void ValidateDownloadUrl(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            !string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidDataException($"Blocked non-HTTPS release download URL: '{url}'.");
        }

        var host = uri.Host;
        var allowed = string.Equals(host, "github.com", StringComparison.OrdinalIgnoreCase) ||
                      string.Equals(host, "api.github.com", StringComparison.OrdinalIgnoreCase) ||
                      host.EndsWith(".githubusercontent.com", StringComparison.OrdinalIgnoreCase);

        if (!allowed)
        {
            throw new InvalidDataException($"Blocked untrusted download host '{host}'.");
        }
    }

    public static bool ValidateReleasePageUrl(string? url)
    {
        if (string.IsNullOrWhiteSpace(url) ||
            !Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            !string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        return string.Equals(uri.Host, "github.com", StringComparison.OrdinalIgnoreCase);
    }

    public static void ExtractArchiveSafely(string zipPath, string destinationDirectory)
    {
        var fullDestRoot = Path.GetFullPath(destinationDirectory);
        Directory.CreateDirectory(fullDestRoot);
        if (!fullDestRoot.EndsWith(Path.DirectorySeparatorChar))
        {
            fullDestRoot += Path.DirectorySeparatorChar;
        }

        using var archive = ZipFile.OpenRead(zipPath);
        foreach (var entry in archive.Entries)
        {
            var entryRelative = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
            var targetPath = Path.GetFullPath(Path.Combine(fullDestRoot, entryRelative));

            if (!targetPath.StartsWith(fullDestRoot, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidDataException($"Archive entry '{entry.FullName}' attempts path traversal outside staging directory.");
            }

            if (string.IsNullOrEmpty(entry.Name))
            {
                Directory.CreateDirectory(targetPath);
                continue;
            }

            var parentDir = Path.GetDirectoryName(targetPath);
            if (!string.IsNullOrEmpty(parentDir))
            {
                Directory.CreateDirectory(parentDir);
            }

            entry.ExtractToFile(targetPath, overwrite: true);
        }
    }

    public static string ResolvePayloadRoot(string stagingDirectory, string executableName)
    {
        var directExe = Path.Combine(stagingDirectory, executableName);
        if (File.Exists(directExe))
        {
            return stagingDirectory;
        }

        var topFiles = Directory.GetFiles(stagingDirectory);
        var topDirs = Directory.GetDirectories(stagingDirectory);
        if (topFiles.Length == 0 && topDirs.Length == 1)
        {
            var nestedExe = Path.Combine(topDirs[0], executableName);
            if (File.Exists(nestedExe))
            {
                return topDirs[0];
            }
        }

        throw new InvalidDataException($"Update archive does not contain '{executableName}'.");
    }

    private GitHubReleaseInfo? SelectBestReleaseFromArray(JsonElement arrayElement)
    {
        if (arrayElement.ValueKind != JsonValueKind.Array)
        {
            return null;
        }

        GitHubReleaseInfo? bestRelease = null;
        AppVersion? bestVersion = null;

        foreach (var item in arrayElement.EnumerateArray())
        {
            var parsed = ParseReleaseElement(item);
            if (parsed is null)
            {
                continue;
            }

            if (bestRelease is null)
            {
                bestRelease = parsed;
                bestVersion = AppVersion.TryParse(parsed.TagName, out var v) ? v : null;
                continue;
            }

            if (AppVersion.TryParse(parsed.TagName, out var candidateVersion))
            {
                if (!bestVersion.HasValue || candidateVersion > bestVersion.Value)
                {
                    bestRelease = parsed;
                    bestVersion = candidateVersion;
                }
            }
        }

        return bestRelease;
    }

    private GitHubReleaseInfo? ParseReleaseElement(JsonElement element)
    {
        if (element.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        if (element.TryGetProperty("draft", out var draftProp) && draftProp.ValueKind == JsonValueKind.True)
        {
            return null;
        }

        var tagName = GetOptionalString(element, "tag_name");
        if (string.IsNullOrWhiteSpace(tagName))
        {
            return null;
        }

        var isPrerelease = element.TryGetProperty("prerelease", out var preProp) && preProp.ValueKind == JsonValueKind.True;
        if (!_settings.IncludePrereleases && isPrerelease)
        {
            return null;
        }

        var assets = new List<ReleaseAssetInfo>();
        if (element.TryGetProperty("assets", out var assetsProp) && assetsProp.ValueKind == JsonValueKind.Array)
        {
            foreach (var assetElem in assetsProp.EnumerateArray())
            {
                var assetName = GetOptionalString(assetElem, "name");
                var downloadUrl = GetOptionalString(assetElem, "browser_download_url");
                if (string.IsNullOrWhiteSpace(assetName) || string.IsNullOrWhiteSpace(downloadUrl))
                {
                    continue;
                }

                var size = assetElem.TryGetProperty("size", out var sizeProp) && sizeProp.TryGetInt64(out var s) ? s : 0;
                var digest = GetOptionalString(assetElem, "digest");
                assets.Add(new ReleaseAssetInfo(assetName, downloadUrl, size, digest));
            }
        }

        var matchedAsset = FindMatchingAsset(assets);
        if (matchedAsset is null)
        {
            return null;
        }

        ValidateDownloadUrl(matchedAsset.DownloadUrl);

        var checksumAssetName = matchedAsset.Name + ".sha256";
        var checksumAsset = assets.FirstOrDefault(a =>
            string.Equals(a.Name, checksumAssetName, StringComparison.OrdinalIgnoreCase));
        if (checksumAsset is not null)
        {
            ValidateDownloadUrl(checksumAsset.DownloadUrl);
        }

        var rawHtmlUrl = GetOptionalString(element, "html_url") ?? string.Empty;
        var htmlUrl = ValidateReleasePageUrl(rawHtmlUrl) ? rawHtmlUrl : string.Empty;
        var name = GetOptionalString(element, "name");
        if (string.IsNullOrWhiteSpace(name))
        {
            name = tagName;
        }

        var body = GetOptionalString(element, "body") ?? string.Empty;
        DateTimeOffset? publishedAt = null;
        var publishedStr = GetOptionalString(element, "published_at");
        if (!string.IsNullOrWhiteSpace(publishedStr) &&
            DateTimeOffset.TryParse(publishedStr, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var parsedDate))
        {
            publishedAt = parsedDate;
        }

        return new GitHubReleaseInfo(
            TagName: tagName,
            Name: name,
            Body: body,
            HtmlUrl: htmlUrl,
            IsPrerelease: isPrerelease,
            PublishedAt: publishedAt,
            Asset: matchedAsset,
            ChecksumAsset: checksumAsset);
    }

    private ReleaseAssetInfo? FindMatchingAsset(IReadOnlyList<ReleaseAssetInfo> assets)
    {
        var prefix = _settings.AssetPrefix ?? string.Empty;
        var suffix = _settings.AssetSuffix ?? string.Empty;

        var exact = assets.FirstOrDefault(a =>
            a.Name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) &&
            a.Name.EndsWith(suffix, StringComparison.OrdinalIgnoreCase));
        if (exact is not null)
        {
            return exact;
        }

        return assets.FirstOrDefault(a =>
            a.Name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase) &&
            a.Name.Contains("Crush80FirmwareInstaller", StringComparison.OrdinalIgnoreCase) &&
            a.Name.Contains("win-x64", StringComparison.OrdinalIgnoreCase));
    }

    private HttpRequestMessage CreateGitHubApiRequest(HttpMethod method, string url)
    {
        var request = new HttpRequestMessage(method, url);
        var uaVersion = AppVersionInfo.SanitizeForUserAgent(_currentVersionDisplay);
        request.Headers.TryAddWithoutValidation("User-Agent", $"Crush80FirmwareInstaller/{uaVersion}");
        request.Headers.TryAddWithoutValidation("Accept", "application/vnd.github+json");
        request.Headers.TryAddWithoutValidation("X-GitHub-Api-Version", "2022-11-28");
        return request;
    }

    private HttpRequestMessage CreateDownloadRequest(string url)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        var uaVersion = AppVersionInfo.SanitizeForUserAgent(_currentVersionDisplay);
        request.Headers.TryAddWithoutValidation("User-Agent", $"Crush80FirmwareInstaller/{uaVersion}");
        return request;
    }

    private static void EnsureSuccessOrThrowRateLimit(HttpResponseMessage response)
    {
        if (response.IsSuccessStatusCode)
        {
            return;
        }

        if (response.StatusCode is HttpStatusCode.Forbidden or (HttpStatusCode)429)
        {
            if (response.Headers.TryGetValues("X-RateLimit-Remaining", out var remainingValues) &&
                remainingValues.Any(v => string.Equals(v.Trim(), "0", StringComparison.Ordinal)))
            {
                var resetNote = string.Empty;
                if (response.Headers.TryGetValues("X-RateLimit-Reset", out var resetValues) &&
                    long.TryParse(resetValues.FirstOrDefault(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var unixSeconds))
                {
                    var resetLocal = DateTimeOffset.FromUnixTimeSeconds(unixSeconds).ToLocalTime();
                    resetNote = $" Rate limit resets at {resetLocal:HH:mm:ss}.";
                }

                throw new InvalidOperationException($"GitHub API rate limit exceeded.{resetNote}");
            }
        }

        throw new HttpRequestException($"GitHub returned HTTP {(int)response.StatusCode} ({response.ReasonPhrase}).", null, response.StatusCode);
    }

    private static string? GetOptionalString(JsonElement element, string propertyName)
    {
        if (!element.TryGetProperty(propertyName, out var prop) || prop.ValueKind != JsonValueKind.String)
        {
            return null;
        }

        return prop.GetString();
    }

    private static bool IsValidSha256Hex(string value)
    {
        if (value.Length != 64)
        {
            return false;
        }

        foreach (var ch in value)
        {
            var isHex = (ch >= '0' && ch <= '9') ||
                        (ch >= 'a' && ch <= 'f') ||
                        (ch >= 'A' && ch <= 'F');
            if (!isHex)
            {
                return false;
            }
        }

        return true;
    }

    private static string SanitizePathSegment(string value)
    {
        var invalid = Path.GetInvalidFileNameChars();
        var cleaned = string.Concat(value.Select(c => invalid.Contains(c) ? '-' : c));
        return string.IsNullOrWhiteSpace(cleaned) ? "release" : cleaned;
    }

    private static string FormatBytes(long bytes)
    {
        if (bytes < 1024)
        {
            return $"{bytes} B";
        }

        if (bytes < 1024 * 1024)
        {
            return $"{bytes / 1024.0:F1} KB";
        }

        return $"{bytes / (1024.0 * 1024.0):F1} MB";
    }

    private static void TryDeleteDirectory(string path)
    {
        try
        {
            if (Directory.Exists(path))
            {
                Directory.Delete(path, recursive: true);
            }
        }
        catch
        {
            // Best-effort cleanup.
        }
    }

    public void Dispose()
    {
        if (_ownsHttpClient)
        {
            _httpClient.Dispose();
        }
    }
}

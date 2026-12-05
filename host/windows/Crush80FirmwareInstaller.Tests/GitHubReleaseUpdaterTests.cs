using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Xunit;

namespace Crush80FirmwareInstaller.Tests;

public sealed class GitHubReleaseUpdaterTests
{
    private sealed class StubHttpMessageHandler : HttpMessageHandler
    {
        private readonly Func<HttpRequestMessage, HttpResponseMessage> _handler;

        public List<HttpRequestMessage> Requests { get; } = [];

        public StubHttpMessageHandler(Func<HttpRequestMessage, HttpResponseMessage> handler)
        {
            _handler = handler;
        }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add(request);
            return Task.FromResult(_handler(request));
        }
    }

    private static string CreateTempDirectory()
    {
        var path = Path.Combine(Path.GetTempPath(), $"Crush80UpdaterTests-{Guid.NewGuid():N}");
        Directory.CreateDirectory(path);
        return path;
    }

    private static byte[] CreateInstallerZipBytes(
        bool includeExe = true,
        bool includeCatalog = true,
        string? topLevelFolder = null,
        string? maliciousEntryName = null)
    {
        using var ms = new MemoryStream();
        using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            string Prefix(string name) =>
                string.IsNullOrEmpty(topLevelFolder) ? name : $"{topLevelFolder}/{name}";

            if (includeExe)
            {
                AddTextEntry(archive, Prefix("Crush80FirmwareInstaller.exe"), "new-exe-payload");
            }

            if (includeCatalog)
            {
                AddTextEntry(archive, Prefix("firmware-catalog.json"), "{\"version\":2}");
            }

            AddTextEntry(archive, Prefix("firmware/v2_patched.bin"), "firmware-binary");
            AddTextEntry(archive, Prefix("SignalRGB/WobkeyCrush80_v3.js"), "// plugin v3");

            if (!string.IsNullOrEmpty(maliciousEntryName))
            {
                AddTextEntry(archive, maliciousEntryName, "evil");
            }
        }

        return ms.ToArray();
    }

    private static void AddTextEntry(ZipArchive archive, string entryName, string content)
    {
        var entry = archive.CreateEntry(entryName);
        using var writer = new StreamWriter(entry.Open(), Encoding.UTF8);
        writer.Write(content);
    }

    private static string ComputeSha256Hex(byte[] bytes) =>
        Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

    #region AppVersion Tests

    [Theory]
    [InlineData("v1.2.3", 1, 2, 3, 0, "")]
    [InlineData("1.06", 1, 6, 0, 0, "")]
    [InlineData("v1.06", 1, 6, 0, 0, "")]
    [InlineData("installer-v2.1.0", 2, 1, 0, 0, "")]
    [InlineData("installer-2.1.0-rc.1+abc123", 2, 1, 0, 0, "rc.1")]
    [InlineData("1.2.3.4+sha.deadbeef", 1, 2, 3, 4, "")]
    [InlineData("v1.0.0-alpha.1", 1, 0, 0, 0, "alpha.1")]
    public void AppVersion_TryParse_ParsesValidInputs(
        string raw,
        int major,
        int minor,
        int patch,
        int revision,
        string prerelease)
    {
        Assert.True(AppVersion.TryParse(raw, out var version));
        Assert.Equal(major, version.Major);
        Assert.Equal(minor, version.Minor);
        Assert.Equal(patch, version.Patch);
        Assert.Equal(revision, version.Revision);
        Assert.Equal(prerelease, version.Prerelease);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("v1")]
    [InlineData("1.2.3.4.5")]
    [InlineData("v1.2.3-")]
    [InlineData("v1.2.3-alpha..1")]
    [InlineData("latest")]
    public void AppVersion_TryParse_RejectsInvalidInputs(string? raw)
    {
        Assert.False(AppVersion.TryParse(raw, out _));
    }

    [Fact]
    public void AppVersion_CompareTo_FollowsSemVerPrecedence()
    {
        Assert.True(AppVersion.TryParse("v1.0.0-alpha", out var alpha));
        Assert.True(AppVersion.TryParse("v1.0.0-alpha.1", out var alpha1));
        Assert.True(AppVersion.TryParse("v1.0.0-alpha.beta", out var alphaBeta));
        Assert.True(AppVersion.TryParse("v1.0.0-beta", out var beta));
        Assert.True(AppVersion.TryParse("v1.0.0-beta.2", out var beta2));
        Assert.True(AppVersion.TryParse("v1.0.0-beta.11", out var beta11));
        Assert.True(AppVersion.TryParse("v1.0.0-rc.1", out var rc1));
        Assert.True(AppVersion.TryParse("v1.0.0", out var stable));
        Assert.True(AppVersion.TryParse("v1.06", out var v106));
        Assert.True(AppVersion.TryParse("v1.10", out var v110));

        Assert.True(alpha < alpha1);
        Assert.True(alpha1 < alphaBeta);
        Assert.True(alphaBeta < beta);
        Assert.True(beta < beta2);
        Assert.True(beta2 < beta11);
        Assert.True(beta11 < rc1);
        Assert.True(rc1 < stable);
        Assert.True(v106 < v110);

        Assert.True(AppVersion.TryParse("v1.0.0+build1", out var b1));
        Assert.True(AppVersion.TryParse("1.0.0+build2", out var b2));
        Assert.Equal(b1, b2);
    }

    #endregion

    #region CheckForUpdateAsync & Security Tests

    [Fact]
    public async Task CheckForUpdateAsync_FindsNewerReleaseAndSendsRequiredHeaders()
    {
        var releaseJson = JsonSerializer.Serialize(new
        {
            tag_name = "v1.2.0",
            name = "Installer v1.2.0",
            body = "Fixes and improvements.",
            html_url = "https://github.com/Desz01ate/Wobkey_Crush_80_Patched_Firmware/releases/tag/v1.2.0",
            draft = false,
            prerelease = false,
            published_at = "2026-10-01T12:00:00Z",
            assets = new[]
            {
                new
                {
                    name = "Crush80FirmwareInstaller-v1.2.0-win-x64.zip",
                    browser_download_url = "https://github.com/Desz01ate/Wobkey_Crush_80_Patched_Firmware/releases/download/v1.2.0/Crush80FirmwareInstaller-v1.2.0-win-x64.zip",
                    size = 12345678L,
                    digest = (string?)"sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
                },
                new
                {
                    name = "Crush80FirmwareInstaller-v1.2.0-win-x64.zip.sha256",
                    browser_download_url = "https://github.com/Desz01ate/Wobkey_Crush_80_Patched_Firmware/releases/download/v1.2.0/Crush80FirmwareInstaller-v1.2.0-win-x64.zip.sha256",
                    size = 100L,
                    digest = (string?)null
                }
            }
        });

        var handler = new StubHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(releaseJson, Encoding.UTF8, "application/json")
        });
        using var client = new HttpClient(handler);
        using var updater = new GitHubReleaseUpdater(new UpdateSettings(), "1.0.0", client);

        var result = await updater.CheckForUpdateAsync();

        Assert.True(result.UpdateAvailable);
        Assert.NotNull(result.LatestRelease);
        Assert.Equal("v1.2.0", result.LatestRelease.TagName);
        Assert.Equal("Crush80FirmwareInstaller-v1.2.0-win-x64.zip", result.LatestRelease.Asset.Name);
        Assert.NotNull(result.LatestRelease.ChecksumAsset);

        var sent = Assert.Single(handler.Requests);
        Assert.Equal("https://api.github.com/repos/Desz01ate/Wobkey_Crush_80_Patched_Firmware/releases/latest", sent.RequestUri?.ToString());
        Assert.True(sent.Headers.Contains("User-Agent"));
        Assert.Contains("application/vnd.github+json", sent.Headers.GetValues("Accept"));
        Assert.Contains("2022-11-28", sent.Headers.GetValues("X-GitHub-Api-Version"));
    }

    [Fact]
    public async Task CheckForUpdateAsync_ReturnsNoUpdateWhenUpToDate()
    {
        var releaseJson = JsonSerializer.Serialize(new
        {
            tag_name = "v1.0.0",
            name = "v1.0.0",
            body = "",
            html_url = "https://github.com/Desz01ate/Wobkey_Crush_80_Patched_Firmware/releases/tag/v1.0.0",
            draft = false,
            prerelease = false,
            assets = new[]
            {
                new
                {
                    name = "Crush80FirmwareInstaller-v1.0.0-win-x64.zip",
                    browser_download_url = "https://github.com/Desz01ate/Wobkey_Crush_80_Patched_Firmware/releases/download/v1.0.0/Crush80FirmwareInstaller-v1.0.0-win-x64.zip",
                    size = 100L
                }
            }
        });

        var handler = new StubHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(releaseJson, Encoding.UTF8, "application/json")
        });
        using var client = new HttpClient(handler);
        using var updater = new GitHubReleaseUpdater(new UpdateSettings(), "1.0.0", client);

        var result = await updater.CheckForUpdateAsync();

        Assert.False(result.UpdateAvailable);
        Assert.NotNull(result.LatestRelease);
    }

    [Fact]
    public async Task CheckForUpdateAsync_Handles404Gracefully()
    {
        var handler = new StubHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.NotFound));
        using var client = new HttpClient(handler);
        using var updater = new GitHubReleaseUpdater(new UpdateSettings(), "1.0.0", client);

        var result = await updater.CheckForUpdateAsync();

        Assert.False(result.UpdateAvailable);
        Assert.Null(result.LatestRelease);
        Assert.Contains("No published GitHub releases", result.Message);
    }

    [Fact]
    public async Task CheckForUpdateAsync_ThrowsFriendlyErrorOnRateLimit()
    {
        var handler = new StubHttpMessageHandler(_ =>
        {
            var resp = new HttpResponseMessage(HttpStatusCode.Forbidden);
            resp.Headers.TryAddWithoutValidation("X-RateLimit-Remaining", "0");
            resp.Headers.TryAddWithoutValidation("X-RateLimit-Reset", "1796472000");
            return resp;
        });
        using var client = new HttpClient(handler);
        using var updater = new GitHubReleaseUpdater(new UpdateSettings(), "1.0.0", client);

        var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => updater.CheckForUpdateAsync());
        Assert.Contains("rate limit exceeded", ex.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task CheckForUpdateAsync_IncludePrereleases_FiltersDraftsAndPicksHighestVersion()
    {
        var releasesJson = JsonSerializer.Serialize(new[]
        {
            new
            {
                tag_name = "v2.0.0-draft",
                name = "Draft",
                draft = true,
                prerelease = true,
                assets = new[]
                {
                    new
                    {
                        name = "Crush80FirmwareInstaller-v2.0.0-draft-win-x64.zip",
                        browser_download_url = "https://github.com/o/r/releases/download/v2.0.0-draft/Crush80FirmwareInstaller-v2.0.0-draft-win-x64.zip",
                        size = 10L
                    }
                }
            },
            new
            {
                tag_name = "v1.1.0-rc.1",
                name = "RC1",
                draft = false,
                prerelease = true,
                assets = new[]
                {
                    new
                    {
                        name = "Crush80FirmwareInstaller-v1.1.0-rc.1-win-x64.zip",
                        browser_download_url = "https://github.com/o/r/releases/download/v1.1.0-rc.1/Crush80FirmwareInstaller-v1.1.0-rc.1-win-x64.zip",
                        size = 10L
                    }
                }
            },
            new
            {
                tag_name = "v1.1.0-rc.2",
                name = "RC2",
                draft = false,
                prerelease = true,
                assets = new[]
                {
                    new
                    {
                        name = "Crush80FirmwareInstaller-v1.1.0-rc.2-win-x64.zip",
                        browser_download_url = "https://github.com/o/r/releases/download/v1.1.0-rc.2/Crush80FirmwareInstaller-v1.1.0-rc.2-win-x64.zip",
                        size = 10L
                    }
                }
            }
        });

        var handler = new StubHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(releasesJson, Encoding.UTF8, "application/json")
        });
        using var client = new HttpClient(handler);
        using var updater = new GitHubReleaseUpdater(new UpdateSettings { IncludePrereleases = true }, "1.0.0", client);

        var result = await updater.CheckForUpdateAsync();

        Assert.True(result.UpdateAvailable);
        Assert.Equal("v1.1.0-rc.2", result.LatestRelease?.TagName);
    }

    [Theory]
    [InlineData("http://github.com/o/r/releases/download/v1/a.zip")]
    [InlineData("https://evil.example.com/a.zip")]
    [InlineData("https://evilgithubusercontent.com/a.zip")]
    [InlineData("file:///C:/temp/a.zip")]
    public void ValidateDownloadUrl_RejectsUntrustedUrls(string url)
    {
        Assert.Throws<InvalidDataException>(() => GitHubReleaseUpdater.ValidateDownloadUrl(url));
    }

    [Theory]
    [InlineData("https://github.com/o/r/releases/download/v1/a.zip")]
    [InlineData("https://api.github.com/repos/o/r/releases/assets/1")]
    [InlineData("https://objects.githubusercontent.com/github-production-release-asset/a.zip")]
    public void ValidateDownloadUrl_AcceptsGitHubHttpsUrls(string url)
    {
        GitHubReleaseUpdater.ValidateDownloadUrl(url);
    }

    #endregion

    #region DownloadAndStageAsync Tests

    [Fact]
    public async Task DownloadAndStageAsync_VerifiesDigestAndExtractsFlatPackage()
    {
        var tempRoot = CreateTempDirectory();
        try
        {
            var zipBytes = CreateInstallerZipBytes();
            var hash = ComputeSha256Hex(zipBytes);
            var downloadUrl = "https://objects.githubusercontent.com/release/Crush80FirmwareInstaller-v1.2.0-win-x64.zip";

            var release = new GitHubReleaseInfo(
                TagName: "v1.2.0",
                Name: "v1.2.0",
                Body: "",
                HtmlUrl: "https://github.com/Desz01ate/Wobkey_Crush_80_Patched_Firmware/releases/tag/v1.2.0",
                IsPrerelease: false,
                PublishedAt: DateTimeOffset.UtcNow,
                Asset: new ReleaseAssetInfo("Crush80FirmwareInstaller-v1.2.0-win-x64.zip", downloadUrl, zipBytes.Length, $"sha256:{hash}"),
                ChecksumAsset: null);

            var handler = new StubHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new ByteArrayContent(zipBytes)
            });
            using var client = new HttpClient(handler);
            using var updater = new GitHubReleaseUpdater(new UpdateSettings(), "1.0.0", client, tempRoot);

            var prepared = await updater.DownloadAndStageAsync(release);

            Assert.True(prepared.ChecksumVerified);
            Assert.Equal(hash, prepared.ComputedSha256);
            Assert.True(File.Exists(Path.Combine(prepared.StagingDirectory, "Crush80FirmwareInstaller.exe")));
            Assert.True(File.Exists(Path.Combine(prepared.StagingDirectory, "firmware-catalog.json")));
            Assert.True(File.Exists(Path.Combine(prepared.StagingDirectory, "firmware", "v2_patched.bin")));
        }
        finally
        {
            if (Directory.Exists(tempRoot))
            {
                Directory.Delete(tempRoot, recursive: true);
            }
        }
    }

    [Fact]
    public async Task DownloadAndStageAsync_VerifiesSidecarSha256AndSingleRootFolder()
    {
        var tempRoot = CreateTempDirectory();
        try
        {
            var zipBytes = CreateInstallerZipBytes(topLevelFolder: "Crush80FirmwareInstaller-win-x64");
            var hash = ComputeSha256Hex(zipBytes);
            var zipUrl = "https://github.com/Desz01ate/Wobkey_Crush_80_Patched_Firmware/releases/download/v1.2.0/Crush80FirmwareInstaller-v1.2.0-win-x64.zip";
            var shaUrl = zipUrl + ".sha256";

            var release = new GitHubReleaseInfo(
                TagName: "v1.2.0",
                Name: "v1.2.0",
                Body: "",
                HtmlUrl: "https://github.com/Desz01ate/Wobkey_Crush_80_Patched_Firmware/releases/tag/v1.2.0",
                IsPrerelease: false,
                PublishedAt: DateTimeOffset.UtcNow,
                Asset: new ReleaseAssetInfo("Crush80FirmwareInstaller-v1.2.0-win-x64.zip", zipUrl, zipBytes.Length, null),
                ChecksumAsset: new ReleaseAssetInfo("Crush80FirmwareInstaller-v1.2.0-win-x64.zip.sha256", shaUrl, 90, null));

            var handler = new StubHttpMessageHandler(req =>
            {
                if (req.RequestUri?.ToString() == shaUrl)
                {
                    return new HttpResponseMessage(HttpStatusCode.OK)
                    {
                        Content = new StringContent($"{hash}  Crush80FirmwareInstaller-v1.2.0-win-x64.zip\n", Encoding.UTF8)
                    };
                }

                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new ByteArrayContent(zipBytes)
                };
            });

            using var client = new HttpClient(handler);
            using var updater = new GitHubReleaseUpdater(new UpdateSettings(), "1.0.0", client, tempRoot);

            var prepared = await updater.DownloadAndStageAsync(release);

            Assert.True(prepared.ChecksumVerified);
            Assert.True(File.Exists(Path.Combine(prepared.StagingDirectory, "Crush80FirmwareInstaller.exe")));
            Assert.EndsWith("Crush80FirmwareInstaller-win-x64", prepared.StagingDirectory, StringComparison.OrdinalIgnoreCase);
        }
        finally
        {
            if (Directory.Exists(tempRoot))
            {
                Directory.Delete(tempRoot, recursive: true);
            }
        }
    }

    [Fact]
    public async Task DownloadAndStageAsync_ThrowsAndCleansUpOnChecksumMismatch()
    {
        var tempRoot = CreateTempDirectory();
        try
        {
            var zipBytes = CreateInstallerZipBytes();
            var badHash = new string('0', 64);
            var zipUrl = "https://github.com/o/r/releases/download/v1.2.0/Crush80FirmwareInstaller-v1.2.0-win-x64.zip";

            var release = new GitHubReleaseInfo(
                TagName: "v1.2.0",
                Name: "v1.2.0",
                Body: "",
                HtmlUrl: "",
                IsPrerelease: false,
                PublishedAt: null,
                Asset: new ReleaseAssetInfo("Crush80FirmwareInstaller-v1.2.0-win-x64.zip", zipUrl, zipBytes.Length, $"sha256:{badHash}"),
                ChecksumAsset: null);

            var handler = new StubHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new ByteArrayContent(zipBytes)
            });
            using var client = new HttpClient(handler);
            using var updater = new GitHubReleaseUpdater(new UpdateSettings(), "1.0.0", client, tempRoot);

            await Assert.ThrowsAsync<InvalidDataException>(() => updater.DownloadAndStageAsync(release));
            Assert.Empty(Directory.GetDirectories(tempRoot));
        }
        finally
        {
            if (Directory.Exists(tempRoot))
            {
                Directory.Delete(tempRoot, recursive: true);
            }
        }
    }

    [Fact]
    public async Task DownloadAndStageAsync_RejectsZipSlipTraversal()
    {
        var tempRoot = CreateTempDirectory();
        try
        {
            var zipBytes = CreateInstallerZipBytes(maliciousEntryName: "../../escaped.txt");
            var hash = ComputeSha256Hex(zipBytes);
            var zipUrl = "https://github.com/o/r/releases/download/v1.2.0/Crush80FirmwareInstaller-v1.2.0-win-x64.zip";

            var release = new GitHubReleaseInfo(
                TagName: "v1.2.0",
                Name: "v1.2.0",
                Body: "",
                HtmlUrl: "",
                IsPrerelease: false,
                PublishedAt: null,
                Asset: new ReleaseAssetInfo("Crush80FirmwareInstaller-v1.2.0-win-x64.zip", zipUrl, zipBytes.Length, $"sha256:{hash}"),
                ChecksumAsset: null);

            var handler = new StubHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new ByteArrayContent(zipBytes)
            });
            using var client = new HttpClient(handler);
            using var updater = new GitHubReleaseUpdater(new UpdateSettings(), "1.0.0", client, tempRoot);

            await Assert.ThrowsAsync<InvalidDataException>(() => updater.DownloadAndStageAsync(release));
            Assert.False(File.Exists(Path.Combine(tempRoot, "escaped.txt")));
            Assert.Empty(Directory.GetDirectories(tempRoot));
        }
        finally
        {
            if (Directory.Exists(tempRoot))
            {
                Directory.Delete(tempRoot, recursive: true);
            }
        }
    }

    [Fact]
    public async Task DownloadAndStageAsync_RejectsArchiveMissingExeOrCatalog()
    {
        var tempRoot = CreateTempDirectory();
        try
        {
            var zipBytes = CreateInstallerZipBytes(includeExe: true, includeCatalog: false);
            var hash = ComputeSha256Hex(zipBytes);
            var zipUrl = "https://github.com/o/r/releases/download/v1.2.0/Crush80FirmwareInstaller-v1.2.0-win-x64.zip";

            var release = new GitHubReleaseInfo(
                TagName: "v1.2.0",
                Name: "v1.2.0",
                Body: "",
                HtmlUrl: "",
                IsPrerelease: false,
                PublishedAt: null,
                Asset: new ReleaseAssetInfo("Crush80FirmwareInstaller-v1.2.0-win-x64.zip", zipUrl, zipBytes.Length, $"sha256:{hash}"),
                ChecksumAsset: null);

            var handler = new StubHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new ByteArrayContent(zipBytes)
            });
            using var client = new HttpClient(handler);
            using var updater = new GitHubReleaseUpdater(new UpdateSettings(), "1.0.0", client, tempRoot);

            await Assert.ThrowsAsync<InvalidDataException>(() => updater.DownloadAndStageAsync(release));
            Assert.Empty(Directory.GetDirectories(tempRoot));
        }
        finally
        {
            if (Directory.Exists(tempRoot))
            {
                Directory.Delete(tempRoot, recursive: true);
            }
        }
    }

    #endregion

    #region UpdateApplier Tests

    [Fact]
    public void UpdateApplier_CliArgsRoundTrip_PreservesSpacesInPaths()
    {
        var request = new UpdateApplyRequest(
            ParentPid: 4242,
            SourceDirectory: @"C:\Users\Test User\AppData\Local\Crush80FirmwareInstaller\updates\staging",
            TargetDirectory: @"C:\Program Files\Crush 80 Installer",
            ExecutableName: "Crush80FirmwareInstaller.exe",
            UpdateRootDirectory: @"C:\Users\Test User\AppData\Local\Crush80FirmwareInstaller\updates\update-v1.2.0",
            PreviousVersion: "v1.0.0");

        var args = UpdateApplier.BuildApplyArguments(request).ToArray();
        Assert.True(UpdateApplier.TryParseApplyArgs(args, out var parsed));
        Assert.Equal(request, parsed);

        var cleanupArgs = new[]
        {
            UpdateApplier.CleanupUpdateFlag, request.UpdateRootDirectory!,
            UpdateApplier.UpdatedFromFlag, "v1.0.0"
        };
        Assert.True(UpdateApplier.TryParseCleanupArgs(cleanupArgs, out var cleanupDir, out var updatedFrom));
        Assert.Equal(request.UpdateRootDirectory, cleanupDir);
        Assert.Equal("v1.0.0", updatedFrom);
    }

    [Fact]
    public void UpdateApplier_ApplyUpdate_ReplacesFilesAndPreservesUnrelatedFiles()
    {
        var root = CreateTempDirectory();
        try
        {
            var source = Path.Combine(root, "source");
            var target = Path.Combine(root, "target");
            var backup = Path.Combine(root, "backup");

            Directory.CreateDirectory(Path.Combine(source, "firmware"));
            Directory.CreateDirectory(Path.Combine(source, "SignalRGB"));
            Directory.CreateDirectory(Path.Combine(target, "firmware"));

            File.WriteAllText(Path.Combine(target, "Crush80FirmwareInstaller.exe"), "old-exe");
            File.WriteAllText(Path.Combine(target, "firmware-catalog.json"), "old-catalog");
            File.WriteAllText(Path.Combine(target, "firmware", "v2_patched.bin"), "old-fw");
            File.WriteAllText(Path.Combine(target, "unrelated-user-notes.txt"), "keep-me");

            File.WriteAllText(Path.Combine(source, "Crush80FirmwareInstaller.exe"), "new-exe");
            File.WriteAllText(Path.Combine(source, "firmware-catalog.json"), "new-catalog");
            File.WriteAllText(Path.Combine(source, "firmware", "v2_patched.bin"), "new-fw");
            File.WriteAllText(Path.Combine(source, "SignalRGB", "WobkeyCrush80_v3.js"), "new-plugin");

            var result = UpdateApplier.ApplyUpdate(source, target, backup, retryCount: 1, retryDelayMs: 10);

            Assert.True(result.Success);
            Assert.Equal(4, result.FilesCopied);
            Assert.Equal("new-exe", File.ReadAllText(Path.Combine(target, "Crush80FirmwareInstaller.exe")));
            Assert.Equal("new-catalog", File.ReadAllText(Path.Combine(target, "firmware-catalog.json")));
            Assert.Equal("new-fw", File.ReadAllText(Path.Combine(target, "firmware", "v2_patched.bin")));
            Assert.Equal("new-plugin", File.ReadAllText(Path.Combine(target, "SignalRGB", "WobkeyCrush80_v3.js")));
            Assert.Equal("keep-me", File.ReadAllText(Path.Combine(target, "unrelated-user-notes.txt")));
        }
        finally
        {
            if (Directory.Exists(root))
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }

    [Fact]
    public void UpdateApplier_ApplyUpdate_RollsBackWhenTargetFileIsLocked()
    {
        var root = CreateTempDirectory();
        try
        {
            var source = Path.Combine(root, "source");
            var target = Path.Combine(root, "target");
            var backup = Path.Combine(root, "backup");

            Directory.CreateDirectory(source);
            Directory.CreateDirectory(target);

            File.WriteAllText(Path.Combine(target, "a-catalog.json"), "original-catalog");
            var lockedPath = Path.Combine(target, "z-locked.exe");
            File.WriteAllText(lockedPath, "original-exe");

            File.WriteAllText(Path.Combine(source, "a-catalog.json"), "new-catalog");
            File.WriteAllText(Path.Combine(source, "b-new-file.txt"), "new-extra");
            File.WriteAllText(Path.Combine(source, "z-locked.exe"), "new-exe");

            using var lockStream = new FileStream(lockedPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None);

            var result = UpdateApplier.ApplyUpdate(source, target, backup, retryCount: 1, retryDelayMs: 10);

            Assert.False(result.Success);
            Assert.True(result.RolledBack);
            Assert.Equal("original-catalog", File.ReadAllText(Path.Combine(target, "a-catalog.json")));
            Assert.False(File.Exists(Path.Combine(target, "b-new-file.txt")));
        }
        finally
        {
            if (Directory.Exists(root))
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }

    [Fact]
    public async Task UpdateApplier_CleanupUpdateDirectoryAsync_DeletesTargetAndStaleFolders()
    {
        var root = CreateTempDirectory();
        try
        {
            var specific = Path.Combine(root, "update-v1.1.0");
            var stale = Path.Combine(root, "update-stale");
            var fresh = Path.Combine(root, "update-fresh");

            Directory.CreateDirectory(specific);
            Directory.CreateDirectory(stale);
            Directory.CreateDirectory(fresh);

            File.WriteAllText(Path.Combine(specific, "temp.txt"), "x");
            File.WriteAllText(Path.Combine(stale, "old.txt"), "y");
            File.WriteAllText(Path.Combine(fresh, "keep.txt"), "z");

            Directory.SetCreationTimeUtc(stale, DateTime.UtcNow.AddDays(-2));
            Directory.SetCreationTimeUtc(fresh, DateTime.UtcNow);

            await UpdateApplier.CleanupUpdateDirectoryAsync(specific, root, TimeSpan.FromHours(24));

            Assert.False(Directory.Exists(specific));
            Assert.False(Directory.Exists(stale));
            Assert.True(Directory.Exists(fresh));
        }
        finally
        {
            if (Directory.Exists(root))
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }

    #endregion

    #region CatalogLoader UpdateSettings Tests

    [Fact]
    public void CatalogLoader_UsesDefaultUpdateSettingsWhenOmitted()
    {
        var root = CreateTempDirectory();
        try
        {
            File.WriteAllText(Path.Combine(root, CatalogLoader.FileName), """
                {
                  "devices": [
                    { "id": "d1", "name": "Dev", "vendorId": "0x320F", "productId": "0x5055", "usagePage": "0xFFEF" }
                  ],
                  "firmware": [
                    { "id": "f1", "targetId": "d1", "name": "FW", "version": "1.0", "file": "fw.bin" }
                  ]
                }
                """);

            var loaded = CatalogLoader.Load(root);

            Assert.True(loaded.Catalog.Updates.Enabled);
            Assert.True(loaded.Catalog.Updates.CheckOnStartup);
            Assert.Equal("Desz01ate", loaded.Catalog.Updates.GitHubOwner);
            Assert.Equal("Wobkey_Crush_80_Patched_Firmware", loaded.Catalog.Updates.GitHubRepo);
        }
        finally
        {
            if (Directory.Exists(root))
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }

    [Fact]
    public void CatalogLoader_DeserializesCustomUpdateSettingsAndRejectsInvalidRepo()
    {
        var root = CreateTempDirectory();
        try
        {
            File.WriteAllText(Path.Combine(root, CatalogLoader.FileName), """
                {
                  "updates": {
                    "enabled": true,
                    "checkOnStartup": false,
                    "gitHubOwner": "custom-owner",
                    "gitHubRepo": "custom-repo",
                    "includePrereleases": true
                  },
                  "devices": [
                    { "id": "d1", "name": "Dev", "vendorId": "0x320F", "productId": "0x5055", "usagePage": "0xFFEF" }
                  ],
                  "firmware": [
                    { "id": "f1", "targetId": "d1", "name": "FW", "version": "1.0", "file": "fw.bin" }
                  ]
                }
                """);

            var loaded = CatalogLoader.Load(root);
            Assert.False(loaded.Catalog.Updates.CheckOnStartup);
            Assert.Equal("custom-owner", loaded.Catalog.Updates.GitHubOwner);
            Assert.Equal("custom-repo", loaded.Catalog.Updates.GitHubRepo);
            Assert.True(loaded.Catalog.Updates.IncludePrereleases);

            File.WriteAllText(Path.Combine(root, CatalogLoader.FileName), """
                {
                  "updates": {
                    "enabled": true,
                    "gitHubOwner": "bad/owner",
                    "gitHubRepo": "custom-repo"
                  },
                  "devices": [
                    { "id": "d1", "name": "Dev", "vendorId": "0x320F", "productId": "0x5055", "usagePage": "0xFFEF" }
                  ],
                  "firmware": [
                    { "id": "f1", "targetId": "d1", "name": "FW", "version": "1.0", "file": "fw.bin" }
                  ]
                }
                """);

            Assert.Throws<InvalidDataException>(() => CatalogLoader.Load(root));
        }
        finally
        {
            if (Directory.Exists(root))
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }

    #endregion
}

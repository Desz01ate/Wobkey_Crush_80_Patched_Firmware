using System.Globalization;
using System.Reflection;
using System.Text;

namespace Crush80FirmwareInstaller;

public readonly struct AppVersion : IComparable<AppVersion>, IEquatable<AppVersion>
{
    public int Major { get; }
    public int Minor { get; }
    public int Patch { get; }
    public int Revision { get; }
    public string Prerelease { get; }
    public string DisplayString { get; }

    private AppVersion(int major, int minor, int patch, int revision, string prerelease, string displayString)
    {
        Major = major;
        Minor = minor;
        Patch = patch;
        Revision = revision;
        Prerelease = prerelease;
        DisplayString = displayString;
    }

    public static bool TryParse(string? input, out AppVersion version)
    {
        version = default;
        if (string.IsNullOrWhiteSpace(input))
        {
            return false;
        }

        var trimmed = input.Trim();
        var plusIndex = trimmed.IndexOf('+');
        if (plusIndex >= 0)
        {
            trimmed = trimmed[..plusIndex];
        }

        var normalized = StripKnownPrefix(trimmed);
        if (string.IsNullOrWhiteSpace(normalized))
        {
            return false;
        }

        var dashIndex = normalized.IndexOf('-');
        string corePart;
        string prereleasePart;
        if (dashIndex >= 0)
        {
            corePart = normalized[..dashIndex];
            prereleasePart = normalized[(dashIndex + 1)..];
            if (string.IsNullOrWhiteSpace(prereleasePart))
            {
                return false;
            }

            var preIdentifiers = prereleasePart.Split('.');
            foreach (var identifier in preIdentifiers)
            {
                if (string.IsNullOrWhiteSpace(identifier))
                {
                    return false;
                }
            }
        }
        else
        {
            corePart = normalized;
            prereleasePart = string.Empty;
        }

        var segments = corePart.Split('.');
        if (segments.Length < 2 || segments.Length > 4)
        {
            return false;
        }

        Span<int> numbers = stackalloc int[4];
        for (var i = 0; i < segments.Length; i++)
        {
            if (string.IsNullOrEmpty(segments[i]) ||
                !int.TryParse(segments[i], NumberStyles.None, CultureInfo.InvariantCulture, out numbers[i]) ||
                numbers[i] < 0)
            {
                return false;
            }
        }

        var display = $"v{trimmed.TrimStart('v', 'V')}";
        if (trimmed.StartsWith("installer-", StringComparison.OrdinalIgnoreCase))
        {
            display = trimmed;
        }

        version = new AppVersion(
            numbers[0],
            numbers[1],
            segments.Length >= 3 ? numbers[2] : 0,
            segments.Length >= 4 ? numbers[3] : 0,
            prereleasePart,
            display);
        return true;
    }

    private static string StripKnownPrefix(string value)
    {
        if (value.StartsWith("installer-v", StringComparison.OrdinalIgnoreCase))
        {
            return value["installer-v".Length..];
        }

        if (value.StartsWith("installer-", StringComparison.OrdinalIgnoreCase))
        {
            return value["installer-".Length..];
        }

        if (value.StartsWith("v", StringComparison.OrdinalIgnoreCase))
        {
            return value[1..];
        }

        return value;
    }

    public int CompareTo(AppVersion other)
    {
        var cmp = Major.CompareTo(other.Major);
        if (cmp != 0)
        {
            return cmp;
        }

        cmp = Minor.CompareTo(other.Minor);
        if (cmp != 0)
        {
            return cmp;
        }

        cmp = Patch.CompareTo(other.Patch);
        if (cmp != 0)
        {
            return cmp;
        }

        cmp = Revision.CompareTo(other.Revision);
        if (cmp != 0)
        {
            return cmp;
        }

        var thisEmpty = string.IsNullOrEmpty(Prerelease);
        var otherEmpty = string.IsNullOrEmpty(other.Prerelease);
        if (thisEmpty && otherEmpty)
        {
            return 0;
        }

        // Stable release has higher precedence than a prerelease.
        if (thisEmpty)
        {
            return 1;
        }

        if (otherEmpty)
        {
            return -1;
        }

        var leftTokens = Prerelease.Split('.');
        var rightTokens = other.Prerelease.Split('.');
        var count = Math.Min(leftTokens.Length, rightTokens.Length);
        for (var i = 0; i < count; i++)
        {
            var left = leftTokens[i];
            var right = rightTokens[i];
            var leftIsNum = TryParseNumericIdentifier(left, out var leftNum);
            var rightIsNum = TryParseNumericIdentifier(right, out var rightNum);

            if (leftIsNum && rightIsNum)
            {
                cmp = leftNum.CompareTo(rightNum);
            }
            else if (leftIsNum)
            {
                cmp = -1;
            }
            else if (rightIsNum)
            {
                cmp = 1;
            }
            else
            {
                cmp = string.Compare(left, right, StringComparison.Ordinal);
            }

            if (cmp != 0)
            {
                return cmp;
            }
        }

        return leftTokens.Length.CompareTo(rightTokens.Length);
    }

    private static bool TryParseNumericIdentifier(string token, out long value)
    {
        value = 0;
        if (string.IsNullOrEmpty(token))
        {
            return false;
        }

        foreach (var c in token)
        {
            if (c < '0' || c > '9')
            {
                return false;
            }
        }

        return long.TryParse(token, NumberStyles.None, CultureInfo.InvariantCulture, out value);
    }

    public bool Equals(AppVersion other) =>
        Major == other.Major &&
        Minor == other.Minor &&
        Patch == other.Patch &&
        Revision == other.Revision &&
        string.Equals(Prerelease, other.Prerelease, StringComparison.Ordinal);

    public override bool Equals(object? obj) => obj is AppVersion other && Equals(other);

    public override int GetHashCode() =>
        HashCode.Combine(Major, Minor, Patch, Revision, Prerelease);

    public override string ToString() => DisplayString;

    public static bool operator ==(AppVersion left, AppVersion right) => left.Equals(right);
    public static bool operator !=(AppVersion left, AppVersion right) => !left.Equals(right);
    public static bool operator <(AppVersion left, AppVersion right) => left.CompareTo(right) < 0;
    public static bool operator <=(AppVersion left, AppVersion right) => left.CompareTo(right) <= 0;
    public static bool operator >(AppVersion left, AppVersion right) => left.CompareTo(right) > 0;
    public static bool operator >=(AppVersion left, AppVersion right) => left.CompareTo(right) >= 0;
}

public static class AppVersionInfo
{
    public static string GetCurrentVersionRaw(Assembly? assembly = null)
    {
        var target = assembly ?? Assembly.GetEntryAssembly() ?? typeof(AppVersionInfo).Assembly;
        var informational = target.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
        if (!string.IsNullOrWhiteSpace(informational))
        {
            return informational.Trim();
        }

        return target.GetName().Version?.ToString() ?? "0.0.0";
    }

    public static string GetCurrentVersionDisplay(Assembly? assembly = null)
    {
        var raw = GetCurrentVersionRaw(assembly);
        var plusIndex = raw.IndexOf('+');
        var stripped = plusIndex >= 0 ? raw[..plusIndex].Trim() : raw.Trim();
        if (AppVersion.TryParse(stripped, out var parsed))
        {
            return parsed.DisplayString;
        }

        return string.IsNullOrWhiteSpace(stripped) ? "v0.0.0" : stripped;
    }

    public static string SanitizeForUserAgent(string version)
    {
        if (string.IsNullOrWhiteSpace(version))
        {
            return "1.0.0";
        }

        var builder = new StringBuilder(version.Length);
        foreach (var ch in version.Trim())
        {
            if (char.IsAsciiLetterOrDigit(ch) || ch is '.' or '-' or '_')
            {
                builder.Append(ch);
            }
        }

        return builder.Length > 0 ? builder.ToString() : "1.0.0";
    }
}

// Runtime OS capability checks keep one helper binary working on Windows 7 and later.
using System.Runtime.InteropServices;

namespace DeepSeek.Cua.Windows;

internal static class WindowsSupport
{
    private static readonly Version Current = ReadVersion();

    /// <summary>Windows 7 SP1 (NT 6.1) is the oldest supported desktop version.</summary>
    internal static bool IsWindows7OrLater => Current >= new Version(6, 1);

    /// <summary>WinRT, AppsFolder, and <c>GetApplicationUserModelId</c> exist from Windows 8 (NT 6.2).</summary>
    internal static bool SupportsWinRt => Current >= new Version(6, 2);

    /// <summary>The shell AppsFolder and packaged application catalog exist from Windows 8 (NT 6.2).</summary>
    internal static bool SupportsAppsFolder => Current >= new Version(6, 2);

    /// <summary>Windows Graphics Capture is available from Windows 10 version 1803 (build 17134).</summary>
    internal static bool SupportsGraphicsCapture => Current >= new Version(10, 0, 17134);

    /// <summary><c>PW_RENDERFULLCONTENT</c> exists from Windows 8.1 (NT 6.3).</summary>
    internal static bool SupportsFullContentPrintWindow => Current >= new Version(6, 3);

    private static Version ReadVersion()
    {
        var info = new OsVersionInfo { Size = Marshal.SizeOf(typeof(OsVersionInfo)) };
        if (RtlGetVersion(ref info) == 0) return new Version(info.Major, info.Minor, info.Build);
        var fallback = Environment.OSVersion.Version;
        return new Version(fallback.Major, fallback.Minor, Math.Max(fallback.Build, 0));
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct OsVersionInfo
    {
        internal int Size;
        internal int Major;
        internal int Minor;
        internal int Build;
        internal int PlatformId;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
        internal string? ServicePack;
    }

    [DllImport("ntdll.dll")]
    private static extern int RtlGetVersion(ref OsVersionInfo info);
}

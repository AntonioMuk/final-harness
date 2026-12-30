// Native desktop operations keep physical pixels and process identity at the Windows edge.
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.WindowsAPICodePack.Shell.PropertySystem;
using Forms = System.Windows.Forms;

namespace DeepSeek.Cua.Windows;

internal static class Win32
{
    internal const int SM_CXDOUBLECLK = 36;
    internal const int SM_CYDOUBLECLK = 37;
    internal const int SM_XVIRTUALSCREEN = 76;
    internal const int SM_YVIRTUALSCREEN = 77;
    internal const int SM_CXVIRTUALSCREEN = 78;
    internal const int SM_CYVIRTUALSCREEN = 79;

    internal const uint GA_ROOT = 2;
    internal const int GCL_STYLE = -26;
    internal const uint CS_DBLCLKS = 0x0008;

    internal const uint CWP_SKIPINVISIBLE = 0x0001;
    internal const uint CWP_SKIPDISABLED = 0x0002;
    internal const uint CWP_SKIPTRANSPARENT = 0x0004;

    internal const uint WM_MOUSEMOVE = 0x0200;

    internal const uint MOUSEEVENTF_MOVE = 0x0001;
    internal const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    internal const uint MOUSEEVENTF_LEFTUP = 0x0004;
    internal const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    internal const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    internal const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    internal const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    internal const uint MOUSEEVENTF_WHEEL = 0x0800;
    internal const uint MOUSEEVENTF_HWHEEL = 0x1000;
    internal const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
    internal const uint MOUSEEVENTF_ABSOLUTE = 0x8000;
    internal const uint MK_LBUTTON = 0x0001;
    internal const uint MK_RBUTTON = 0x0002;
    internal const uint MK_SHIFT = 0x0004;
    internal const uint MK_CONTROL = 0x0008;
    internal const uint MK_MBUTTON = 0x0010;
    internal const int RpcEChangedMode = unchecked((int)0x80010106);
    private const int AppModelErrorNoApplication = 15703;
    private const int EInvalidArgument = unchecked((int)0x80070057);

    private delegate uint GetDpiForWindowFn(nint window);
    private delegate uint GetDpiForSystemFn();
    private delegate nint SetThreadDpiAwarenessContextFn(nint context);
    private delegate int GetDpiForMonitorFn(nint monitor, int dpiType, out uint dpiX, out uint dpiY);
    private delegate int GetApplicationUserModelIdFn(nint process, ref uint length, StringBuilder? value);
    private delegate int SHGetPropertyStoreForWindowFn(nint window, ref Guid id,
        [MarshalAs(UnmanagedType.Interface)] out IPropertyStore? store);

    private static readonly Lazy<GetDpiForWindowFn?> GetDpiForWindowExport =
        new(() => FindExport<GetDpiForWindowFn>("user32.dll", "GetDpiForWindow"));
    private static readonly Lazy<GetDpiForSystemFn?> GetDpiForSystemExport =
        new(() => FindExport<GetDpiForSystemFn>("user32.dll", "GetDpiForSystem"));
    private static readonly Lazy<SetThreadDpiAwarenessContextFn?> SetThreadDpiAwarenessContextExport =
        new(() => FindExport<SetThreadDpiAwarenessContextFn>("user32.dll", "SetThreadDpiAwarenessContext"));
    private static readonly Lazy<GetDpiForMonitorFn?> GetDpiForMonitorExport =
        new(() => FindExport<GetDpiForMonitorFn>("shcore.dll", "GetDpiForMonitor"));
    private static readonly Lazy<GetApplicationUserModelIdFn?> GetApplicationUserModelIdExport =
        new(() => FindExport<GetApplicationUserModelIdFn>("kernel32.dll", "GetApplicationUserModelId"));
    private static readonly Lazy<SHGetPropertyStoreForWindowFn?> SHGetPropertyStoreForWindowExport =
        new(() => FindExport<SHGetPropertyStoreForWindowFn>("shell32.dll", "SHGetPropertyStoreForWindow"));
    private static readonly Lazy<uint> SystemDpiValue = new(ReadSystemDpi);

    private static T? FindExport<T>(string module, string name) where T : Delegate
    {
        var library = LoadLibraryW(module);
        if (library == 0) return null;
        var address = GetProcAddress(library, name);
        return address == 0 ? null : (T)Marshal.GetDelegateForFunctionPointer(address, typeof(T));
    }

    /// <summary>Per-window DPI with a Windows 7 fallback to the system DPI.</summary>
    internal static uint GetDpiForWindow(nint window)
    {
        if (window != 0 && GetDpiForWindowExport.Value is { } exported)
        {
            var dpi = exported(window);
            if (dpi != 0) return dpi;
        }
        if (window != 0 && GetDpiForMonitorExport.Value is { } monitorDpi)
        {
            var monitor = MonitorFromWindow(window, 2);
            if (monitor != 0 && monitorDpi(monitor, 0, out var x, out _) == 0 && x != 0) return x;
        }
        return GetDpiForSystem();
    }

    /// <summary>System DPI with a Windows 7 fallback to the screen device context.</summary>
    internal static uint GetDpiForSystem()
    {
        if (GetDpiForSystemExport.Value is { } exported)
        {
            var dpi = exported();
            if (dpi != 0) return dpi;
        }
        return SystemDpiValue.Value;
    }

    private static uint ReadSystemDpi()
    {
        var dc = GetDC(0);
        if (dc == 0) return 96;
        try
        {
            var dpi = GetDeviceCaps(dc, 88);
            return dpi > 0 ? (uint)dpi : 96;
        }
        finally { ReleaseDC(0, dc); }
    }

    /// <summary>Switches the calling thread to per-monitor DPI context where Windows supports it.</summary>
    internal static void UsePerMonitorDpiThreadContext()
    {
        _ = SetThreadDpiAwarenessContextExport.Value?.Invoke(-4);
    }

    /// <summary>Initializes COM for a multi-threaded apartment on every supported Windows version.</summary>
    /// <returns>True when the caller must balance initialization with <see cref="CoUninitialize"/>.</returns>
    internal static bool InitializeMultithreadedCom()
    {
        var hr = CoInitializeEx(0, 0);
        if (hr == RpcEChangedMode) return false;
        Marshal.ThrowExceptionForHR(hr);
        return true;
    }

    internal static void UninitializeCom() => CoUninitialize();

    internal static int GetApplicationUserModelId(nint process, ref uint length, StringBuilder? value)
        => GetApplicationUserModelIdExport.Value is { } read ? read(process, ref length, value) : AppModelErrorNoApplication;

    internal static int SHGetPropertyStoreForWindow(nint window, ref Guid id, out IPropertyStore? store)
    {
        if (SHGetPropertyStoreForWindowExport.Value is { } read) return read(window, ref id, out store);
        store = null;
        return EInvalidArgument;
    }

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] internal static extern nint GetWindowLongPtr(nint window, int index);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool GetCursorPos(out Point point);
    internal delegate bool WindowVisitor(nint window, nint parameter);

    [StructLayout(LayoutKind.Sequential)] internal struct Point
    {
        internal int X, Y;

        internal Point AtDpi(uint from, uint to) => new()
        {
            X = (int)Math.Round((double)X * to / from),
            Y = (int)Math.Round((double)Y * to / from),
        };
    }
    [StructLayout(LayoutKind.Sequential)] internal struct Rect
    {
        internal int Left, Top, Right, Bottom;
        internal int Width => Right - Left;
        internal int Height => Bottom - Top;

        internal Point FromCenter(int dx, int dy) => new()
        {
            X = (int)Math.Max(Left, Math.Min(Right - 1L, Left + Width / 2L + dx)),
            Y = (int)Math.Max(Top, Math.Min(Bottom - 1L, Top + Height / 2L + dy)),
        };
    }
    [StructLayout(LayoutKind.Sequential)] internal struct GuiThreadInfo
    {
        internal uint Size, Flags;
        internal nint Active, Focus, Capture, MenuOwner, MoveSize, Caret;
        internal Rect CaretRect;
    }
    [StructLayout(LayoutKind.Sequential)] internal struct Input { internal uint Type; internal InputData Data; }
    [StructLayout(LayoutKind.Explicit)] internal struct InputData
    {
        [FieldOffset(0)] internal MouseInput Mouse;
        [FieldOffset(0)] internal KeyboardInput Keyboard;
    }
    [StructLayout(LayoutKind.Sequential)] internal struct MouseInput
    {
        internal int X, Y;
        internal uint Data, Flags, Time;
        internal nuint Extra;
    }
    [StructLayout(LayoutKind.Sequential)] internal struct KeyboardInput
    {
        internal ushort Key, Scan;
        internal uint Flags, Time;
        internal nuint Extra;
    }

    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool EnumWindows(WindowVisitor visitor, nint parameter);
    [DllImport("user32.dll")] internal static extern uint GetWindowThreadProcessId(nint window, out uint processId);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool IsWindow(nint window);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool IsWindowVisible(nint window);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool IsIconic(nint window);
    [DllImport("user32.dll")] internal static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] internal static extern nint GetAncestor(nint window, uint flags);
    [DllImport("user32.dll", EntryPoint = "GetClassNameW", CharSet = CharSet.Unicode, SetLastError = true)] internal static extern int GetClassName(nint window, StringBuilder name, int maximum);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern int GetWindowText(nint window, StringBuilder text, int maximum);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern int GetWindowTextLength(nint window);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool GetWindowRect(nint window, out Rect rectangle);
    [DllImport("dwmapi.dll")] internal static extern int DwmGetWindowAttribute(nint window, int attribute, out Rect rectangle, int size);
    [DllImport("dwmapi.dll")] internal static extern int DwmGetWindowAttribute(nint window, int attribute, out int value, int size);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool SetForegroundWindow(nint window);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool ShowWindowAsync(nint window, int command);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool GetGUIThreadInfo(uint thread, ref GuiThreadInfo info);
    [DllImport("kernel32.dll")] internal static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool AttachThreadInput(uint thread, uint targetThread, [MarshalAs(UnmanagedType.Bool)] bool attach);
    [DllImport("user32.dll", SetLastError = true)] internal static extern nint SetFocus(nint window);
    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool GetKeyboardState([Out] byte[] state);
    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool SetKeyboardState([In] byte[] state);
    [DllImport("user32.dll", SetLastError = true)] internal static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll", EntryPoint = "PostMessageW", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool PostMessage(nint window, uint message, nuint wParam, nint lParam);
    [DllImport("user32.dll", EntryPoint = "MapVirtualKeyExW")] internal static extern uint MapVirtualKeyEx(Forms.Keys key, uint mapType, nint layout);
    [DllImport("user32.dll")] internal static extern nint GetKeyboardLayout(uint thread);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern short VkKeyScanEx(char character, nint layout);
    [DllImport("user32.dll")] internal static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] internal static extern nint WindowFromPoint(Point point);
    [DllImport("user32.dll")] internal static extern nint ChildWindowFromPointEx(nint parent, Point point, uint flags);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool GetClientRect(nint window, out Rect rectangle);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool ClientToScreen(nint window, ref Point point);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool ScreenToClient(nint window, ref Point point);

    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool IsChild(nint parent, nint window);
    [DllImport("user32.dll")] internal static extern uint GetDoubleClickTime();
    [DllImport("user32.dll", EntryPoint = "GetClassLongPtrW")] internal static extern nuint GetClassLongPtr(nint window, int index);
    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool SystemParametersInfo(uint action, uint parameter, out uint value, uint flags);
    [DllImport("user32.dll", SetLastError = true)] internal static extern nint OpenInputDesktop(uint flags, [MarshalAs(UnmanagedType.Bool)] bool inherit, uint access);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool CloseDesktop(nint desktop);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool GetUserObjectInformation(nint handle, int index, StringBuilder value, int length, out int needed);
    [DllImport("wtsapi32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool WTSQuerySessionInformation(nint server, int session, int information, out nint buffer, out int bytes);
    [DllImport("wtsapi32.dll")] internal static extern void WTSFreeMemory(nint memory);

    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool OpenClipboard(nint owner);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool CloseClipboard();
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool EmptyClipboard();
    [DllImport("user32.dll")] internal static extern nint GetClipboardOwner();
    [DllImport("user32.dll")] internal static extern nint GetOpenClipboardWindow();
    [DllImport("user32.dll")] internal static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll", SetLastError = true)] internal static extern uint EnumClipboardFormats(uint previous);
    [DllImport("user32.dll", SetLastError = true)] internal static extern nint GetClipboardData(uint format);
    [DllImport("user32.dll", SetLastError = true)] internal static extern nint SetClipboardData(uint format, nint data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern uint RegisterClipboardFormat(string name);
    [DllImport("kernel32.dll", SetLastError = true)] internal static extern nint GlobalAlloc(uint flags, nuint bytes);
    [DllImport("kernel32.dll", SetLastError = true)] internal static extern nint GlobalLock(nint memory);
    [DllImport("kernel32.dll")] [return: MarshalAs(UnmanagedType.Bool)] internal static extern bool GlobalUnlock(nint memory);
    [DllImport("kernel32.dll", SetLastError = true)] internal static extern nuint GlobalSize(nint memory);
    [DllImport("kernel32.dll")] internal static extern nint GlobalFree(nint memory);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] internal static extern uint GetFinalPathNameByHandle(Microsoft.Win32.SafeHandles.SafeFileHandle file, StringBuilder path, uint length, uint flags);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern nint LoadLibraryW(string module);
    [DllImport("kernel32.dll", CharSet = CharSet.Ansi, ExactSpelling = true)] private static extern nint GetProcAddress(nint module, string name);
    [DllImport("ole32.dll")] private static extern int CoInitializeEx(nint reserved, uint coInit);
    [DllImport("ole32.dll")] private static extern void CoUninitialize();
    [DllImport("user32.dll")] internal static extern nint MonitorFromWindow(nint window, uint flags);
    [DllImport("user32.dll")] internal static extern nint GetDC(nint window);
    [DllImport("user32.dll")] internal static extern int ReleaseDC(nint window, nint dc);
    [DllImport("gdi32.dll")] internal static extern int GetDeviceCaps(nint dc, int index);

    [DllImport("kernel32.dll", EntryPoint = "QueryFullProcessImageNameW", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool QueryFullProcessImageName(nint process, uint flags, StringBuilder name, ref uint length);
    [DllImport("kernel32.dll", SetLastError = true)]
    internal static extern nint OpenProcess(uint access, [MarshalAs(UnmanagedType.Bool)] bool inherit, uint processId);
    [DllImport("kernel32.dll")] internal static extern nint GetCurrentProcess();
    [DllImport("advapi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool OpenProcessToken(nint process, uint access, out nint token);
    [DllImport("advapi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool GetTokenInformation(nint token, int information, nint buffer, uint length, out uint needed);
    [DllImport("advapi32.dll")] internal static extern nint GetSidSubAuthorityCount(nint sid);
    [DllImport("advapi32.dll")] internal static extern nint GetSidSubAuthority(nint sid, uint index);
    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool CloseHandle(nint handle);
    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool ProcessIdToSessionId(uint processId, out uint sessionId);
}

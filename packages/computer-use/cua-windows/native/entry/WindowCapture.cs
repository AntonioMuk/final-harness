// Window screenshots use Windows Graphics Capture when available and GDI on Windows 7.
using System.Globalization;
using System.Reflection;
using System.Runtime.InteropServices;
using DeepSeek.Cua.Protocol;

namespace DeepSeek.Cua.Windows;

internal sealed record CaptureImage(byte[] Png, int Width, int Height);

internal sealed class WindowCapture
{
    private static readonly Lazy<Func<nint, RequestContext, Task<CaptureImage>>?> GraphicsCapture = new(CreateGraphicsCapture);

    internal static bool IsSupported => WindowsSupport.IsWindows7OrLater;

    internal async Task<object> Capture(AppState app, WindowState window, RequestContext context)
    {
        var geometry = window.Geometry(app, context);
        var image = await CapturePixels(window.Handle, geometry, context);
        if (4 * ((image.Png.Length + 2L) / 3) > context.Config.MaxResponseBytes)
            throw new NativeFailure("NATIVE_RESPONSE_LIMIT", "The screenshot exceeds the configured response byte limit");
        context.Check();
        DesktopSession.RequireInteractive();
        var current = window.Geometry(app, context);
        if (current.Pixels.Width != geometry.Pixels.Width || current.Pixels.Height != geometry.Pixels.Height || current.Dpi != geometry.Dpi)
            throw new NativeFailure("WINDOW_CHANGED", "The window size or display scale changed during capture; capture the window again");
        window.Observe(current);
        return new
        {
            mimeType = "image/png", data = Convert.ToBase64String(image.Png),
            pixelWidth = image.Width, pixelHeight = image.Height,
            windowId = window.Id.ToString(CultureInfo.InvariantCulture),
            bounds = current.Bounds, coordinateSpace = "window-pixels",
        };
    }

    private static async Task<CaptureImage> CapturePixels(nint hwnd, WindowGeometry geometry, RequestContext context)
    {
        if (WindowsSupport.SupportsGraphicsCapture)
        {
            try
            {
                if (GraphicsCapture.Value is { } capture) return await capture(hwnd, context);
            }
            catch (Exception error) when (error is COMException or DllNotFoundException or EntryPointNotFoundException
                or TypeLoadException or PlatformNotSupportedException or UnauthorizedAccessException)
            {
                // A missing or disabled capture device falls back to GDI instead of losing screenshots.
            }
        }
        return GdiWindowCapture.Capture(hwnd, geometry, context);
    }

    // Resolve the WinRT capture implementation through metadata so Windows 7 never loads its WinRT types.
    private static Func<nint, RequestContext, Task<CaptureImage>>? CreateGraphicsCapture()
    {
        try
        {
            var type = typeof(WindowCapture).Assembly.GetType("DeepSeek.Cua.Windows.WgcWindowCapture", false);
            if (type is null) return null;
            const BindingFlags flags = BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public;
            var supported = type.GetMethod("IsSupported", flags, null, Type.EmptyTypes, null);
            if (supported is null || supported.ReturnType != typeof(bool) || supported.Invoke(null, null) is not true) return null;
            var capture = type.GetMethod("Capture", flags);
            return capture is null ? null
                : (Func<nint, RequestContext, Task<CaptureImage>>)Delegate.CreateDelegate(typeof(Func<nint, RequestContext, Task<CaptureImage>>), capture);
        }
        catch (Exception error) when (error is TypeLoadException or MissingMethodException or TargetInvocationException
            or DllNotFoundException or EntryPointNotFoundException or COMException or NotSupportedException or PlatformNotSupportedException)
        {
            return null;
        }
    }
}

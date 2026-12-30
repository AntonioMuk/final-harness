// GDI window capture for Windows 7, where Windows Graphics Capture is unavailable.
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using DeepSeek.Cua.Protocol;

namespace DeepSeek.Cua.Windows;

internal static class GdiWindowCapture
{
    private const uint SrcCopy = 0x00CC0020;
    private const int PwRenderFullContent = 0x00000002;

    internal static CaptureImage Capture(nint hwnd, WindowGeometry geometry, RequestContext context)
    {
        context.Check();
        if (Win32.IsIconic(hwnd))
            throw new NativeFailure("WINDOW_MINIMIZED", "Cannot capture a minimized window");
        if (!Win32.GetWindowRect(hwnd, out var windowRect) || windowRect.Width <= 0 || windowRect.Height <= 0)
            throw new NativeFailure("WINDOW_CHANGED", "The window has no usable capture size");
        var pixels = geometry.Pixels;
        if (pixels.Width <= 0 || pixels.Height <= 0)
            throw new NativeFailure("WINDOW_CHANGED", "The window has no usable capture size");
        var offsetX = pixels.Left - windowRect.Left;
        var offsetY = pixels.Top - windowRect.Top;

        using var output = new Bitmap(pixels.Width, pixels.Height, PixelFormat.Format32bppArgb);
        var captured = false;
        using (var windowBitmap = new Bitmap(windowRect.Width, windowRect.Height, PixelFormat.Format32bppArgb))
        {
            if (PrintWindow(hwnd, windowBitmap))
            {
                context.Check();
                captured = CopyCrop(windowBitmap, output, offsetX, offsetY) && HasPixels(output);
            }
        }
        if (!captured)
        {
            context.Check();
            captured = CopyWindowDc(hwnd, output, offsetX, offsetY) && HasPixels(output);
        }
        if (!captured)
        {
            context.Check();
            captured = CopyScreenDc(pixels, output);
        }
        if (!captured)
            throw new NativeFailure("UNSUPPORTED", "Windows could not capture the selected window on this system");
        context.Check();
        MakeOpaque(output);
        using var stream = new MemoryStream();
        output.Save(stream, ImageFormat.Png);
        return new CaptureImage(stream.ToArray(), output.Width, output.Height);
    }

    private static bool PrintWindow(nint hwnd, Bitmap bitmap)
    {
        using var graphics = Graphics.FromImage(bitmap);
        var hdc = graphics.GetHdc();
        try
        {
            if (PrintWindow(hwnd, hdc, 0)) return true;
            return WindowsSupport.SupportsFullContentPrintWindow && PrintWindow(hwnd, hdc, PwRenderFullContent);
        }
        finally { graphics.ReleaseHdc(hdc); }
    }

    private static bool CopyCrop(Bitmap source, Bitmap target, int offsetX, int offsetY)
    {
        if (offsetX < 0 || offsetY < 0 || offsetX + target.Width > source.Width || offsetY + target.Height > source.Height)
        {
            offsetX = 0;
            offsetY = 0;
        }
        return Copy(source, target, offsetX, offsetY);
    }

    private static bool CopyWindowDc(nint hwnd, Bitmap target, int offsetX, int offsetY)
    {
        var windowDc = GetWindowDC(hwnd);
        if (windowDc == 0) return false;
        try
        {
            using var graphics = Graphics.FromImage(target);
            var hdc = graphics.GetHdc();
            try { return BitBlt(hdc, 0, 0, target.Width, target.Height, windowDc, offsetX, offsetY, SrcCopy); }
            finally { graphics.ReleaseHdc(hdc); }
        }
        finally { ReleaseDC(hwnd, windowDc); }
    }

    private static bool CopyScreenDc(Win32.Rect pixels, Bitmap target)
    {
        var screenDc = GetDC(0);
        if (screenDc == 0) return false;
        try
        {
            using var graphics = Graphics.FromImage(target);
            var hdc = graphics.GetHdc();
            try { return BitBlt(hdc, 0, 0, target.Width, target.Height, screenDc, pixels.Left, pixels.Top, SrcCopy); }
            finally { graphics.ReleaseHdc(hdc); }
        }
        finally { ReleaseDC(0, screenDc); }
    }

    private static bool Copy(Bitmap source, Bitmap target, int offsetX, int offsetY)
    {
        using var sourceGraphics = Graphics.FromImage(source);
        using var targetGraphics = Graphics.FromImage(target);
        var sourceDc = sourceGraphics.GetHdc();
        var targetDc = targetGraphics.GetHdc();
        try { return BitBlt(targetDc, 0, 0, target.Width, target.Height, sourceDc, offsetX, offsetY, SrcCopy); }
        finally
        {
            targetGraphics.ReleaseHdc(targetDc);
            sourceGraphics.ReleaseHdc(sourceDc);
        }
    }

    // GDI drawing leaves the alpha byte untouched; PNG output must stay opaque for the host.
    private static void MakeOpaque(Bitmap bitmap)
    {
        var data = bitmap.LockBits(new Rectangle(0, 0, bitmap.Width, bitmap.Height), ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
        try
        {
            var stride = data.Stride;
            var bytes = new byte[stride * data.Height];
            Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
            for (var y = 0; y < data.Height; y++)
            {
                var row = y * stride;
                for (var x = 0; x < data.Width; x++) bytes[row + x * 4 + 3] = 0xFF;
            }
            Marshal.Copy(bytes, 0, data.Scan0, bytes.Length);
        }
        finally { bitmap.UnlockBits(data); }
    }

    private static bool HasPixels(Bitmap bitmap)
    {
        var data = bitmap.LockBits(new Rectangle(0, 0, bitmap.Width, bitmap.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            var stride = data.Stride;
            var bytes = new byte[stride * data.Height];
            Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
            for (var y = 0; y < data.Height; y++)
            {
                var row = y * stride;
                for (var x = 0; x < data.Width; x++)
                {
                    var index = row + x * 4;
                    if (bytes[index] != 0 || bytes[index + 1] != 0 || bytes[index + 2] != 0) return true;
                }
            }
            return false;
        }
        finally { bitmap.UnlockBits(data); }
    }

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool PrintWindow(nint window, nint dc, uint flags);

    [DllImport("user32.dll")] private static extern nint GetWindowDC(nint window);
    [DllImport("user32.dll")] private static extern int ReleaseDC(nint window, nint dc);
    [DllImport("user32.dll")] private static extern nint GetDC(nint window);
    [DllImport("gdi32.dll")] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool BitBlt(nint destination, int x, int y, int width, int height,
        nint source, int sourceX, int sourceY, uint rop);
}

param(
  [Parameter(Mandatory = $true)][int]$ProcessId,
  [int]$MaxWidth = 1400,
  [int]$X = 180,
  [int]$Y = 160
)

# Test-only helper: the picker windows start hidden and the production Tauri
# capability does not grant core:window:allow-show. Reveal the small windows of
# the freshly spawned test process through Win32 so CDP can drive a real
# visible picker without loosening the app's capability file.
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class R2WindowReveal {
  public delegate bool EnumProc(IntPtr hwnd, IntPtr lparam);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lparam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int command);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  public static string[] Reveal(int targetPid, int maxWidth, int x, int y) {
    var result = new List<string>();
    EnumWindows(delegate(IntPtr hwnd, IntPtr lparam) {
      uint pid;
      GetWindowThreadProcessId(hwnd, out pid);
      if ((int)pid != targetPid) return true;
      RECT rect;
      if (!GetWindowRect(hwnd, out rect)) return true;
      int width = rect.Right - rect.Left;
      int height = rect.Bottom - rect.Top;
      if (width <= 0 || width > maxWidth || height <= 0 || height > 1000) return true;
      // SW_SHOWNA + move/resize keeping the observed size.
      ShowWindow(hwnd, 8);
      SetWindowPos(hwnd, IntPtr.Zero, x, y, width, height, 0x0014);
      result.Add(width + "x" + height + "@" + x + "," + y);
      return true;
    }, IntPtr.Zero);
    return result.ToArray();
  }
}
"@
$shown = [R2WindowReveal]::Reveal($ProcessId, $MaxWidth, $X, $Y)
Write-Output ($shown -join " ")

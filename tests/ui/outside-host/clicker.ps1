# Physical clicks for the outside-host scenario: each input line "x y" is a
# system click at those screen coordinates (SetCursorPos + mouse_event), as in
# electron/probe/physicalClick.ps1. The type is compiled once at start, so a
# click lands within a few dozen milliseconds. The cursor goes back to where
# it was after every click. The answer names the top-level window that was
# under the point before the click (handle and process id), to tell where a
# click went when it did not arrive.

Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;

public class RinariUiInput {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }

  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
  [DllImport("user32.dll")] public static extern void mouse_event(
    uint flags, uint dx, uint dy, uint data, IntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);

  public const uint LEFTDOWN = 0x0002;
  public const uint LEFTUP = 0x0004;
}
'@

[Console]::Out.WriteLine('ready')
[Console]::Out.Flush()

while ($null -ne ($line = [Console]::In.ReadLine())) {
  $parts = $line.Trim().Split(' ')
  if ($parts.Length -lt 2) { continue }
  $origin = New-Object RinariUiInput+POINT
  [void][RinariUiInput]::GetCursorPos([ref]$origin)
  $at = New-Object RinariUiInput+POINT
  $at.X = [int]$parts[0]; $at.Y = [int]$parts[1]
  $root = [RinariUiInput]::GetAncestor([RinariUiInput]::WindowFromPoint($at), 2)
  $owner = [uint32]0
  [void][RinariUiInput]::GetWindowThreadProcessId($root, [ref]$owner)
  [void][RinariUiInput]::SetCursorPos($at.X, $at.Y)
  Start-Sleep -Milliseconds 30
  [RinariUiInput]::mouse_event([RinariUiInput]::LEFTDOWN, 0, 0, 0, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 30
  [RinariUiInput]::mouse_event([RinariUiInput]::LEFTUP, 0, 0, 0, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 30
  [void][RinariUiInput]::SetCursorPos($origin.X, $origin.Y)
  [Console]::Out.WriteLine("clicked $($root.ToInt64()) $owner")
  [Console]::Out.Flush()
}

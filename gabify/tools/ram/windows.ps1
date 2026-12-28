Add-Type 'using System;using System.Runtime.InteropServices;public class M{[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);[DllImport("user32.dll")]public static extern void mouse_event(uint f,uint x,uint y,uint d,int e);[DllImport("user32.dll")]public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int t,bool r);[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);[DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr h,int c);}'
Add-Type -AssemblyName System.Drawing,System.Windows.Forms
function Foto($n) { $b = New-Object Drawing.Bitmap 1024,768; $g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(0,0,0,0,$b.Size); $b.Save("$PWD\esito\$n.png") }
function Misura($n, $root) {
  $all = Get-CimInstance Win32_Process; $ids = @($root); $i = 0
  while ($i -lt $ids.Count) { $all | Where-Object { $_.ParentProcessId -eq $ids[$i] -and $ids -notcontains $_.ProcessId } | ForEach-Object { $ids += $_.ProcessId }; $i++ }
  $p = Get-CimInstance Win32_PerfRawData_PerfProc_Process | Where-Object { $ids -contains $_.IDProcess }
  $t = ($p | Measure-Object WorkingSetPrivate -Sum).Sum / 1MB
  "RAM windows | $n | {0:N0} MB | {1}" -f $t, (($p | ForEach-Object { "$($_.Name)={0:N0}" -f ($_.WorkingSetPrivate / 1MB) }) -join ' ')
}
New-Item -ItemType Directory -Force esito, "$env:APPDATA\com.gabibbus.bibus" | Out-Null
foreach ($tema in 'viola','angel') {
  $d = Get-Content "gabify/tools/ram/$tema.json" -Raw | ConvertFrom-Json; $d | Add-Member folders @("$PWD\brani")
  [IO.File]::WriteAllText("$env:APPDATA\com.gabibbus.bibus\settings.json", ($d | ConvertTo-Json -Depth 20 -Compress))
  $a = Start-Process .\Bibus-windows.exe -PassThru; Start-Sleep 30; $a.Refresh()
  [M]::MoveWindow($a.MainWindowHandle, 0, 0, 1020, 720, $true) | Out-Null; [M]::SetForegroundWindow($a.MainWindowHandle) | Out-Null; Start-Sleep 5
  Foto "windows-$tema-1"; Misura "$tema aperta" $a.Id
  [M]::SetCursorPos(420, 210) | Out-Null; [M]::mouse_event(2,0,0,0,0); [M]::mouse_event(4,0,0,0,0); Start-Sleep 30
  Foto "windows-$tema-2"; Misura "$tema suona" $a.Id
  if ($tema -eq 'viola') { [M]::ShowWindow($a.MainWindowHandle, 6) | Out-Null; Start-Sleep 60; Misura "$tema suona, ridotta a icona" $a.Id; [M]::ShowWindow($a.MainWindowHandle, 9) | Out-Null; Start-Sleep 240; Misura "$tema suona da 5 minuti" $a.Id }
  Stop-Process -Id $a.Id -Force; Start-Sleep 5
}

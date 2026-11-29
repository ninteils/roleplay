# Сборка программы для выкладки (например, на itch.io).
# Результат:
#   dist\Roleplay\                        — готовая папка программы (Roleplay.exe и всё нужное)
#   dist\Roleplay-<версия>-windows.zip    — этот архив и загружается на itch.io
# В сборку попадают ТОЛЬКО файлы программы: папка src, package.json, файлы Electron,
# инструкция и лицензии. Ничьих входов, чатов, картинок и журналов там нет: программа сама
# создаёт папку data рядом с Roleplay.exe только при первом запуске у пользователя. В конце
# скрипт ещё раз проверяет сборку и не создаёт архив, если найдёт что-то похожее на личные данные.
# Если вы проверяли программу прямо в dist\Roleplay, ваша папка data на время сборки
# откладывается в сторону и потом возвращается на место — в архив она не попадает.
# Запуск: двойной клик по «Собрать.cmd» в папке 999, или
#   powershell -ExecutionPolicy Bypass -File tools\build.ps1
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$pkg  = Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$ver  = $pkg.version
$wantElectron = ($pkg.devDependencies.electron -replace '[^\d\.]', '')

# Electron: своя папка node_modules (после npm install) или та, что уровнем выше
$dist = $null
foreach ($d in @((Join-Path $root 'node_modules\electron\dist'), (Join-Path (Split-Path -Parent $root) 'node_modules\electron\dist'))) {
  if (Test-Path (Join-Path $d 'electron.exe')) { $dist = $d; break }
}
if (-not $dist) { throw 'Не найден Electron. Откройте папку 999 в терминале и выполните: npm install' }
$haveElectron = (Get-Content (Join-Path $dist 'version') -Raw).Trim()
if ($wantElectron -and $haveElectron -ne $wantElectron) { Write-Warning "Electron $haveElectron, а в package.json указан $wantElectron" }

$outRoot = Join-Path $root 'dist'
$out = Join-Path $outRoot 'Roleplay'
$zip = Join-Path $outRoot "Roleplay-$ver-windows.zip"
$running = @(Get-Process -Name 'Roleplay' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($out, [StringComparison]::OrdinalIgnoreCase) })
if ($running.Count -gt 0) { throw "Сначала закройте программу «Ролеплей», запущенную из $out, и запустите сборку снова." }

# Если вы запускали программу прямо из dist\Roleplay, там лежит ваша папка data (вход в Grok,
# картинки). Откладываем её в сторону, а после сборки возвращаем на место.
$myData = Join-Path $out 'data'
$keep = $null
if (Test-Path $myData) {
  $keep = Join-Path $outRoot ('data-на-время-сборки-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
  Move-Item $myData $keep
}
try {
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
if (Test-Path $zip) { Remove-Item $zip -Force }
New-Item -ItemType Directory -Force $out | Out-Null

# 1. Файлы Electron, кроме исполняемого файла (свой сделаем ниже) и демо-приложения Electron
$skip = @('electron.exe', 'Roleplay.exe', 'LICENSE')
Get-ChildItem $dist -Force | Where-Object { $skip -notcontains $_.Name -and $_.Name -notlike '*.tmp' } | ForEach-Object {
  Copy-Item $_.FullName (Join-Path $out $_.Name) -Recurse -Force
}
$demo = Join-Path $out 'resources\default_app.asar'
if (Test-Path $demo) { Remove-Item $demo -Force }
Copy-Item (Join-Path $dist 'LICENSE') (Join-Path $out 'LICENSE.electron.txt')

# 2. Сама программа — в resources\app
$app = Join-Path $out 'resources\app'
New-Item -ItemType Directory -Force $app | Out-Null
Copy-Item (Join-Path $root 'src') (Join-Path $app 'src') -Recurse
$appPkg = [ordered]@{ name = $pkg.name; productName = $pkg.productName; version = $ver; description = $pkg.description; main = $pkg.main }
[IO.File]::WriteAllText((Join-Path $app 'package.json'), ($appPkg | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))

# 3. Roleplay.exe — копия electron.exe со своим значком и названием «Ролеплей»
if (-not ('ExeBrand' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class ExeBrand {
  static readonly IntPtr RT_ICON = (IntPtr)3, RT_GROUP_ICON = (IntPtr)14, RT_VERSION = (IntPtr)16;
  delegate bool NameProc(IntPtr m, IntPtr t, IntPtr n, IntPtr p);
  delegate bool LangProc(IntPtr m, IntPtr t, IntPtr n, ushort l, IntPtr p);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr LoadLibraryExW(string f, IntPtr h, uint flags);
  [DllImport("kernel32.dll")] static extern bool FreeLibrary(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool EnumResourceNamesW(IntPtr m, IntPtr t, NameProc cb, IntPtr p);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool EnumResourceLanguagesW(IntPtr m, IntPtr t, IntPtr n, LangProc cb, IntPtr p);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr BeginUpdateResourceW(string f, bool del);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool UpdateResourceW(IntPtr h, IntPtr t, IntPtr n, ushort l, byte[] d, uint s);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool EndUpdateResourceW(IntPtr h, bool discard);

  class Res { public object Name; public ushort Lang; }

  static IntPtr NamePtr(object name, out IntPtr toFree) {
    toFree = IntPtr.Zero;
    if (name is int) return (IntPtr)(int)name;
    toFree = Marshal.StringToHGlobalUni((string)name);
    return toFree;
  }

  static List<Res> List(IntPtr mod, IntPtr type) {
    var names = new List<object>();
    NameProc np = (m, t, n, p) => {
      long v = n.ToInt64();
      if ((v >> 16) == 0) names.Add((int)v); else names.Add(Marshal.PtrToStringUni(n));
      return true;
    };
    EnumResourceNamesW(mod, type, np, IntPtr.Zero);
    var res = new List<Res>();
    foreach (var name in names) {
      var nm = name;
      IntPtr free;
      IntPtr ptr = NamePtr(nm, out free);
      LangProc lp = (m, t, n, l, p) => { res.Add(new Res { Name = nm, Lang = l }); return true; };
      EnumResourceLanguagesW(mod, type, ptr, lp, IntPtr.Zero);
      if (free != IntPtr.Zero) Marshal.FreeHGlobal(free);
    }
    return res;
  }

  static void Upd(IntPtr h, IntPtr type, object name, ushort lang, byte[] data) {
    IntPtr free;
    IntPtr ptr = NamePtr(name, out free);
    try {
      if (!UpdateResourceW(h, type, ptr, lang, data, data == null ? 0u : (uint)data.Length))
        throw new Exception("UpdateResource: ошибка " + Marshal.GetLastWin32Error());
    } finally { if (free != IntPtr.Zero) Marshal.FreeHGlobal(free); }
  }

  static void Pad(BinaryWriter w) { while (w.BaseStream.Length % 4 != 0) w.Write((byte)0); }

  // узел VS_VERSIONINFO: длина, длина значения, тип, ключ, выравнивание, значение, дочерние узлы
  static byte[] Node(string key, byte[] value, int valueLen, ushort type, List<byte[]> children) {
    var ms = new MemoryStream(); var w = new BinaryWriter(ms);
    w.Write((ushort)0); w.Write((ushort)valueLen); w.Write(type);
    w.Write(Encoding.Unicode.GetBytes(key + "\0")); Pad(w);
    if (value != null) w.Write(value);
    if (children != null) foreach (var c in children) { Pad(w); w.Write(c); }
    var b = ms.ToArray();
    BitConverter.GetBytes((ushort)b.Length).CopyTo(b, 0);
    return b;
  }
  static byte[] Str(string k, string v) { return Node(k, Encoding.Unicode.GetBytes(v + "\0"), v.Length + 1, 1, null); }

  static byte[] Version(string title, string file, string ver) {
    var parts = (ver + ".0.0.0").Split('.');
    ushort a = ushort.Parse(parts[0]), b = ushort.Parse(parts[1]), c = ushort.Parse(parts[2]), d = ushort.Parse(parts[3]);
    var fx = new MemoryStream(); var w = new BinaryWriter(fx);
    uint ms = ((uint)a << 16) | b, ls = ((uint)c << 16) | d;
    w.Write(0xFEEF04BDu); w.Write(0x00010000u); w.Write(ms); w.Write(ls); w.Write(ms); w.Write(ls);
    w.Write(0x3Fu); w.Write(0u); w.Write(0x40004u); w.Write(1u); w.Write(0u); w.Write(0u); w.Write(0u);
    string v = a + "." + b + "." + c + "." + d;
    var strings = new List<byte[]> {
      Str("FileDescription", title), Str("FileVersion", v), Str("InternalName", file),
      Str("OriginalFilename", file), Str("ProductName", title), Str("ProductVersion", v) };
    var table = Node("040904b0", null, 0, 1, strings);
    var sfi = Node("StringFileInfo", null, 0, 1, new List<byte[]> { table });
    var tr = Node("Translation", BitConverter.GetBytes(0x04B00409u), 4, 0, null);
    var vfi = Node("VarFileInfo", null, 0, 1, new List<byte[]> { tr });
    return Node("VS_VERSION_INFO", fx.ToArray(), 52, 0, new List<byte[]> { sfi, vfi });
  }

  public static string Apply(string exe, string ico, string title, string file, string ver) {
    IntPtr mod = LoadLibraryExW(exe, IntPtr.Zero, 0x2 /* как файл данных */);
    if (mod == IntPtr.Zero) throw new Exception("LoadLibraryEx: ошибка " + Marshal.GetLastWin32Error());
    List<Res> icons, groups, vers;
    try { icons = List(mod, RT_ICON); groups = List(mod, RT_GROUP_ICON); vers = List(mod, RT_VERSION); }
    finally { FreeLibrary(mod); }
    ushort lang = groups.Count > 0 ? groups[0].Lang : (ushort)1033;
    object groupName = groups.Count > 0 ? groups[0].Name : (object)1;

    // ICO → отдельные RT_ICON и каталог RT_GROUP_ICON
    byte[] f = File.ReadAllBytes(ico);
    int n = BitConverter.ToUInt16(f, 4);
    var gs = new MemoryStream(); var gw = new BinaryWriter(gs);
    gw.Write((ushort)0); gw.Write((ushort)1); gw.Write((ushort)n);
    var images = new List<byte[]>();
    for (int i = 0; i < n; i++) {
      int e = 6 + 16 * i;
      int size = BitConverter.ToInt32(f, e + 8), off = BitConverter.ToInt32(f, e + 12);
      var img = new byte[size]; Array.Copy(f, off, img, 0, size); images.Add(img);
      gw.Write(f, e, 12);
      gw.Write((ushort)(i + 1));
    }

    IntPtr h = BeginUpdateResourceW(exe, false);
    if (h == IntPtr.Zero) throw new Exception("BeginUpdateResource: ошибка " + Marshal.GetLastWin32Error());
    try {
      foreach (var r in groups) Upd(h, RT_GROUP_ICON, r.Name, r.Lang, null);
      foreach (var r in icons) Upd(h, RT_ICON, r.Name, r.Lang, null);
      foreach (var r in vers) Upd(h, RT_VERSION, r.Name, r.Lang, null);
      for (int i = 0; i < n; i++) Upd(h, RT_ICON, i + 1, lang, images[i]);
      Upd(h, RT_GROUP_ICON, groupName, lang, gs.ToArray());
      Upd(h, RT_VERSION, 1, vers.Count > 0 ? vers[0].Lang : lang, Version(title, file, ver));
    } catch { EndUpdateResourceW(h, true); throw; }
    if (!EndUpdateResourceW(h, false)) throw new Exception("EndUpdateResource: ошибка " + Marshal.GetLastWin32Error());
    return string.Format("значков было {0}, стало {1}; группа {2}, язык {3}", icons.Count, n, groupName, lang);
  }
}
'@
}
$exe = Join-Path $out 'Roleplay.exe'
Copy-Item (Join-Path $dist 'electron.exe') $exe
[ExeBrand]::Apply($exe, (Join-Path $root 'src\assets\icon.ico'), 'Roleplay', 'Roleplay.exe', $ver) | Out-Null

# 4. Инструкции для пользователей (все .txt из docs) и файл запуска для приложения itch
Get-ChildItem (Join-Path $root 'docs') -Filter '*.txt' | ForEach-Object { Copy-Item $_.FullName $out }
Copy-Item (Join-Path $root 'docs\.itch.toml') $out

# 5. Проверка: в сборке не должно быть ничьих личных данных
$bad = @(Get-ChildItem $out -Recurse -Force | Where-Object {
  $rel = $_.FullName.Substring($out.Length + 1)
  ($rel -match '(^|\\)(data|profile|chats|images|unpinned|Cache|Code Cache|GPUCache|Local Storage|Session Storage|IndexedDB|Network|Partitions)(\\|$)') -or
  ($_.Name -match '^(Cookies|Login Data|Local State|Preferences|settings\.json|log(\.old)?\.txt)$') -or
  ($_.Extension -eq '.lnk')
})
if ($bad.Count -gt 0) {
  $bad | ForEach-Object { Write-Host "  $($_.FullName)" }
  throw 'В сборку попало то, чего там быть не должно (список выше). Архив не создан.'
}

# 6. Архив для itch.io (пути внутри — с прямой косой чертой, как требует формат zip)
Add-Type -AssemblyName System.IO.Compression.FileSystem
[AppContext]::SetSwitch('Switch.System.IO.Compression.ZipFile.UseBackslash', $false)
[IO.Compression.ZipFile]::CreateFromDirectory($out, $zip, [IO.Compression.CompressionLevel]::Optimal, $false)
$mb = [math]::Round((Get-Item $zip).Length / 1MB)
''
'Готово.'
"  Папка программы: $out"
"  Архив для itch.io: $zip ($mb МБ)"
} finally {
  # ваша папка data возвращается на место в любом случае — и после удачной сборки, и после ошибки
  if ($keep -and (Test-Path $keep)) {
    if (-not (Test-Path $out)) { New-Item -ItemType Directory -Force $out | Out-Null }
    try {
      Move-Item $keep $myData
      "  Ваша папка data возвращена на место: $myData"
    } catch {
      Write-Warning "Не удалось вернуть папку data на место. Она цела и лежит здесь: $keep"
    }
  }
}

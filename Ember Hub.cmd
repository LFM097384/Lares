@echo off
rem Ember Hub: double-click to open it. Starts the hub if it is not running yet and shows it in the browser.
rem The hub itself runs in a small window that starts minimised; closing that window stops it.
rem For scripts: EMBER_HUB_PORT, EMBER_HUB_DATA; EMBER_HUB_NO_OPEN=1 prints instead of opening the browser or a message box.
setlocal
set "EH_SELF=%~f0"
set "EH_DIR=%~dp0"
where powershell >nul 2>nul || (echo Ember Hub needs Windows PowerShell. & pause & exit /b 1)
powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "$s = [IO.File]::ReadAllText($env:EH_SELF, [Text.Encoding]::UTF8); Invoke-Expression $s.Substring($s.IndexOf('#:' + 'PS'))"
exit /b %errorlevel%

#:PS
$ErrorActionPreference = 'Stop'
$quiet = $env:EMBER_HUB_NO_OPEN -eq '1'
$zh = (Get-UICulture).Name -like 'zh*'
$port = if ($env:EMBER_HUB_PORT) { $env:EMBER_HUB_PORT } else { '4180' }
$url = "http://localhost:$port"
[Net.WebRequest]::DefaultWebProxy = $null

function Say($zhText, $enText, $link) {
  $text = if ($zh) { $zhText } else { $enText }
  if ($quiet) { [Console]::Out.WriteLine($enText) }
  else {
    Add-Type -AssemblyName System.Windows.Forms
    $buttons = if ($link) { 'OKCancel' } else { 'OK' }
    $answer = [System.Windows.Forms.MessageBox]::Show($text, 'Ember Hub', $buttons, 'Information')
    if ($link -and $answer -eq 'OK') { Start-Process $link }
  }
  exit 1
}
function Hub { try { $r = Invoke-RestMethod -UseBasicParsing -TimeoutSec 3 "$url/api/config"; if ($r.ember) { return $r } } catch { } }
function Open($cfg) {
  $page = if ($cfg.key -eq 'missing') { "$url/key" } else { "$url/" }
  if ($quiet) { [Console]::Out.WriteLine("open $page") } else { Start-Process $page }
  exit 0
}

$running = Hub
if ($running) { Open $running }

# what is needed: Node 22 or newer
$cmd = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
$node = if ($cmd) { $cmd.Source } elseif (Test-Path "$env:ProgramFiles\nodejs\node.exe") { "$env:ProgramFiles\nodejs\node.exe" } else { $null }
if ($env:EH_TEST_NODE) { $node = if ($env:EH_TEST_NODE -eq 'none') { $null } else { $node } }
if (-not $node) { Say "这台电脑上还没有 Node.js，Ember Hub 要靠它运行。`n`n按「确定」打开下载页，装好 22 或更新的版本，再双击一次 Ember Hub。" "Ember Hub runs on Node.js, and this computer does not have it yet.`n`nPress OK to open the download page. Install version 22 or newer, then double-click Ember Hub again." 'https://nodejs.org/' }
$version = if ($env:EH_TEST_NODE -match '^v') { $env:EH_TEST_NODE } else { (& $node --version) }
if ([int]($version -replace '^v(\d+)\..*$', '$1') -lt 22) { Say "这台电脑上的 Node.js 是 $version，Ember Hub 需要 22 或更新的版本。`n`n按「确定」打开下载页，装好以后再双击一次 Ember Hub。" "This computer has Node.js $version. Ember Hub needs version 22 or newer.`n`nPress OK to open the download page, install it, then double-click Ember Hub again." 'https://nodejs.org/' }
$index = Join-Path $env:EH_DIR 'ember-hub\index.mjs'
if (-not (Test-Path -LiteralPath $index)) { Say "找不到 Ember Hub 的程序文件。请把「Ember Hub.cmd」留在原来的文件夹里，不要单独拿出来。" "The program files are not here. Keep 'Ember Hub.cmd' in its own folder; do not move it out by itself." }

# somebody else on this port
$tcp = New-Object Net.Sockets.TcpClient
$taken = try { $tcp.ConnectAsync('127.0.0.1', [int]$port).Wait(700) -and $tcp.Connected } catch { $false } finally { $tcp.Close() }
if ($taken) { Say "另一个程序占着 $port 这个端口，Ember Hub 起不来。请关掉那个程序再试；或者设置环境变量 EMBER_HUB_PORT，换一个端口。" "Another program is using port $port, so Ember Hub cannot start. Close that program and try again, or set EMBER_HUB_PORT to another number." }

$err = Join-Path $env:TEMP "ember-hub-$port.log"
$title = if ($zh) { 'Ember Hub（关掉这个窗口就停止）' } else { 'Ember Hub (close this window to stop it)' }
$env:EMBER_HUB_NO_OPEN = '1'
$env:EH_NODE = $node; $env:EH_INDEX = $index; $env:EH_ERR = $err; $env:EH_TITLE = $title
$style = if ($quiet) { 'Hidden' } else { 'Minimized' }
$p = Start-Process -PassThru -WindowStyle $style -FilePath $env:ComSpec -ArgumentList '/d /s /c "title %EH_TITLE% & "%EH_NODE%" "%EH_INDEX%" 2>"%EH_ERR%""'
for ($i = 0; $i -lt 80; $i++) {
  Start-Sleep -Milliseconds 300
  $up = Hub
  if ($up) { if ($quiet) { [Console]::Out.WriteLine("started $($p.Id)") }; Open $up }
  if ($p.HasExited) { break }
}
$why = if (Test-Path -LiteralPath $err) { (Get-Content -LiteralPath $err -Tail 6) -join "`n" } else { '' }
Say "Ember Hub 没能启动。`n`n$why" "Ember Hub could not start.`n`n$why"

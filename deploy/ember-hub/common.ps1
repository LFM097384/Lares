# 公用:连 ember-test 的 ssh / scp 参数。-Proxy 127.0.0.1:21808 = 经本机的 HTTP 代理(CONNECT);不给就直连。不改 ~/.ssh/config。
function Get-HubSsh([string]$Proxy) {
  $o = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=25')
  if ($Proxy) {
    if ($Proxy -notmatch '^[\w.-]+:\d+$') { throw "-Proxy 要写成 主机:端口,例如 127.0.0.1:21808" }
    $c = $env:EMBER_CONNECT
    if (-not $c) {
      $git = Split-Path (Split-Path (Get-Command git).Source)
      $c = @("$git\mingw64\bin\connect.exe", "$(Split-Path $git)\mingw64\bin\connect.exe", 'D:\Programs\Git\mingw64\bin\connect.exe', 'C:\Program Files\Git\mingw64\bin\connect.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1
    }
    if (-not $c) { throw '找不到 connect.exe(随 Git for Windows 安装);把它的路径写进 $env:EMBER_CONNECT' }
    $o += @('-o', ('ProxyCommand="{0}" -H {1} %h %p' -f ($c -replace '\\', '/'), $Proxy))
  }
  , $o
}
# 在服务器上以 root 跑一段 bash。参数经 bash 的单引号转义
function ConvertTo-Bash([string]$s) { "'" + $s.Replace("'", "'\''") + "'" }
function Invoke-HubRemote($Ssh, [string]$Target, [string]$Command) { & ssh @Ssh $Target $Command; if ($LASTEXITCODE) { throw "服务器上的命令失败了(退出码 $LASTEXITCODE)" } }

# Ember Hub · 从本机管理服务器上的 hub(就是远程跑 ember-hub-ctl)。
#   pwsh -File deploy/ember-hub/hub.ps1 codes                         # 看邀请码
#   pwsh -File deploy/ember-hub/hub.ps1 codes new "Anna" --daily 3    # 新邀请码
#   pwsh -File deploy/ember-hub/hub.ps1 status | logs | offline | online | releases | …
# 经代理:先设 $env:EMBER_PROXY = '127.0.0.1:21808'
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/common.ps1"
$target = if ($env:EMBER_TARGET) { $env:EMBER_TARGET } else { 'ember-test' }
Invoke-HubRemote (Get-HubSsh $env:EMBER_PROXY) $target ('ember-hub-ctl ' + (($args | ForEach-Object { ConvertTo-Bash "$_" }) -join ' '))

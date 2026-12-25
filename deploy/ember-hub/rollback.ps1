# Ember Hub · 退回上一个版本(数据不动)。
#   pwsh -File deploy/ember-hub/rollback.ps1 [-Release <名字>] [-Proxy 127.0.0.1:21808]      名字见 hub.ps1 releases
param([string]$Release = '', [string]$Proxy = $env:EMBER_PROXY, [string]$Target = 'ember-test')
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/common.ps1"
Invoke-HubRemote (Get-HubSsh $Proxy) $Target ("ember-hub-ctl rollback " + $(if ($Release) { ConvertTo-Bash $Release }))

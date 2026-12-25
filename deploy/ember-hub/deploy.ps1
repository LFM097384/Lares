# Ember Hub · 一条命令部署到 ember-test:把当前 HEAD(只含已提交的内容)打包传上去,装好,检查。可反复跑。
#   pwsh -File deploy/ember-hub/deploy.ps1                             # 直连
#   pwsh -File deploy/ember-hub/deploy.ps1 -Proxy 127.0.0.1:21808      # 经本机代理
# 新版本起不来会自动退回上一个。不传任何本机数据(.data/)和密钥。
param([string]$Proxy = $env:EMBER_PROXY, [string]$Target = 'ember-test', [string]$SiteHost = 'hub.107-173-80-39.sslip.io')
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/common.ps1"
$ssh = Get-HubSsh $Proxy
$repo = (Resolve-Path "$PSScriptRoot/../..").Path
if ($SiteHost -notmatch '^[\w.-]+$') { throw 'SiteHost' }
$parts = 'ember-hub', 'ember/core', 'ember/seal', 'ember/package.json', 'deploy/ember-hub', 'deploy/ember-test/invite/docker-compose.override.yml'
if (git -C $repo status --porcelain --untracked-files=no -- $parts) { Write-Warning '有未提交的改动,不会被部署(只部署 HEAD)' }
$rel = '{0}-{1}' -f (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmss'), (git -C $repo rev-parse --short=9 HEAD).Trim()
$tgz = Join-Path ([IO.Path]::GetTempPath()) "ember-hub-$rel.tgz"
try {
  # core.autocrlf=false:不然 Windows 上的 git archive 会把脚本换成 CRLF
  git -C $repo -c core.autocrlf=false archive --format=tar.gz -o $tgz HEAD -- $parts ':(exclude)ember/seal/eval' ':(exclude)ember-hub/test'
  if ($LASTEXITCODE) { throw 'git archive 失败' }
  & scp -q @ssh $tgz "${Target}:/tmp/ember-hub-$rel.tgz"
  if ($LASTEXITCODE) { throw '上传失败。直连不通时加 -Proxy 127.0.0.1:21808' }
} finally { Remove-Item $tgz -ErrorAction SilentlyContinue }
$d = "/opt/ember-hub/releases/$rel"
Invoke-HubRemote $ssh $Target "set -e; mkdir -p $d; tar -xzf /tmp/ember-hub-$rel.tgz -C $d --no-same-owner; rm -f /tmp/ember-hub-$rel.tgz; bash $d/deploy/ember-hub/install.sh $d $SiteHost"
Write-Host "已部署 $rel → https://$SiteHost"

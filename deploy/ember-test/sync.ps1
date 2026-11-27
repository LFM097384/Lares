# Ember 测试服务器 · 把本地当前 HEAD 推到 ember-test 的 /opt/lares,然后在服务器上跑测试。
#   pwsh -File deploy/ember-test/sync.ps1            # 同步 + 跑全部测试
#   pwsh -File deploy/ember-test/sync.ps1 -NoTest    # 只同步
#   pwsh -File deploy/ember-test/sync.ps1 -Suites ember,ember-meet
# 用 git bundle 传 HEAD(未 push 的提交也能同步),服务器端 reset 到同一个 SHA,工作区保持干净。
# 只同步已提交的内容;未提交的改动不会上服务器。不含任何密钥。
param(
  [string]$HostAlias = 'ember-test',
  [string]$User = 'ember',
  [string[]]$Suites = @('ember', 'ember-meet', 'ember-jitsi', 'ember-zoom', 'ember-lares', 'ember-desk'),
  [switch]$NoTest
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$target = "$User@$HostAlias"
$sha = (git -C $repo rev-parse HEAD).Trim()
if (git -C $repo status --porcelain --untracked-files=no) { Write-Warning '有未提交的改动,不会被同步(只同步 HEAD)' }

$tmp = Join-Path $repo '.tmp-win'
New-Item -ItemType Directory -Force $tmp | Out-Null
$bundle = Join-Path $tmp 'ember-test-head.bundle'
git -C $repo bundle create $bundle HEAD 2>$null
if ($LASTEXITCODE -ne 0) { throw 'git bundle failed' }
scp -q -o BatchMode=yes $bundle "${target}:/tmp/ember-head.bundle"
if ($LASTEXITCODE -ne 0) { throw 'scp failed' }
Remove-Item $bundle

$sync = @"
set -e
cd /opt/lares
git fetch -q /tmp/ember-head.bundle HEAD
git reset -q --hard $sha
rm -f /tmp/ember-head.bundle
echo "synced: `$(git log --oneline -1)"
"@
($sync -replace "`r", '') | ssh -o BatchMode=yes $target "tr -d '\r' | bash -s"
if ($LASTEXITCODE -ne 0) { throw 'remote sync failed' }
if ($NoTest) { exit 0 }

$list = ($Suites -join ' ')
$test = @"
source /etc/profile.d/ember-meet.sh
cd /opt/lares
rc=0
for s in $list; do
  echo "=== `$s"
  case `$s in ember-meet|ember-jitsi) pre='xvfb-run -a -s "-screen 0 1366x860x24"';; *) pre='';; esac
  eval "`$pre node --test `$s/" > /tmp/ember-test-`$s.log 2>&1 || rc=1
  grep -E '^. (tests|pass|fail|skipped) ' /tmp/ember-test-`$s.log | tr '\n' ' '; echo
  grep -E '^\s*✖' /tmp/ember-test-`$s.log | sort -u | head -10 || true
done
exit `$rc
"@
($test -replace "`r", '') | ssh -o BatchMode=yes $target "tr -d '\r' | bash -s"
exit $LASTEXITCODE

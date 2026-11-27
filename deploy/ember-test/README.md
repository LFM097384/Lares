# ember-test · 炉灵(Ember)测试服务器

## 这台机器干什么

炉灵「查塔姆宫规则」会议 AI 的 **Linux 测试服务器**,不是生产环境(生产在 Azure,和这台无关)。

- 在 Linux 上跑 `ember/`、`ember-meet/`、`ember-jitsi/`、`ember-zoom/` 等包的测试;
- 在 Xvfb 虚拟显示 + PulseAudio 虚拟声卡里跑有头 Chromium,做 Teams 网页会议实测(`ember-meet`);
- 以后可能在这台上自托管一个 Jitsi(仅 IP、自签证书)做 `ember-jitsi` 的端到端测试,目前**还没装**。

| 项 | 值 |
|---|---|
| 主机 | RackNerd KVM,纽约,`107.173.80.39`,主机名 `ember-test` |
| 系统 | Ubuntu 24.04,4 vCPU / 3.8 GB 内存 / 57 GB 盘,swap 4 GB(2 GB 分区 + 2 GB `/swapfile`) |
| 时区 | UTC |
| 运行用户 | `ember`(仅 key 登录,免密 sudo) |
| 代码 | `/opt/lares`(git 克隆自 `https://github.com/LFM097384/Lares.git`,属主 `ember`) |
| 运行时 | Node 24(NodeSource)、Playwright 1.64.1 + Chromium(装在 `~ember/.ember-meet`)、Xvfb、PulseAudio、Noto CJK 字体 |

LLM 只用 DeepSeek(`LARES_AI_LLM_KEY` / `LARES_AI_LLM_BASE_URL` / `LARES_AI_LLM_MODEL`)。

## 登录

Windows 上 `~/.ssh/config` 里已有别名 `ember-test`(默认 root):

```powershell
ssh ember-test            # root(仅 key)
ssh ember@ember-test      # 日常用这个
```

服务器只接受公钥登录,密码登录和 keyboard-interactive 都已关闭(`/etc/ssh/sshd_config.d/00-ember.conf`,
文件名排在 RackNerd 自带的 `50-cloud-init.conf` / `99-ctrl.conf` 之前,sshd 取第一个读到的值)。
fail2ban 守着 sshd(5 次失败封 1 小时)。

## 同步代码

推荐:在仓库根目录跑

```powershell
pwsh -File deploy/ember-test/sync.ps1            # 把本地 HEAD 同步过去并跑全部测试
pwsh -File deploy/ember-test/sync.ps1 -NoTest    # 只同步
pwsh -File deploy/ember-test/sync.ps1 -Suites ember,ember-meet
```

它用 `git bundle` 把本地 HEAD(包括还没 push 的提交)传上去,服务器端 `git reset --hard` 到同一个 SHA。
**只同步已提交的内容**,未提交的改动不会上去。

或者直接在服务器上拉 GitHub(仓库是公开的,不需要凭据):

```bash
cd /opt/lares && git pull --ff-only
```

新机器/重装后,用幂等脚本从零配好(以 root 跑,可反复跑,不含密钥):

```powershell
Get-Content -Raw deploy/ember-test/bootstrap.sh | ssh ember-test "tr -d '\r' | bash -s"
```

首次跑建议先 `EMBER_SKIP_SSHD=1`,确认 `ssh ember@ember-test` 能用 key 登录后再跑一遍完整版。

## 跑测试

以 `ember` 登录后:

```bash
source /etc/profile.d/ember-meet.sh     # 登录 shell 会自动加载;设 EMBER_PLAYWRIGHT_DIR 等路径
cd /opt/lares
node --test ember/
xvfb-run -a -s "-screen 0 1366x860x24" node --test ember-meet/
xvfb-run -a -s "-screen 0 1366x860x24" node --test ember-jitsi/
node --test ember-zoom/
node --test ember-lares/
node --test ember-desk/                 # Windows 专属用例在 Linux 上自动跳过
node ember-meet/tool/reachability.mjs   # 检查从这台机器能否打开 Teams 网页版
```

需要真 LLM 的用例(没有 key 时自动跳过)要带上 env 文件跑:

```bash
set -a; source <(sudo cat /etc/ember/ember.env); set +a    # 只进当前 shell 的环境,不落盘
node --test ember/
```

## Teams 实测

```bash
pulseaudio --check || pulseaudio --start --exit-idle-time=-1
xvfb-run -a -s "-screen 0 1366x860x24" node ember-meet/tool/live.mjs --url "<Teams 会议链接>"
# 可选:--minutes 10   --no-speaker   --headless
```

炉灵以模拟真人访客身份进会(不注册机器人)。需要 LLM 时同上,先加载 `/etc/ember/ember.env`。

## 密钥 / 环境变量

- 只放在 **`/etc/ember/ember.env`**(root:root,600)。不要提交、不要打印、不要拷到别处。
- 仓库里任何地方都不放密钥。

## 防火墙(ufw)

默认拒绝入站、允许出站。放行:

| 端口 | 用途 |
|---|---|
| 22/tcp | SSH |
| 80/tcp | HTTP(以后 Jitsi / 证书用) |
| 443/tcp | HTTPS(以后 Jitsi 用) |
| 10000/udp | Jitsi JVB 媒体 |

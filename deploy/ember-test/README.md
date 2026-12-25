# ember-test · 炉灵(Ember)测试服务器

## 这台机器干什么

炉灵「查塔姆宫规则」会议 AI 的 **Linux 测试服务器**,不是生产环境(生产在 Azure,和这台无关)。

- 在 Linux 上跑 `ember/`、`ember-meet/`、`ember-jitsi/`、`ember-zoom/` 等包的测试;
- 在 Xvfb 虚拟显示 + PulseAudio 虚拟声卡里跑有头 Chromium,做 Teams 网页会议实测(`ember-meet`);
- 自托管一个 Jitsi Meet(域名 `107-173-80-39.sslip.io`、Let's Encrypt 证书,`/opt/jitsi`)做 `ember-jitsi` 的实况测试,见下文「自建 Jitsi」;
- 本地 whisper.cpp 语音识别(`ember-whisper`)和英文演示落地页 https://107-173-80-39.sslip.io/ember/(`ember-invite`),见「怎么邀请炉灵进 Jitsi 会议」;给外部试用者的英文说明在 [DEMO.md](DEMO.md)。
- [Ember Hub](../ember-hub/README.md)（封存纪要，公开模式）https://hub.107-173-80-39.sslip.io，`ember-hub.service`，和 Jitsi 共用 web 容器里的 nginx，单独的域名和证书。

| 项 | 值 |
|---|---|
| 主机 | RackNerd KVM,纽约,`107.173.80.39`,主机名 `ember-test` |
| 系统 | Ubuntu 24.04,4 vCPU / 3.8 GB 内存 / 57 GB 盘,swap 4 GB(2 GB 分区 + 2 GB `/swapfile`) |
| 时区 | UTC |
| 运行用户 | `ember`(仅 key 登录,免密 sudo) |
| 代码 | `/opt/lares`(git 克隆自 `https://github.com/LFM097384/Lares.git`,属主 `ember`) |
| 运行时 | Node 24(NodeSource)、Playwright 1.64.1 + Chromium(装在 `~ember/.ember-meet`)、Xvfb、PulseAudio、Noto CJK 字体 |
| Docker | docker-ce 29.10.1 + compose 插件 v5.8.1(Docker 官方 apt 源);只用来跑 Jitsi |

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

### Teams 进会空跑(验证服务器能跑 Teams 实测)

```bash
xvfb-run -a -s "-screen 0 1366x860x24" node ember-meet/index.mjs --url 'https://teams.live.com/meet/9999999999999?p=x' --headed
```

不存在的会议号。2026-12-03 实测:`opening → prejoin → 已填写显示名 → 摄像头/麦克风已关 → joining(已点「立即加入」)`,
然后 `start_failed: not_found: 找不到这个会议`,退出码 1,和 Windows 上一致。拿到真会议链接后直接用上面的 `tool/live.mjs`。

## 自建 Jitsi(docker-jitsi-meet)

| 项 | 值 |
|---|---|
| 地址 | **https://107-173-80-39.sslip.io/**(sslip.io 通配 DNS,解析到 107.173.80.39;`http://` 自动 301 到 https。直接用 IP 访问会报证书不匹配) |
| 版本 | docker-jitsi-meet `stable-11509-1`(web / prosody / jicofo / jvb 四个容器;**没有** Jibri、Jigasi、转写) |
| 目录 | `/opt/jitsi`(官方 release 解包),配置卷 `/opt/jitsi/.jitsi-meet-cfg`(属主 uid 1000,容器以 1000 运行) |
| 配置 | `/opt/jitsi/.env`(root,600):`PUBLIC_URL=https://107-173-80-39.sslip.io`、`JVB_ADVERTISE_IPS=107.173.80.39`、`HTTP_PORT=80`、`HTTPS_PORT=443`、`ENABLE_LETSENCRYPT=1`、`LETSENCRYPT_DOMAIN=107-173-80-39.sslip.io`、`LETSENCRYPT_EMAIL=liu_fengming@outlook.com`、`LETSENCRYPT_ACME_SERVER=letsencrypt`、`ENABLE_AUTH=0`、`ENABLE_GUESTS=1`、`ENABLE_LOBBY=0`、`ENABLE_PREJOIN_PAGE=0`、`ENABLE_TRANSCRIPTIONS=0`、`ENABLE_RECORDING=0` |
| 密码 | `gen-passwords.sh` 生成,只在 `/opt/jitsi/.env` 里,不进 git |
| 证书 | **Let's Encrypt**(2026-12-03 签发,90 天;web 容器里 acme.sh 的 `acme-renewal` 服务自动续期,走 80 端口 HTTP-01)。证书在 `/opt/jitsi/.jitsi-meet-cfg/storage/web/acme-certs/`。改前的 `.env` 备份:`/opt/jitsi/.env.bak-*-pre-le`;acme.sh 缺省会去 ZeroSSL,所以显式设了 `LETSENCRYPT_ACME_SERVER=letsencrypt`。回退自签:`ENABLE_LETSENCRYPT=0`、`PUBLIC_URL` 改回,`docker compose up -d` |
| 重启策略 | compose 里 `restart: unless-stopped`(四个服务都是);docker.service 已 enable,开机自起 |
| 内存 | 空闲时约 365 MiB(jicofo ~166 MiB、jvb ~163 MiB、prosody ~20 MiB、web ~16 MiB) |

**浏览器打开**:访问 `https://107-173-80-39.sslip.io/<房间名>`,没有证书警告。
无需登录,任何人知道房间名就能进(这是测试机,别在上面开正式会)。

**启停 / 拆除**(root):

```bash
cd /opt/jitsi
docker compose ps                 # 状态
docker compose stop               # 停(保留容器和配置)
docker compose up -d              # 起
docker compose logs --tail 50 jvb # 看日志
docker compose down               # 拆掉容器和网络(配置卷 .jitsi-meet-cfg 和 .env 保留)
# 彻底删:docker compose down && rm -rf /opt/jitsi
```

**Docker 与 ufw**:Docker 发布端口走 nat 表的 DNAT,**绕过 ufw 的 INPUT 规则**。所以:

1. compose 里只对外发布 80/tcp、443/tcp、10000/udp(都是 ufw 本来就放行的);jvb 的 8080、jicofo 的 8888 只绑 `127.0.0.1`,prosody 不发布端口。
2. 额外加了一道兜底:`/usr/local/sbin/ember-docker-guard.sh` 由 `ember-docker-guard.service`(`After=docker.service`,`PartOf=docker.service`,开机/重启 docker 后自动重跑)
   在 `DOCKER-USER` 链里对 `eth0` 进来的新连接做白名单:原始目标端口不是 80/tcp、443/tcp、10000/udp 的一律 DROP。
   以后就算有人在 compose 里多发布一个端口,外面也连不上。查看:`iptables -S DOCKER-USER; iptables -S EMBER-GUARD`。
3. 没动 ufw 规则、没动 sshd;22 端口不经过 Docker,不受影响。IPv6 上 Docker 只发布了同样的 80/443/10000(ufw v6 也放行这三个),未加 ip6tables 兜底。

### 怎么邀请炉灵进 Jitsi 会议

给普通参会者的步骤(只能邀请进**本服务器**上的会议):

落地页现在是**英文**(给 Robert Ward 等外部试用者,步骤见 [DEMO.md](DEMO.md)):「Start a meeting with Ember」一键开随机房间(`ember-demo-<词>-<词>-<4 位>`)、bot 先进、新标签页打开会议;「Add a demo speaker」勾上时,第一个真人进会后再起一个模拟参会者「Demo Speaker」(`ember-jitsi/tool/demo-speaker.mjs`,假麦把 `.data/ember-meet/demo-en.wav` 念一遍后静音;中文会议念 `speaker.wav`);状态面板(bot 是否在会 / 是否在转写 / 最后一次转写时间 / 演示说话人状态)和「Make Ember leave」。`?code=<邀请码>` 预填邀请码(读完立刻从地址栏抹掉),可以把一条链接直接发给对方。语言下拉:English(缺省)/ 中文 / Auto-detect —— 决定 bot 的聊天语言(`EMBER_LANG`,auto 按英文)和 whisper 语言(en / zh / auto)。

手动邀请进已有房间:

1. 浏览器打开 **https://107-173-80-39.sslip.io/ember/**。只输 `/ember` 也行,会 301 到 `/ember/`。
2. 「Room name or meeting link」填房间名(如 `my-meeting`),或整条链接 `https://107-173-80-39.sslip.io/my-meeting`(写 IP 的旧链接 `https://107.173.80.39/…` 也认)。
   房间名只能用字母、数字和 `- _ .`,最长 64 字符;别的服务器(如 meet.jit.si)的链接会被拒绝。
3. 「Invite code」填管理员给的码;「Meeting language」选「中文」(中文会议:bot 叫「炉灵」、中文公告和命令)或 English(bot 叫「Ember」、全英文),点「Invite Ember」。几秒后(实测 3 s)bot 出现在参会者列表,并在聊天里发一条入会公告。
4. 自己用浏览器进同一个会议:`https://107-173-80-39.sslip.io/<房间名>`,填显示名,开麦正常说话即可。
   **不用发「同意」**:现在缺省 `EMBER_CONSENT=off`,在场的人都视为已同意,发言直接转写(转写进账本前去掉人名)。
5. 在会议聊天里 @ 它(私信给炉灵不用 @):
   - `@炉灵 问 刚才定了什么?` —— 回答发在公开聊天;
   - `@炉灵 纪要` —— 纪要草稿私信给每位参会者;`@炉灵 批准 D1` —— 够 1 人批准就在聊天里公开放行;
   - `@炉灵 结束` —— 散会回执,炉灵离会,会中账本清空;`@炉灵 帮助` —— 命令列表(私信回给你)。
6. 也可以回到邀请页点「让炉灵离开」(同样要填房间名和邀请码)。会里没有真人超过 2 分钟它会自己走,最长在会 180 分钟。

英文模式的命令:`@Ember help` / `@Ember <问题>`(或 `@Ember ask …`、以「Ember,」开头)/ `@Ember minutes` / `@Ember approve D1` / `@Ember end`;中文命令照常可用。英文模式下 DeepSeek 的回答和纪要用英文写(answer / minutes skill 的系统提示末尾追加语言指令,经 `ctx.lang`,没动 `ember/core/gate/`),纪要标题 `Minutes · no attribution`。

限制:同时最多 **2 个** bot,bot + 演示说话人进程总数最多 **3 个**(`EMBER_INVITE_MAX_PROCS`;到上限时演示说话人显示 unavailable,bot 照常;实测 3 个 Chromium 约占 850 MB,余量 ~1.7 GB);同一来源 10 分钟内错码 5 次就锁 10 分钟(全局 30 次)。

**管理员**:邀请码在 `/etc/ember/invite.env`(root,600,`EMBER_INVITE_CODE=…`),查看:`ssh ember-test 'sudo cat /etc/ember/invite.env'`;
改码后 `systemctl restart ember-invite`。服务:`ember-invite.service`(`ember-jitsi/invite/server.mjs`,unix socket 给 Jitsi web 容器里的 nginx 反代,
`deploy/ember-test/invite/install.sh` 安装,`custom-meet.conf` 里 `absolute_redirect off;` 让 `/ember` 的 301 用相对地址),日志 `journalctl -u ember-invite`。
想恢复旧的同意闸门(只转写发过 `@炉灵 同意` 的人、回答只私信):在 `/etc/ember/ember.env` 加 `EMBER_CONSENT=on`,再 `systemctl restart ember-invite`。

### 英文演示冒烟测试(demo-check)

```bash
bash deploy/ember-test/demo-check.sh      # 以 ember 在 /opt/lares 里跑;邀请码从 /etc/ember/invite.env 读进进程,不打印
```

走真的邀请服务:`/api/start`(lang=en、demo speaker)→ 模拟参会者「Checker」(xvfb 里有头 Chromium)进会读聊天 → 检查 Ember 在列表、英文公告、Demo Speaker 念完、whisper 有转写 → `@Ember what is the budget?` 英文回答提到预算 → `@Ember minutes` / `approve D1` 英文纪要 → `@Ember end` 回执、bot 和说话人都退出。每步 PASS / FAIL,最后打印回答和纪要原文;全过退出 0。2026-12-03 实测 13/13 PASS,约 4 分钟。演示用 WAV 在 Windows 上 `pwsh -File ember-meet/sim/make-wav.ps1 -Lang en -Out .data/ember-meet/demo-en.wav -RepeatGapSec 2` 生成(SAPI Zira,约 51 s,虚构 Project Lantern / 3 月 15 日 / 42,000 美元 / 外包测试的分歧),拷到服务器同路径并 `chown ember`。

### 本地语音识别(whisper.cpp)

| 项 | 值 |
|---|---|
| 版本 | whisper.cpp **v1.9.6**(`/opt/whisper/src`,`deploy/ember-test/whisper/build.sh` 编译,OpenBLAS 版 `build-blas`) |
| 服务 | `ember-whisper.service`:`whisper-server --host 127.0.0.1 --port 8178 -t 4 -m /opt/whisper/models/ggml-base.bin -l auto -sns`,只听本机 |
| 模型 | 在用 **ggml-base**;`/opt/whisper/models` 里还有 small、small-q5_1、large-v3-turbo-q5_0(备用) |
| 语言 | 服务端 `-l auto`;bot 每次请求带语言(`--whisper-lang` / `EMBER_WHISPER_LANG`,auto/zh/en,邀请页的「会议语言」),zh 时加简体提示词,结果再繁→简 |
| 切分 | bot 侧能量 VAD:静音 700 ms 断句,单段最长 15 s;按段长自适应 `audio_ctx` |

速度(2026-12-03,`deploy/ember-test/whisper/bench.sh`,4 线程,自适应 audio_ctx,SAPI 合成的 8–15 s 中英文片段,RTF = 识别耗时 / 音频时长):

| 模型 | RTF(en1 / zh1 / en2 / zh2) | 常驻内存 | 中文质量 |
|---|---|---|---|
| **base**(在用) | 0.21 / 0.19 / 0.15 / 0.18 | ~265 MB | 偶有同音错字(倾→轻、栋→洞) |
| small-q5_1 | 0.52 / 0.49 / 0.57 / 0.54 | ~385 MB | 更准 |
| small | 0.51 / 0.53 / 0.47 / 0.50 | ~670 MB | 同 small-q5_1 |
| large-v3-turbo-q5_0 | 1.98 / 1.95 / 1.98 / 1.68 | ~790 MB | 最准,但比实时慢,不可用 |
| base,固定 audio_ctx=1500 | 0.29 / 0.43 / 0.33 / 0.33 | ~265 MB | 同 base(自适应快约 2 倍) |

实况里 base 每段 4–8 s 音频用 1.5–2.2 s(RTF 0.26–0.38,含排队)。重跑:`sudo bash deploy/ember-test/whisper/bench.sh "build-blas base adapt" "build-blas small-q5_1 adapt"`(另起 8179 端口,不影响服务)。

换模型 / 重启:改 `/etc/systemd/system/ember-whisper.service` 里的 `-m`,然后 `systemctl daemon-reload && systemctl restart ember-whisper`;
状态 `systemctl status ember-whisper`,日志 `journalctl -u ember-whisper`。4 vCPU 上 small 也能跑实时,但同时 2 个 bot 时余量小,所以缺省 base。

### ember-jitsi 实况测试(重跑)

以 `ember` 在 `/opt/lares` 里:

```bash
bash deploy/ember-test/jitsi-live.sh                                 # 纯文字(--asr off),随机房间
bash deploy/ember-test/jitsi-live.sh --asr whisper                   # 本地 whisper,缺省 consent off:不发「同意」,回答公开,旁听者也转写
bash deploy/ember-test/jitsi-live.sh --asr whisper --consent on      # 旧行为:先「@炉灵 同意」,旁听者不同意 → 不转写(负向检查)
# 其余参数传给 ember-jitsi/tool/live-selfhost.mjs:--room my-test --speak-sec 90 --whisper-lang zh …
```

它会:从 `/etc/ember/ember.env` 加载 DeepSeek env(丢掉任何 `*DASHSCOPE*` 变量)、严格校验 TLS(不再设 `EMBER_JITSI_INSECURE_TLS`),在 `xvfb-run` 里起模拟真人「测试用户」
(Playwright Chromium)进房间,再起炉灵 bot。whisper 模式下「测试用户」的假麦循环播放 **中文**会议发言 `.data/ember-meet/speaker.wav`
(Windows 上 `pwsh -File ember-meet/sim/make-wav.ps1`,缺省 `-Lang zh`,SAPI Huihui,约 34 s,虚构「星河项目」、12 月 20 日截止、预算八万元;
scp 到服务器同路径并 `chown ember`),第二个模拟用户「旁听者」播放英文 `/opt/whisper/bench/neg.wav`。检查项:

(a) 炉灵在参会者列表 (b) 入会公告 (c) 同意回执「已同意 1 人」(仅 consent on) (f) 测试用户的话被 whisper 转写且内容对 (m) 媒体走通(ICE、RTP 字节、经 JVB UDP 10000)
(d) `@炉灵 问 …` 的 DeepSeek 回答反映发言、不含人名(on:私信;off:公开) (h) 纪要 → 批准 D1 → 公开放行 (e) 散会、离会、退出 0
(g) on:旁听者的音频到了 bot 但一句没转写;off:旁听者也被转写。

结果在 `/opt/lares/.data/jitsi-live/<时间戳>/`:`summary.txt`(检查结果 + 事件 + 聊天 + 日志,形似密钥的串打码)、`chat.log`、`events.jsonl`、`bot.stderr.log`。全过退出 0。

**已知限制**

- 证书是 Let's Encrypt 的,bot / 模拟用户都严格校验 TLS;只有回退到自签证书时才需要 `EMBER_JITSI_INSECURE_TLS=1`(邀请服务里是 `EMBER_INVITE_INSECURE_TLS=1`)。
- 模拟用户和 JVB 在同一台机器上,选中的候选对是 docker 网内的 `172.18.0.x:10000/udp`。外网那条路用 Windows 上的探针测过(2026-12-03):
  `$env:JITSI_URL='https://107.173.80.39'; $env:EMBER_JITSI_INSECURE_TLS='1'; node ember-jitsi/tool/media_probe.mjs x.wav` → 双方 `pair=107.173.80.39:10000/udp/srflx`、ICE connected、有 RTP 音频字节。
- 无认证:任何人都能进任何房间(邀请 bot 要码,进会不要)。
- `EMBER_CONSENT=off` 是**临时**缺省(见 `ember/agent/consent.mjs`)。

## 密钥 / 环境变量

- 只放在 **`/etc/ember/ember.env`**(root:root,600)。不要提交、不要打印、不要拷到别处。
- 仓库里任何地方都不放密钥。

## 防火墙(ufw)

默认拒绝入站、允许出站。放行:

| 端口 | 用途 |
|---|---|
| 22/tcp | SSH |
| 80/tcp | HTTP(Jitsi web,301 到 https) |
| 443/tcp | HTTPS(Jitsi web) |
| 10000/udp | Jitsi JVB 媒体 |

Docker 绕过 ufw 的问题和 `DOCKER-USER` 兜底见上文「自建 Jitsi」。

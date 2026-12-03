# ember-test · 炉灵(Ember)测试服务器

## 这台机器干什么

炉灵「查塔姆宫规则」会议 AI 的 **Linux 测试服务器**,不是生产环境(生产在 Azure,和这台无关)。

- 在 Linux 上跑 `ember/`、`ember-meet/`、`ember-jitsi/`、`ember-zoom/` 等包的测试;
- 在 Xvfb 虚拟显示 + PulseAudio 虚拟声卡里跑有头 Chromium,做 Teams 网页会议实测(`ember-meet`);
- 自托管一个 Jitsi Meet(仅 IP、自签证书,`/opt/jitsi`)做 `ember-jitsi` 的实况测试,见下文「自建 Jitsi」。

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
| 地址 | **https://107.173.80.39/**(仅 IP,没有域名;`http://` 自动 301 到 https) |
| 版本 | docker-jitsi-meet `stable-11509-1`(web / prosody / jicofo / jvb 四个容器;**没有** Jibri、Jigasi、转写) |
| 目录 | `/opt/jitsi`(官方 release 解包),配置卷 `/opt/jitsi/.jitsi-meet-cfg`(属主 uid 1000,容器以 1000 运行) |
| 配置 | `/opt/jitsi/.env`(root,600):`PUBLIC_URL=https://107.173.80.39`、`JVB_ADVERTISE_IPS=107.173.80.39`、`HTTP_PORT=80`、`HTTPS_PORT=443`、`ENABLE_LETSENCRYPT=0`、`ENABLE_AUTH=0`、`ENABLE_GUESTS=1`、`ENABLE_LOBBY=0`、`ENABLE_PREJOIN_PAGE=0`、`ENABLE_TRANSCRIPTIONS=0`、`ENABLE_RECORDING=0` |
| 密码 | `gen-passwords.sh` 生成,只在 `/opt/jitsi/.env` 里,不进 git |
| 证书 | web 容器自带的自签证书 |
| 重启策略 | compose 里 `restart: unless-stopped`(四个服务都是);docker.service 已 enable,开机自起 |
| 内存 | 空闲时约 365 MiB(jicofo ~166 MiB、jvb ~163 MiB、prosody ~20 MiB、web ~16 MiB) |

**浏览器打开**:访问 `https://107.173.80.39/<房间名>`,浏览器会报证书不受信任(自签),点「高级 → 继续前往」即可。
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

### ember-jitsi 实况测试(重跑)

以 `ember` 在 `/opt/lares` 里:

```bash
bash deploy/ember-test/jitsi-live.sh                  # 随机房间 ember-live-xxxxxxxx
bash deploy/ember-test/jitsi-live.sh --room my-test   # 其余参数传给 ember-jitsi/tool/live-selfhost.mjs
```

它会:从 `/etc/ember/ember.env` 加载 DeepSeek env(丢掉任何 `*DASHSCOPE*` 变量)、设 `EMBER_JITSI_ASR=off`、`EMBER_JITSI_INSECURE_TLS=1`,
在 `xvfb-run` 里先起模拟真人「测试用户」(Playwright Chromium,纯文字)进房间,再起炉灵 bot,然后在聊天里依次发
`@炉灵 同意`、`@炉灵 问 刚才大家讨论了什么?`、`@炉灵 结束`,检查 5 项:

(a) 炉灵出现在参会者列表 (b) 入会公告 (c) 同意回执「已同意 1 人」 (d) DeepSeek 生成的私信回答 (e) 散会回执、bot 离会退出 0、测试用户离会。

结果在 `/opt/lares/.data/jitsi-live/<时间戳>/`:`summary.txt`(检查结果 + 元数据事件 + 聊天 + 运行日志,形似密钥的串打码)、
`chat.log`、`events.jsonl`(bot stdout 元数据)、`bot.stderr.log`。全过退出 0,否则 1。2026-12-03 首跑 5/5 通过。

**已知限制**

- **没有 ASR**:按规定不用 DashScope,bot 用 `--asr off` 跑,听得到音频但不转写,所以没有任何转写、账本为空,「问」只会回答「目前记录为空」之类,纪要也是空的。
  以后要测语音,可以加本地 ASR(whisper.cpp 或 vosk)作为新的 `--asr` 种类,目前没做。
- **自签证书**:浏览器要手动接受;bot 和模拟用户靠 `EMBER_JITSI_INSECURE_TLS=1` 接受。
- 只测了聊天通道,没测媒体(ICE/UDP 10000)是否真通;需要时用 `node ember-jitsi/tool/media_probe.mjs`。
- 无认证:任何人都能进任何房间。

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

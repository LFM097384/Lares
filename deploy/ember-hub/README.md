# deploy/ember-hub · 把 Ember Hub 放在测试服务器上

地址：**https://hub.107-173-80-39.sslip.io** （服务器 `ember-test`，和 Jitsi、`/ember/` 同一台）。组织者凭邀请码导入会议；收到链接的人直接点开，不用码、不用账号。

它是测试服务器，不是给机密会议用的。处理会议的那一刻，管服务器的人有办法读到转写，页面上也这样写着。

以下命令在仓库根目录的 PowerShell 7 里运行。直连服务器不通时，先设一次代理（只影响这个窗口，不改 ssh 配置）：

```powershell
$env:EMBER_PROXY = '127.0.0.1:21808'
```

## 部署和回退

```powershell
pwsh -File deploy/ember-hub/deploy.ps1                       # 部署当前 HEAD；没提交的改动不会上去
pwsh -File deploy/ember-hub/deploy.ps1 -Proxy 127.0.0.1:21808  # 不想设环境变量时
pwsh -File deploy/ember-hub/rollback.ps1                     # 退回上一个版本；-Release <名字> 退到指定的
pwsh -File deploy/ember-hub/hub.ps1 releases                 # 有哪些版本（留最近 5 个）
```

部署可以反复跑。新版本起不来会自动退回旧的；nginx 配置先检查再生效，不过就还原。回退只换程序，不动会议数据。正在处理的会议会在重启后接着做。

第一次部署会把 Jitsi 的 web 容器重建一次（停几秒），好把 socket 目录挂进去；原来的 `docker-compose.override.yml` 备份在服务器的 `/root/ember-hub-backup/`。

## 邀请码

```powershell
pwsh -File deploy/ember-hub/hub.ps1 codes                              # 看全部邀请码和今天用了多少（会显示码本身）
pwsh -File deploy/ember-hub/hub.ps1 codes new "Anna" --daily 3 --asks 20
pwsh -File deploy/ember-hub/hub.ps1 codes limit "Anna" --daily 10
pwsh -File deploy/ember-hub/hub.ps1 codes revoke "Anna"                # 立刻停用；她已经发出去的会议和链接不受影响
pwsh -File deploy/ember-hub/hub.ps1 codes restore "Anna"
pwsh -File deploy/ember-hub/hub.ps1 codes remove "Anna"                # 连名字一起忘掉
```

`codes new` 还会给一条 `…/new#code=…` 的链接，点开就填好了码。码存在服务器的 `/etc/ember-hub/codes.json`（root 写，服务只读）。每人一个码，谁漏了就停谁的。

## 限额

写在服务器的 `/etc/ember-hub/hub.env`，改完 `hub.ps1 restart`。每天按北京时间零点重新算。

| 设置 | 现在 | 说明 |
|---|---|---|
| `EMBER_HUB_MEETINGS_PER_DAY` | 20 | 全站每天几场会（重试也算） |
| `EMBER_HUB_ASKS_PER_DAY` | 200 | 全站每天几次提问 |
| `EMBER_HUB_CODE_MEETINGS` / `_CODE_ASKS` | 5 / 40 | 每个码每天；建码时可以另设 |
| `EMBER_HUB_JOBS` | 2 | 同时处理几场 |
| `EMBER_HUB_MAX_CHARS` | 200000 | 一份文字记录的字数 |
| `EMBER_HUB_USD_PER_DAY` | 1.5 | DeepSeek 每天最多花多少美元，按高峰价算 |
| `EMBER_HUB_DAYS` | 90 | 会议留几天，到期自动删 |

写死在程序里的（`ember-hub/server/public.mjs`）：单行 8000 字、60 个说话人、60 个收件人、导入 1.5 MB、发布 8 MB、每人每小时发布 40 次、同一来源 10 分钟错 8 次码就锁 10 分钟；nginx 每个 IP 每秒 20 个请求。

DeepSeek 的 key 用的是 `/etc/ember/ember.env` 里已有的那一把。

## 状态和日志

```powershell
pwsh -File deploy/ember-hub/hub.ps1 status     # 在不在跑、内存、今天的用量和花费
pwsh -File deploy/ember-hub/hub.ps1 logs 100
```

日志里只有请求的种类、状态码、用时和会议 id 的前 6 位，没有标题、姓名、钥匙、IP。nginx 对这个域名不写访问日志和错误日志（地址里有会议 id，拿到它就能读公开部分）。

## 数据和备份

| 在哪里 | 是什么 |
|---|---|
| `/var/lib/ember-hub`（700，用户 `ember-hub`） | 封存文件、加密给组织者的草稿、标题和日期、公钥、当天用量、Ember 的签名私钥 |
| `/run/ember-hub`（内存盘，不进 swap） | 处理中的转写明文；写完草稿就删，失败最多留 24 小时，机器重启就没了 |

**没有备份，是有意的**：页面告诉组织者「删了就找不回来」，留备份这句话就成了假话。代价是服务器坏了，会议和链接全没。服务商自己有没有整机快照，我们管不到。删除是普通的文件删除，不是安全擦除。

全部清空（会议、钥匙、登录；邀请码和设置留着）：`hub.ps1 wipe --yes`。

## 下线

```powershell
pwsh -File deploy/ember-hub/hub.ps1 offline    # 停掉，重启机器也不会起来；访客看到一句说明。恢复：online
```

彻底拆掉（在服务器上，root；Jitsi 不受影响）：

```bash
systemctl disable --now ember-hub && rm /etc/systemd/system/ember-hub.service && systemctl daemon-reload
rm /opt/jitsi/.jitsi-meet-cfg/web/nginx/site-confs/ember-hub.conf
docker exec jitsi-web-1 rm /run/web/config/nginx/site-confs/ember-hub.conf
docker exec jitsi-web-1 /command/s6-svc -h /run/service/nginx
docker exec jitsi-web-1 sh -c 'LE_WORKING_DIR=/storage/acme.sh /storage/acme.sh/acme.sh --remove -d hub.107-173-80-39.sslip.io --ecc'
rm -rf /opt/ember-hub /var/lib/ember-hub /etc/ember-hub /usr/local/sbin/ember-hub-ctl
```

（`/var/lib/ember-hub-sock` 要留着：web 容器挂着它。想一起去掉，先从 `/opt/jitsi/docker-compose.override.yml` 删掉那一行，再 `docker compose up -d --no-deps web`。）

## 它是怎么接上的

浏览器 → Jitsi web 容器里的 nginx（443，按域名分流，配置 `nginx.conf`）→ unix socket `/var/lib/ember-hub-sock/hub.sock` → `ember-hub.service`。没有开新端口，没有动 ufw、sshd 和 `ember-docker-guard`。单独的域名是为了让浏览器里存的钥匙和 Jitsi 页面隔开。证书是 Let's Encrypt，由 web 容器里原有的 `acme-renewal` 每天检查两次、自动续期并重载 nginx。

内存上限 700 MB，超了先重启 hub，不挤 Jitsi。

## 从外面查一遍

```powershell
$env:HUB_CODE = '<邀请码>'
node deploy/ember-hub/live-check.mjs --proxy http://127.0.0.1:21808 --shots .tmp-win/shots
```

真 DeepSeek，干净的浏览器，桌面和手机各走一遍：导入、过目、发布、三条个人链接和公开链接、问答，最后删掉测试会议。用掉这个码今天的两场会。

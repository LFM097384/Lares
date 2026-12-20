# Ember Hub · 封存纪要

同一份会议纪要发给所有人；每个人只解开自己有权看的那部分。

> **最快体验（30 秒）**：在仓库根目录运行 `node ember-hub/index.mjs`，浏览器会打开 http://localhost:4180 。填一个显示名、点「生成我的钥匙」，再点「试试演示会议」：导入一场虚构的周会，你当组织者，处理完就能看到封存纪要。不需要装依赖；没有 DeepSeek key 也能跑（走 mock），有 key 的放法见下面「启动」。想看五个角色各看到什么：`node ember-hub/tool/demo.mjs --start`。

炉灵（Ember）按查塔姆规则整理会议：**说了什么可以带出会议室，谁说的不可以。** Ember Hub 把炉灵的输出做成一个本地网页：去名后的公开层人人可读，其余内容按身份加密，封在同一个签了名的 JSON 文件里。

| 读者 | 能看到 |
|---|---|
| 组外的人 | 公开层（去名纪要） |
| 参会者 | 公开层 + 会内敏感片段（黄色高亮：「因为你在场」） |
| 发言人 | 以上内容 + 自己那几条的归属（页边注：「你说的」） |
| 组织者 | 参会者能看到的 + 每个议题有几个人发言，**看不到是谁** |

设计稿见 [docs/plans/sealed-minutes.md](../docs/plans/sealed-minutes.md)；加密库在 [ember/seal/](../ember/seal/)（Ember Hub 不改它）。

## 启动

以下命令都在仓库根目录（`git clone` 出来的那个目录）的 PowerShell 里运行。只需要 Node 22+（推荐 24），不用 `npm install`。

**1. （可选）放 DeepSeek key。** 新建 `.data/ember-hub/deepseek.env`（`.data/` 不进 git）：

```powershell
New-Item -ItemType Directory -Force .data/ember-hub | Out-Null
Set-Content .data/ember-hub/deepseek.env 'LARES_AI_LLM_KEY=sk-你的key'
```

可选再加 `LARES_AI_LLM_BASE_URL=`（缺省 `https://api.deepseek.com`）、`LARES_AI_LLM_MODEL=`。没有这个文件，或者设了 `$env:EMBER_HUB_LLM='mock'`，就走确定性的 mock：能跑通全部流程，但去名质量差，问答也只是关键词匹配。

**2. 启动。** 二选一：

```powershell
node ember-hub/index.mjs                      # 空白的 hub，打开 http://localhost:4180
node ember-hub/tool/demo.mjs --start          # 先灌演示会议（5 个演示身份、认领好座位），再以演示模式启动
```

`demo.mjs --start` 处理一场会（真 DeepSeek 约 20 秒），打印每个演示身份的一键登录链接（`/demo/ana`、`/demo/tomas`……），然后在同一个窗口里起服务；Ctrl+C 停止。加 `--zh` 用中文周会。每运行一次就多一场演示会议。不带 `--start` 只灌数据，之后用 `$env:EMBER_HUB_DEMO='1'; node ember-hub/index.mjs` 启动。详见 [DEMO.md](DEMO.md)。

其它环境变量：`EMBER_HUB_PORT`（缺省 4180）、`EMBER_HUB_DATA`（缺省 `.data/ember-hub`，key 文件也从这里读）、`EMBER_HUB_DEMO=1`（允许「以演示用户登录」）、`EMBER_HUB_NO_OPEN=1`（不自动开浏览器）。

测试：`node --test ember-hub/`（解析器、API 与登录、认领与重封、公开分享、Playwright 端到端）。真 DeepSeek 的端到端：`$env:EMBER_HUB_E2E_REAL='1'; node --test ember-hub/test/e2e.test.mjs`。截图写到 `.data/ember-hub/shots/`。

## 使用流程

1. **生成钥匙。** 第一次打开，填一个显示名，浏览器生成两对密钥（X25519 加解密、Ed25519 签名），存在本机 IndexedDB。可以「备份我的钥匙」（下载 JSON）和「从备份恢复」。页面显示一个短指纹。
2. **导入会议。** 「新会议」里拖入或粘贴转写。支持 Zoom / Teams / Google Meet 导出的 WebVTT（含 `<v 姓名>` 声音标签）、带「姓名：」的 SRT、「姓名：内容」的纯文本（含 Teams 复制粘贴的「姓名  0:03」格式）。页面先显示识别到的发言人，可以选「其中哪一位是你」。
3. **交给炉灵。** 服务器在后台跑真实的炉灵管道（DeepSeek 去名、写纪要），再按身份封存；页面实时显示四步进度：解析、去名、撰写、封存。真 DeepSeek 处理演示周会约 20 秒。
4. **发认领链接。** 每个发言人标签一条 `/claim/<token>` 链接，或者一条统一的「认领座位」链接（`/seat/<token>`，每人自己选，也可以选「我在场，但没有发言」）。有人认领，服务器就用 `resealFor` 重新封存；没人认领的座位，什么都不会封给他。
5. **打开纪要。** 浏览器下载封存文件，用自己的私钥在本地解开。「查看身份」可以切到「组外的人看到的」：这是真正的公开版文件（封条全部去掉）用空钥匙打开的结果，不是前端假装隐藏。
   图例旁的「你解开了 N 个封条 ⓘ」：点 ⓘ 看明细，只按你自己能知道的类型拆（会内片段、名字、你的归属、人数统计）；其余封条的类型对你是加密的，只说明它们属于别人（各自发言人的归属、或只给组织者的统计），看不到是正常的。
6. **导出与分享。** 下载封存文件（`.ember.json`，可以随便转发，别人读到什么取决于他的钥匙）；或者「下载我能看到的文本（.md）」：人读的版本，议题名和标签按界面语言（系统议题「会内事项 / Room-only」也一样，文件里存的值不变）；组织者可以生成公开链接 `/p/<token>`，无需登录，只含公开层。
7. **会内层也不写是谁说的。** 参会者看到的敏感片段（私事、未发表的数字）一律用「一位参会者」指代，不出现人名；「谁说的」只存在于封给发言人本人的归属封条里（「你说的」）。每个视图顶部有一行说明你是谁、能看到什么，以及可折叠的「这份纪要怎么读」。
8. **第一次用。** 书架为空时点「试试演示会议」：导入虚构的实验室周会，你当组织者（主持人那一席），有 DeepSeek key 就走真处理。
9. **问答。** 「问答」把你能解开的所有纪要作为上下文交给 DeepSeek，答案流式返回，并标出引用了哪几场会。**你的 AI 只看得到你能解开的内容。** 同一个问题「我在预算上说了什么？」，发言人得到自己的原话，组外的人只得到不带归属的内容。

## 信任模型（本地开发版）

**浏览器负责解密。** 私钥只在浏览器里（IndexedDB 或你的备份文件）。服务器只存公开身份 `{id, name, encPub, sigPub}`。登录是：服务器发一个一次性随机挑战，浏览器用 Ed25519 私钥签名，服务器用 `sigPub` 验签，然后发会话 cookie。服务器从不替用户解密，`/api/meetings/:id/artefact` 返回的是密文。浏览器打开纪要时钉死 Ember 的签名公钥（`openArtefact(a, me, {signer})`），被改过的文件或别人签的文件打不开。

**服务器持有私密源数据。** 为了在有人认领座位时重新封存，服务器保留每场会的 `source`（`.data/ember-hub/meetings/<id>.source.json`）：里面有真名、敏感片段原文、每条的发言人标签。也就是说，**运行服务器的人能看到全部内容**，包括谁说了什么。这是本地开发版有意接受的折中：服务器就是你自己的电脑。原始转写只在处理期间保留（为了崩溃恢复和「重试」），封存成功后删除。Ember 的签名私钥也在服务器上（`ember-identity.json`）。

**问答会把明文交出去。** 提问时，浏览器把自己解开的纪要明文发给服务器，服务器只转发给 DeepSeek（不记日志、不落盘）。对个人助手来说这是预期行为，但要知道：DeepSeek 会看到你能看到的那部分。系统提示要求模型只根据上下文回答、标出处、遵守去名规则，只有带「YOUR OWN ATTRIBUTION」标记的条目才能说「你说过」。

**组外的人能从文件里推断出什么（元数据）：**

- 标题、日期、议题名、每条的类型（决定 / 待办 / 想法 / 事实），以及公开层正文；
- 正文里哪些位置被封存了（🔒 的位置）、一共有多少个封条；
- 每个封条的密文长度只按固定档位（32 / 128 / 512 / 2048 字节）泄露；封条类型（归属 / 名字 / 敏感 / 人数）不写在文件里；每个封条的密钥槽数量相同（用假槽补齐、顺序打乱），看不出收件人是谁、有几个；但封条总数和它们挂在哪条正文上仍然可见，能粗略透露「哪段话比较敏感」；
- `meta.participants` 的人数（匿名编号）；
- 公开链接本身是不记名令牌，拿到就能读公开层。

**认领链接是不记名令牌。** 谁先打开谁认领。认领错了，组织者可以在「发言人与认领」里重置，旧链接失效、此人的封条被移除。

## 局限

- 关口漏判的名字会以明文留在公开层，加密帮不上忙（见 EmberBench 的结果）。mock 模式的去名质量很差，只用于测试。
- 不做密钥轮换、吊销、多设备同步、前向保密。重新封存后，已经下载的旧文件仍能被旧收件人打开；「重置认领」不能收回别人已经下载过的文件。
- 丢了钥匙（清浏览器数据又没备份）就打不开封给你的内容；用同一个显示名再生成一把钥匙，是另一个身份。
- 演示身份（`.data/ember-hub/demo/identities.json`）连私钥一起存在磁盘上，只用于本机演示；`EMBER_HUB_DEMO=1` 时服务器会把它们发给浏览器。
- 只监听 127.0.0.1，没有 HTTPS、没有限流。跨站写请求按 Origin 拒绝，这是最低限度的 CSRF 防护。
- 处理任务在服务器进程内存里跑。处理中途重启：服务器启动时会用保存的转写（`meetings/<id>.transcript.json`，封存成功后即删除）重新处理；转写不在了就标成失败，组织者在会议页点「重试」。
- 解析器只有一份：`ember/seal/transcript.mjs`（WebVTT / SRT / 纯文本 / 时间戳），hub 和 seal CLI 共用。

## 目录

```
ember-hub/
  index.mjs              启动入口
  server/app.mjs         HTTP：JSON API + 静态文件 + SSE 进度
  (ember/seal/transcript.mjs  转写解析，hub 直接引用)
  server/llm.mjs         DeepSeek（凭据文件、流式问答）与 mock
  server/store.mjs       .data/ember-hub/ 下的 JSON 文件
  server/seal-adapter.mjs  ember/seal 的唯一入口
  web/                   单页应用（原生 JS/CSS）：app.js、i18n.js（全部中英文文字）、keystore.js、style.css
  tool/demo.mjs          演示数据
  test/                  node:test 单元测试 + Playwright 端到端
```

## API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/config` | 是否演示模式、LLM 模式、Ember 的公开身份（用于钉签名） |
| GET | `/api/auth/challenge` | 一次性登录挑战（5 分钟） |
| POST | `/api/auth/register` | `{identity: 公开身份, challenge, signature}`，验签后建用户并登录 |
| POST | `/api/auth/login` | `{id, challenge, signature}` |
| POST | `/api/auth/logout` | |
| GET | `/api/me` | 当前用户 |
| POST | `/api/parse` | `{transcript}` → 格式、发言人、段数（导入前预览） |
| GET | `/api/meetings` | 与我有关的会议（带我的角色）+ 我打开过的公开分享 |
| POST | `/api/meetings` | `{title, date, lang: auto/zh/en, transcript, myLabel?}`（或直接 text/plain 正文），后台处理 |
| GET | `/api/meetings/:id` | 详情；组织者另有认领链接、认领页、公开链接 |
| GET | `/api/meetings/:id/events` | SSE 进度 |
| GET | `/api/meetings/:id/artefact` | 封存文件（密文）；`?download=1` 作为附件下载 |
| GET | `/api/meetings/:id/public` | 公开版（去掉所有封条，签名仍然有效） |
| POST/DELETE | `/api/meetings/:id/share` | 组织者开 / 关公开链接 |
| POST | `/api/meetings/:id/speakers/:label/reset` | 组织者重置某个座位 |
| GET/POST | `/api/claim/:token` | 认领链接的预览 / 认领 |
| GET/POST | `/api/seat/:token` | 统一认领页：列出座位 / `{label}` 或 `{attendee:true}` |
| GET | `/api/public/:token` | 公开分享（不需要登录） |
| POST | `/api/ask` | `{question, context:[{meetingId,title,date,text}]}` → SSE 流式答案 + 引用 |
| GET | `/api/demo/identities`、`/api/demo/identity/:slug` | 只在 `EMBER_HUB_DEMO=1` 时存在 |

# Ember Hub · 封存纪要

同一份会议纪要发给所有人；每个人只解开自己有权看的那部分。

> **最快体验（30 秒）**：在仓库根目录运行 `node ember-hub/index.mjs`，浏览器会打开 http://localhost:4180 。点「试试样例会议」：导入一场虚构的周会，你当组织者，写好以后先由你看一遍，再发布，每人一条链接。不用注册，不用装依赖；没有 DeepSeek key 也能跑（走 mock，写得很差，只看流程），有 key 的放法见下面「启动」。想直接看每个角色各看到什么：`node ember-hub/tool/demo.mjs --start`。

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
node ember-hub/tool/demo.mjs --start          # 先灌一场已发布的演示会议，打印每个角色的链接，再以演示模式启动
```

`demo.mjs --start` 处理一场会（真 DeepSeek 约 20–40 秒）、直接发布（跳过「过目」，只为演示），打印每个角色一条链接：组织者（`/demo/ana` 登录）、两位发言人和一位没发言的人（个人链接）、外人（公开链接），然后在同一个窗口里起服务；Ctrl+C 停止。加 `--zh` 用中文周会。每运行一次就多一场演示会议。不带 `--start` 只灌数据，之后用 `$env:EMBER_HUB_DEMO='1'; node ember-hub/index.mjs` 启动。详见 [DEMO.md](DEMO.md)。

其它环境变量：`EMBER_HUB_PORT`（缺省 4180）、`EMBER_HUB_DATA`（缺省 `.data/ember-hub`，key 文件也从这里读）、`EMBER_HUB_DEMO=1`（允许「以演示用户登录」）、`EMBER_HUB_FLOW=legacy`（新会议走以前的「认领座位」流程；缺省是审阅 + 个人链接）、`EMBER_HUB_NO_OPEN=1`（不自动开浏览器）。

测试：`node --test ember-hub/`（解析器、API 与登录、发布与个人链接、旧的认领流程、Playwright 端到端；新流程的浏览器测试在 `test/links.test.mjs`）。真 DeepSeek 的端到端：`$env:EMBER_HUB_E2E_REAL='1'; node --test ember-hub/test/e2e.test.mjs`。截图写到 `.data/ember-hub/shots/`。

## 使用流程

**组织者**

1. **导入。** 拖入文件，或者把文字粘贴进来：Zoom、Teams、Google Meet、Otter、腾讯会议、飞书妙记等导出的 .docx / .txt / .srt / .vtt 都可以（见下面「能导入哪些文字记录」）。文件在浏览器里读。只有「说话人 1 / 2 / 3」的，会列出每个人说过的几句话，让你填上名字；认不出谁在说话的，会说明读到了什么、怎么改，不会当成一个人说的。填标题，选哪一位是你。浏览器在这时悄悄做一把钥匙（两对密钥，X25519 加解密、Ed25519 签名，存在 IndexedDB），不问名字。
2. **等半分钟左右。** 进度条的六步对应真实的模型调用：换代号、写第一稿、逐句对照、找会内的话、再核一遍、加密保存。
3. **过目（`/m/<id>`）。** 版面就是大家会读到的那一页，封着的地方对你可见并带火漆。点一条，旁边是它依据的原话；可以改文字、封起一段（鼠标拖选、触屏选字，或键盘 Shift + 方向键）、公开、整条封起、删掉、改议题名、改标题，每一步都能撤销。「外人会读到的」随时能看。没发布的改动加密后存在服务器上，刷新、换设备（用备份的钥匙）都在。
4. **发给大家（`/m/<id>/share`）。** 改名字、加上没发言的人、去掉不发的人，然后发布。每人一条链接，可以复制成一条写好的消息（用会议的语言）。公开链接另放一处。没有「复制全部」：一次贴出所有人的链接正是最容易出的错。
5. **以后回来。** 链接都还在；改内容、加人、去掉人、换新链接，再发布一次生效。这时页面会提醒存一份钥匙备份：没有这把钥匙，草稿和链接谁也找不回来。

**收到链接的人（`/v/<id>#k=…`）**

- 点开就是自己的那一份，不用账号。钥匙读完就从地址栏拿掉，放进这个标签页的 `sessionStorage`，所以刷新还能开。
- 「收在这个浏览器里」把钥匙存进 IndexedDB，之后在书架里找得到，也能用于「问答」（要先点一下做一把自己的钥匙，匿名访客不能提问）。
- 少了钥匙、钥匙坏了、被去掉了、会议删了、浏览器太旧、地址不是 https、连不上：各有一页，说明发生了什么、接下来怎么办。

**带走。** 纪要旁边可以复制（富文本和纯文字一起放进剪贴板）、只复制待办、下载 Word。缺省是公开版；换成「我能看到的」以后，复制和下载的内容开头都有一行「含会内内容」，会内的话标了底色，Word 的文件名和页脚也写明。选择不会被记住。「你说的」和发言人数不会带出去。

**问答。** 把你能打开的所有纪要（自己的会、收下的链接、公开链接）作为上下文交给 DeepSeek，流式回答并标出来源。

**旧会议**照常能打开；组织者在会议页可以选择改用个人链接，不改也行。

## 能导入哪些文字记录

解析只有一份：`ember/seal/transcript.mjs`。测试样本在 [test/fixtures/transcripts.mjs](test/fixtures/transcripts.mjs)，版式照着下面的来源，内容是编的。

| 工具 | 格式 | 依据 |
|---|---|---|
| 腾讯会议 | .txt：`姓名(00:00:13): …` | **真实导出文件**：[1](https://github.com/c4pr1c3/cuc-ns4ai-ppt/tree/main/recordings/2026-09-17)、[2](https://github.com/huanggaole/huanggaole.github.io/tree/main/paper3_CoG_26_Creative_Agency/notes_SCN)。.docx 只有[帮助文档](https://meeting.tencent.com/support/topic/1857/)，没有样本 |
| 飞书妙记 | .txt：关键词、`说话人 1 00:12` 换行正文 | **真实导出文件**：[1](https://github.com/mario206/qqsrx)、[2](https://github.com/SingularGuyLeBorn/Awesome-CS336-NoteForEveryone)。.srt 只有[开放平台文档](https://open.feishu.cn/document/minutes-v1/minute-transcript/get)，没有样本 |
| 钉钉闪记 / AI 听记 | .docx、.srt | 只有[帮助文档](https://help.dingtalk.io/ai-minutes/use-ai-minutes)和第三方脚本，**没见过真实文件** |
| 通义听悟 | .docx、.txt：`发言人1 00:00` | [帮助文档](https://tingwu.aliyun.com/helpcenter/3117b0)和[第三方解析程序](https://github.com/cat-xierluo/legal-skills)，**没见过注明出处的真实文件** |
| 讯飞听见 | .txt：`说话人1 00:00:01 --> 00:00:04`；.srt | [用它做引擎的服务的解析程序](https://github.com/YiniRuohong/sonicrhino-client)和[帮助页](https://zskzs.iflytek.com/myfiles/6429886b-e692-4107-866c-1b81438b052e/gzhqd.html)，**没见过它自己的导出文件** |
| Zoom | 云录制 .vtt、本地字幕 .txt（`[姓名] 13:53:41`） | **真实导出文件**：[1](https://github.com/secwest/unprompted-vtt)、[2](https://github.com/revgizmo/engager)、[3](https://github.com/c049/trapped-ion-rl-control-3) |
| Microsoft Teams | .docx（一段一个人，段内换行）、.vtt | .docx **真实文件的内容和段落结构**：[1](https://github.com/PowerShell/PowerShell-RFC/tree/master/CommunityCall/notes)、[2](https://github.com/cassiocassio/bristlenose)；.vtt 是[官方文档里的例子](https://learn.microsoft.com/graph/api/calltranscript-get) |
| Google Meet | .docx、文字（会跳过前面 Gemini 写的摘要） | **真实文件的内容**：[1](https://github.com/akash-network/community/tree/main/sig-chain/meetings)、[2](https://github.com/cassiocassio/bristlenose) |
| Otter | .txt | **真实导出文件**：[1](https://github.com/ila/TUM) |
| 其它 | SRT、WebVTT、`姓名：内容`、`[00:01:02] 姓名：内容`、网页上复制的「姓名 / 时间 / 正文」各占一行 | 通用写法 |

.docx 都是用测试里自己拼的文件验证的，没有拿到过上面任何一家的原始 .docx。文字可以是 UTF-8、UTF-16 或 GBK；.docx 解压后最多 40 MB。PDF、.doc、表格和录音会说明为什么不行、该怎么换。

## 两种会议流程

| | `links`（缺省：审阅 + 个人链接） | `legacy`（以前的：认领座位） |
|---|---|---|
| 怎么选 | 缺省 | 建会时带 `flow:"legacy"`，或启动时设 `$env:EMBER_HUB_FLOW='legacy'` |
| 处理完的状态 | `review`（未发布），组织者审阅后发布，变成 `ready` | 直接 `ready` |
| 收件人要做什么 | 打开一条链接，不用注册 | 生成钥匙、认领座位 |
| 磁盘上的私密源数据 | 只有加密给组织者的密文 | **明文** `meetings/<id>.source.json` |

旧会议照常能打开。组织者可以用 `POST /api/meetings/:id/convert` 把一场旧会议转成 `links`：源数据加密给组织者，明文文件删除，座位关闭，已认领的人仍能打开原来那一版。

## 信任说明：谁在什么时候能看到什么

以下说的是 `links` 流程，除非另外注明。

**组织者。** 转写是组织者提供的，链接也是组织者的浏览器生成的，所以**组织者在技术上能打开每个人的版本**，审阅页也会直接给他看原话和说话人。「组织者看不到谁说了什么」只对封存文件里他自己的那一版成立（他只看到每个议题有几个人发言），对手里有转写的人不成立。组织者还可以改写、解封或删掉任何一条；文件上 Ember 的签名证明的是「这一版由这台服务器发布，之后没被改过」，不证明内容忠于会议。

**拿到个人链接的人。** 链接 `/v/<会议 id>#k=<种子>` 是**不记名的秘密：谁拿到，谁就能读那个人的版本**，包括「你说的」。浏览器不会把 `#` 后面的部分发给服务器，但它会留在聊天记录和邮件里。页面读到钥匙以后会把它从地址栏和「后退」列表里拿掉，**但 Chrome 的历史记录里仍会留下第一次打开时的完整地址**（实测；网页没有办法删它），所以用公用电脑看完要清浏览记录。以后注册账号的人可以把这把钥匙存进自己的钥匙串，不需要服务器重新封存。

**组外的人。** `GET /api/v/<会议 id>` 不需要登录，返回的就是封存文件本身：公开层加密文，没有别的。会议 id 是 144 位随机数，猜不到；拿到 id 而没有种子的人，看到的是公开层。能推断出什么，见下面「元数据」。

**撤销。** 重新发布时去掉这个人，他的链接就打不开新版本里封存的内容，只剩公开层。**已经保存了旧文件的人仍然能打开旧文件**，这一点收不回来。对比两个版本，也能看出哪几条改过。

**运行服务器的人。**
- *处理时*：转写明文在内存里；同时有一份明文写在 `meetings/<id>.transcript.json`，用来在崩溃后恢复。加密的草稿存好以后立即删除。这个明文窗口从上传开始，到处理成功为止，通常几十秒；**处理失败时它会一直留着**，直到「重试」成功或组织者删除会议（`DELETE /api/meetings/:id`）。删除是普通的文件删除，不是安全擦除。
- *发布时*：组织者的浏览器把明文源数据发回来，服务器在内存里套用决定、封存、签名，不写盘、不写日志。所以一台被改过的服务器可以在这两个时刻偷看或偷存；这里的保护针对的是事后拿到磁盘的人，不针对恶意的服务器。
- *平时*：磁盘上有封存文件、加密给组织者的草稿（`.draft.json`）和笔记（`.notes.json`）、会议记录（标题、日期、人数、版本号）、账号（显示名和公钥）、Ember 的签名私钥。收件人名单只在加密的草稿里。
- *标题是公开的*，明文存盘，也写进封存文件。标题里有人名，就等于公开了这个人名（审阅会提示 `name-in-title`）。
- *账号显示名*明文存在 `users.json` 里，和会议里的发言人标签没有关联；但如果组织者用真名注册，会议记录里的 `ownerId` 能对应到他。

**旧流程（legacy）** 没有这些保护：发言人标签、谁认领了哪个座位、敏感片段原文和每条的说话人，都以明文留在服务器上。

**DeepSeek。**
- *处理转写时*，会收到**整场会议的发言内容**，包括私事和未发表的数字；发言人姓名换成代号（`[Speaker 2]`、`S1`），同一个代号从头到尾指同一个人，所以它知道「同一个人说了哪些话」。会议标题不发送，邮箱地址会去掉。发给模型的每条用户消息都先经过一道姓名过滤（`ember/seal/from-transcript.mjs` 的 `nameFilter`）。
- *真名仍可能到达 DeepSeek 的情况*：会上提到的**第三方**，如果关口的识别规则不认识这个名字（少见的外国姓名尤其容易漏）；公众人物（故意保留）；发言人的绰号、误拼、三个字母以下的小写名字，以及本身是普通单词的名字写成小写或出现在句首时（will、mark、may）。
- *用「问答」时*，会收到你的问题，加上你能解开的全部纪要明文（含标题、日期和你能看到的真名）。服务器只转发，不记录。
- 没有 key 或用 mock 时，什么都不发出去。

**浏览器负责解密。** 私钥只在浏览器里（IndexedDB、备份文件或链接的 `#` 之后）。账号登录是对一次性随机挑战签名。浏览器打开纪要时应钉死 Ember 的签名公钥（`openArtefact(a, me, {signer})`），被改过的文件或别人签的文件打不开。

**元数据：组外的人能从文件里推断出什么**

- 标题、日期、语言、版本号、议题名、每条的类型（决定 / 待办 / 想法 / 事实），以及公开层正文；
- 正文里哪些位置被封存了，一共有多少个封条；
- 每个封条的密文长度只按固定档位（32 / 128 / 512 / 2048 字节）泄露；封条类型不写在文件里；
- 每个封条的密钥槽数量相同，`links` 流程里补齐到 8 的倍数，所以只能看出收件人数的大致档位；假槽用真实的公钥填充，和真槽无法区分（2026-12-25 之前生成的文件里，假槽是随机字节，可以被认出来，从而数出收件人数）；
- `meta.participants` 的长度，也就是发言人数（匿名编号）；
- `/p/<token>` 公开链接同样是不记名令牌，但只含公开层。

### 审阅的提示能抓到多少

`buildReview` 的 `flags` 是提醒，不是保证。在没有参与调试的三场会上（[ember/seal/eval](../ember/seal/eval/README.md)），66 条里有 4 条不准确，约十六分之一，中、高等级的提示一条也没抓到。审阅页把这个数字直接写给组织者看。**没有提示的条目也要看。**

### 公开模式（放在服务器上给别人用）

`EMBER_HUB_PUBLIC=1` 时打开，缺省关着，本地运行不受影响。实现在 [server/public.mjs](server/public.mjs)，部署在 [deploy/ember-hub](../deploy/ember-hub/README.md)。上面的信任说明仍然成立，差别是**服务器不再是你自己的电脑**：

- **运行服务器的人**在处理会议和发布的那一刻，有办法读到、存下转写明文；「问答」经过时也一样。页面在落地页、导入页和问答页都直接写明。标题和公开层他随时读得到。封存管的是事后拿到硬盘的人和收到纪要的人。
- 转写明文只写在内存盘（`EMBER_HUB_PLAIN`，部署时是 `/run/ember-hub`），写完草稿就删；处理失败最多留 24 小时；会议 90 天到期自动删除；没有备份，删了就是删了。
- 建会、样例、问答要邀请码（登记一把新钥匙也要）；打开个人链接和公开链接什么都不要。邀请码可以随时停用，立刻生效；码本身不写进用户数据，只存编号。
- 没有演示登录、没有旧的认领流程、**没有录音**（录音的承诺是「声音不离开你的电脑」，在别人的服务器上不成立）。`/api/config` 里 `public` 非空、`recording:false`，新功能请照着判断。
- 有每码、每天、同时处理数、长度和 DeepSeek 花费的上限；花费在每一次请求上计量，重试和超时也算。会议先预留再开工；做到一半超了就算失败，不会拿降级的结果充数。
- 日志没有标题、姓名、会议 id（只有前 6 位）、钥匙和 IP。页面用严格的 CSP：不能有内联脚本、`style=""` 字符串和第三方请求。
- 一个来源 10 分钟内输错 8 次邀请码，这个来源要等 10 分钟；同一个出口后面的人会一起等。

## 局限

- 关口漏判的名字会以明文留在公开层，加密帮不上忙（见 EmberBench 的结果）。mock 模式的去名质量很差，只用于测试。
- 去名只认名字。改写过的私事、能让熟人猜出是谁的细节，仍可能留在公开层；审阅时 `edit` 会拦下直接写出的封存内容，但认不出换了说法的转述。
- 浏览器：X25519 和 Ed25519 先用浏览器自带的（Chrome 133 / 137、Firefox 130 / 129、Safari 17 起），没有的话载入 `ember/seal/vendor/` 里的 noble-curves（36 KB，MIT），两边的链接和文件完全通用。实测能打开个人链接：Chromium 89、101、120、156，Firefox 119、157，Playwright 的 WebKit 17.4、27.2（Windows 版，不等于 Safari）。**没有在 Safari、iPhone、安卓手机上测过，也没有在微信、飞书、钉钉、QQ 里测过**，聊天软件的情况只用它们的浏览器标识模拟过。重测：`node ember-hub/tool/browser-matrix.mjs`。
- WebCrypto 只在 https 或 localhost 上可用；用 http 打开别的电脑上的 hub，会看到一页说明。
- 聊天软件会改链接、清存储、拦下载：能认出来的会给出办法，认不出来的没有办法。
- JavaScript 版的曲线运算不是常数时间的，所以有自带的就不用它。
- 不做密钥轮换、多设备同步、前向保密。重新封存后，已经下载的旧文件仍能被旧收件人打开；「重置认领」不能收回别人已经下载过的文件。
- 丢了钥匙（清浏览器数据又没备份）就打不开封给你的内容；用同一个显示名再生成一把钥匙，是另一个身份。
- 演示身份（`.data/ember-hub/demo/identities.json`）连私钥一起存在磁盘上，只用于本机演示；`EMBER_HUB_DEMO=1` 时服务器会把它们发给浏览器。
- 本地运行时只监听 127.0.0.1，没有 HTTPS、没有限流；跨站写请求按 Origin 拒绝。要给别人用，用下面的公开模式，别把本地的端口直接开出去。
- 处理任务在服务器进程内存里跑。处理中途重启：服务器启动时会用保存的转写（`meetings/<id>.transcript.json`，封存成功后即删除）重新处理；转写不在了就标成失败，组织者在会议页点「重试」。

## 目录

```
ember-hub/
  index.mjs              启动入口
  server/app.mjs         HTTP：JSON API + 静态文件 + SSE 进度
  (ember/seal/transcript.mjs  转写解析，hub 直接引用)
  server/llm.mjs         DeepSeek（凭据文件、流式问答）与 mock
  server/public.mjs      公开模式：邀请码、限额、花费上限、响应头
  server/store.mjs       .data/ember-hub/ 下的 JSON 文件
  (ember/seal/review.mjs  审阅：buildReview / applyReview；link.mjs 个人链接；box.mjs 加密给组织者的草稿)
  server/seal-adapter.mjs  ember/seal 的唯一入口
  web/                   单页应用（原生 JS/CSS）：app.js（路由和其余页面）、review.js（过目）、share.js（发给大家）、
                         personal.js（个人链接页）、import.js / filetext.js / zip.js（读文件、填名字）、export.js / docx.js / clip.js（带走）、
                         inapp.js（聊天软件里）、boot.js（最先运行：打不开时说明原因）、reach-strings.js（这几页的文字）、draft.js（草稿与加密笔记）、reading.js（读纪要的一页）、core.js、i18n.js（全部文字）、keystore.js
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
| POST | `/api/meetings` | `{title, date, lang: auto/zh/en, transcript, myLabel?, flow?: links/legacy}`（或直接 text/plain 正文），后台处理 |
| GET | `/api/meetings/:id/draft` | links，组织者：`{box, notes, notesRev, status, revision}`。`box` 用 `openBox(me, box, {context:'draft:<id>'})` 打开，得到 `{v, source, decisions, recipients}` |
| PUT | `/api/meetings/:id/notes` | links，组织者：`{box, base?}`，浏览器加密给自己的笔记（各人的链接种子、没发布的改动）；服务器打不开。`base` 是上次读到的 `notesRev`，对不上就 409 `notes_changed` |
| PATCH | `/api/meetings/:id` | 组织者：`{title}`；下次发布时写进文件 |
| POST | `/api/meetings/:id/publish` | links，组织者：`{source, decisions, recipients:[{label\|null, pub}]}` → `{meetingId, revision, path, …}`；重新发布是同一个调用 |
| POST | `/api/meetings/:id/convert` | 组织者：旧会议转成 links |
| DELETE | `/api/meetings/:id` | 组织者：删除会议的全部文件 |
| GET | `/api/v/:meetingId` | 个人链接用：封存文件，不需要登录；只对已发布的 links 会议有效 |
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

# Ember Hub · 封存纪要

同一份会议纪要发给所有人；每个人只解开自己有权看的那部分。

> **最快体验（30 秒）**：双击仓库根目录的 `Ember Hub.cmd`（Windows；缺 Node 或 DeepSeek 密钥会说明，密钥在页面里粘贴）。也可以运行 `node ember-hub/index.mjs`，浏览器会打开 http://localhost:4180 。点「试试样例会议」：导入一场虚构的周会，你当组织者，写好以后先由你看一遍，再发布，每人一条链接。不用注册，不用装依赖；没有 DeepSeek key 也能跑（走 mock，写得很差，只看流程），有 key 的放法见下面「启动」。想直接看每个角色各看到什么：`node ember-hub/tool/demo.mjs --start`。

炉灵（Ember）按查塔姆规则整理会议：**说了什么可以带出会议室，谁说的不可以。** Ember Hub 把炉灵的输出做成一个本地网页：去名后的公开层人人可读，其余内容按身份加密，封在同一个签了名的 JSON 文件里。

| 读者 | 能看到 |
|---|---|
| 组外的人 | 公开层（去名纪要） |
| 参会者 | 公开层 + 会内敏感片段（黄色高亮：「因为你在场」） |
| 发言人 | 以上内容 + 自己那几条的归属（页边注：「你说的」） |
| 组织者 | 参会者能看到的 + 每个议题有几个人发言，**看不到是谁** |

设计稿见 [docs/plans/sealed-minutes.md](../docs/plans/sealed-minutes.md)；加密库在 [ember/seal/](../ember/seal/)（Ember Hub 不改它）。

## 启动

以下命令都在仓库根目录（`git clone` 出来的那个目录）的 PowerShell 里运行。只需要 Node 22+（推荐 24），不用 `npm install`。录音功能第一次用时会自己下载识别模型（约 377 MB，见「录音」）。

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

其它环境变量：`EMBER_HUB_PORT`（缺省 4180）、`EMBER_HUB_DATA`（缺省 `.data/ember-hub`，key 文件也从这里读）、`EMBER_HUB_DEMO=1`（允许「以演示用户登录」）、`EMBER_HUB_FLOW=legacy`（新会议走以前的「认领座位」流程；缺省是审阅 + 个人链接）、`EMBER_HUB_NO_OPEN=1`（不自动开浏览器）、`EMBER_HUB_SPEECH`（识别模型放在哪，缺省 `<数据目录>/speech`）。

测试：`node --test ember-hub/`（解析器、API 与登录、发布与个人链接、旧的认领流程、Playwright 端到端；新流程的浏览器测试在 `test/links.test.mjs`）。真 DeepSeek 的端到端：`$env:EMBER_HUB_E2E_REAL='1'; node --test ember-hub/test/e2e.test.mjs`。截图写到 `.data/ember-hub/shots/`。

## 使用流程

**组织者**

1. **录音，或者导入。** 没有文字记录的话，在「新会议」点「开始录音」，见下面「录音」。已经有的话，拖入文件，或者把文字粘贴进来：Zoom、Teams、Google Meet、Otter、腾讯会议、飞书妙记等导出的 .docx / .txt / .srt / .vtt 都可以（见下面「能导入哪些文字记录」）。文件在浏览器里读。只有「说话人 1 / 2 / 3」的，会列出每个人说过的几句话，让你填上名字；认不出谁在说话的，会说明读到了什么、怎么改，不会当成一个人说的。填标题，选哪一位是你。浏览器在这时悄悄做一把钥匙（两对密钥，X25519 加解密、Ed25519 签名，存在 IndexedDB），不问名字。
2. **等半分钟左右。** 页面上直接看得到纪要写成的过程：名字换成代号，议题和要点逐条出现，核对后改正的字划掉重写，不公开的内容盖上火漆；写完后同一页变成检查页。页面上的内容都来自处理过程的真实事件。六步对应真实的模型调用：换代号、写第一稿、逐句对照、找会内的话、再核一遍、加密保存。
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

## 让 Ember 进会

「新会议」的第一件事是粘贴会议链接，或者整段邀请（会从里面取出会议号、密码、标题和时间，可以到时间再进）。每种会议走它自己允许的路，走不通的会说明原因，并给出别的办法：

| 会议 | 怎么做 | 为什么 |
|---|---|---|
| Teams | Ember 以访客身份进会，名字是「Ember 纪要 / Ember Notes」 | 网页版让访客进；Teams 会标出机器人，由主持人决定 |
| Jitsi | 同上；每个人的声音是分开的，名字不会错 | 自建的也行：粘贴地址时会看它是不是 Jitsi |
| 飞书 / Lark | 组织者自己建的飞书机器人进会（官方接口），页面上有五步设置说明 | 飞书不允许用脚本进网页版 |
| 腾讯会议 | 不进会。用官方的个人口令列出你录制的会议，取文字和参会人的进出时间 | 许可协议禁止自动化工具进会；国内会议的网页也不提供浏览器入会 |
| Zoom、钉钉、Google Meet | 不进会，改用录音或导入 | Zoom 拦下自动访客；钉钉的协议不允许；Meet 没有验证过访客能进 |

**在会里的规矩**（`ember-meet/manners.mjs`）：进会就在聊天里说明自己在记录、不保留录音、怎么让它走。任何人发「Ember 离开」它就走；「Ember 暂停 / 继续」管不想记的时候，暂停时说的不识别、不保存、不发出。被点名才回答，只根据这场会到现在的内容、只用提问的人在场时听到的部分，不带名字。散会、只剩它自己、被拒绝或被移出时离开，不再重试。它不隐瞒自己是自动程序。

**人变少以后**：两分半钟内至少两个人、并且至少一半人离开，而还有两个以上的人在，Ember 就先停下，在聊天里问。有人说「继续」，后面的另写一份纪要，只给那时在场的人；十分钟没人理就离开。停下前最后几秒可能会丢：宁可少记，不把后面的话记进前面那份。

**文字从哪来**：平台字幕带名字、语言也对，就用字幕；否则取会议网页的声音，用录音那套模型在本机识别，名字看页面上「正在说话」的是谁，对不上的最后问你。声音读过一段就清零，散会时文件删除。会中的文字存在 `<data>/attend/<id>/`，纪要开始写就删；Hub 中途关掉，下次启动时已经记下的还在。

**账号**：腾讯会议的口令和飞书的 App ID、App Secret 存在 `<data>/accounts.json`，只在这台电脑上，不进日志，不交给模型，页面上可以断开。腾讯会议的口令本来还能预约和取消会议，这里的代码只能调用 `server/attend/tencent.mjs` 里列出的四个查询。

需要这台电脑上有 Playwright 和 Chrome / Edge / Chromium；没有就不显示这一项（`EMBER_HUB_ATTEND=off` 可以关掉）。公开模式不提供。VPN 或防火墙挡住 UDP 时听不到 Jitsi 的声音，Ember 会在聊天里和页面上说出来。

**验证过什么**：Jitsi 全程（粘贴链接 → 两份纪要 → 每个人的链接）用本机替身服务器和真的浏览器声音跑通；真服务器上验证过进会、聊天、暂停，声音没有（测试的电脑不通 UDP）。Teams 新版只走到「找不到此会议」为止，大厅、放行和字幕是 2026-12-03 用旧入口在真会里验证的。飞书和腾讯会议只对照文档写的回答测试过，没有连过真账号。真会怎么测见 [ember-meet/LIVE-TEST.md](../ember-meet/LIVE-TEST.md)。

## 录音

开会时点一下开始，开完点一下结束，写上名字，后面和导入一样。**声音只在这台电脑上，也在这台电脑上认成文字。**

1. **选「线上会议」或「面对面开会」。** 线上会议录两个声道：麦克风是「你」，电脑放出来的声音是别人。面对面只录麦克风。
2. **告诉大家。** 页面上有一句可以复制到聊天里的话。
3. **开始。** 线上会议时浏览器会问共享什么：选「整个屏幕」，打开底下的「同时分享系统音频」。没打开的话不会开始，会告诉你怎么改。画面立刻丢掉，不保存。
4. **录着。** 时间、两个声道的音量、刚刚听到的话都看得见；可以暂停。一个声道一直没声音、麦克风断开、共享停了、磁盘满了、Ember Hub 没回应、电脑睡过，都会说出来。
5. **开完了。** 大部分文字在开会时已经认好。每个声音给两三段可以点开听的话，写上名字；两个声音是同一个人就合并，认错的几段勾出来给别人。会上自报过名字（「我叫……」）的会提示。
6. **写纪要。** 点下去，录音、认出的文字、写了一半的名字，整个文件夹立刻删除，文字进入平常的流程。

**会丢什么。** 声音每秒写一次盘（写完并落盘才算数），同时先放在浏览器自己的数据库里，写好了才拿掉。所以刷新页面、关掉标签页、重启 Ember Hub、断电，最多丢最后一秒左右；回来以后可以「接着录」或「写纪要」。电脑睡着的那一段录不到，会标出来。

**声音在哪。** `<数据目录>/recordings/<id>/`：`audio.pcm`（没有加密的原始声音，一小时约 115 MB，线上会议 230 MB）、`words.json`、`who.*`、`edits.json`、`rec.json`。确认名字、或者点「现在就删除」，整个文件夹就没有了。这是普通的文件删除，不是安全擦除。**没有处理完的录音会一直留着**，书架最上面会列出来。

**用的东西**（第一次用时下载，逐个核对 SHA-256 / SHA-512，断了能接着下；每个文件都有两个来源，先答应的先用，中国大陆可以走 hf-mirror.com 和 npmmirror.com；会用 Windows 的系统代理）：

| 做什么 | 模型 | 许可证 | 大小 |
|---|---|---|---|
| 认字（中、英、混着说） | [X-ASR-zh-en](https://huggingface.co/GilgameshWind/X-ASR-zh-en)，sherpa-onnx 的 int8 离线版 | Apache-2.0 | 176 MB |
| 分清谁在说（最多 8 个声音） | [NVIDIA Nemotron-3-Diarization](https://huggingface.co/nvidia/Nemotron-3-Diarization)，[ONNX int8 版](https://huggingface.co/joosthel/Nemotron-3-Diarization-ONNX) | OpenMDW-1.1 | 104 MB |
| 找出有人说话的地方 | [Silero VAD](https://github.com/snakers4/silero-vad) | MIT | 1.8 MB |
| 运行 | [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 2.0.4、[ONNX Runtime](https://github.com/microsoft/onnxruntime) 1.24.3 | Apache-2.0、MIT | 95 MB |

**认得多准。** 都是真实会议的录音和公开的参考文本，不是合成的声音（测量程序在 [tool/speech-bench](tool/speech-bench/)，2026-12-25，本机 Ryzen 9 8945HX、只用 CPU）。错误率：中文按字，英文按词，中英混说按字和词；不算标点、语气词和数字的写法。

| 只有一个人在说的句子 | 英文 近 / 远 | 中文 近 / 远 | 中英混说 | 用时 ÷ 录音时长 |
|---|---|---|---|---|
| **X-ASR（采用）** | **11.0% / 19.3%** | **4.2% / 9.3%** | **10.7%** | **0.019** |
| SenseVoice small | 12.0% / 23.6% | 4.9% / 9.9% | 14.2% | 0.027 |
| SenseVoice（Fun-ASR-Nano） | 17.8% / 28.2% | 6.3% / 11.7% | 13.3% | 0.031 |
| Paraformer（2025-10，四川话版） | 不能用 | 6.3% / 15.3% | 49.6% | 0.023 |
| Parakeet TDT 0.6B v3（只会欧洲语言） | 9.0% / 14.9% | 不能用 | 不能用 | 0.077 |
| FireRedASR2 CTC | 27.1% / 38.2% | 4.6% / 8.2% | 17.6% | 0.31 |
| Whisper large-v3-turbo（只测了 14–16 句） | 20.1% / 30.7% | 10.2% / 21.2% | 23.2% | 0.49 |

近 = 头戴麦克风，远 = 桌上的麦克风。英文 AMI（39 句），中文 AliMeeting（109–133 句，Parakeet 和 FireRed 各 60 句），混说 ASCEND（120–150 句，Parakeet 和 FireRed 各 60 句）。前六行里除 X-ASR 和 SenseVoice small 以外，用时是在电脑同时忙别的事时量的，只能看个大概。

整场会议（13 场，每场近、远各一次，共 26 次，17 到 88 分钟，2–5 人）经过和产品完全相同的程序：

| | 近 | 远 |
|---|---|---|
| 整场文字错误，英文 / 中文（几个人同时说话漏掉的也算） | 21% / 22% | 28% / 26% |
| 四个字词以上的句子，记到了别人名下：2 人 | 3.2% | 4.6% |
| 3 人 | 3.4% | 4.4% |
| 4 人（7 场，0.7%–17% 不等，抢话多的会最差） | 9.5% | 10.0% |
| 5 人（只有 1 场） | 2.5% | 1.6% |

整场的错误里多半是漏字，主要漏在几个人同时说话的时候：一个声道一次只能认出一个人。声音的个数在 26 次里有 21 次和人数一致，另外 5 次多出一个只有几句话的声音。「嗯」「对」这样一两个字的插话最容易记错人。

**有多快。** 一小时录音，全部重做一遍约 3 分钟；开会时边录边认，文字平时落后 3–20 秒，26 分钟的会点「开完了」以后 2 秒就能写名字。两个识别进程合计约 1.1 GB 内存、不到半个 CPU 核心，优先级低于会议软件。Ember Hub 刚打开后第一次认字要先载入模型，几秒到二十秒。

**对纪要有什么影响。** 拿一场 26 分钟、4 个人的真实会议（AliMeeting R8001_M8004，浏览器里实时录完、写名字、发布）和它的参考文本各写一份纪要：线上会议的录法（整场文字错误 30%），20 条对 21 条，查过的数字、日期和决定都在。桌上一个麦克风的录法（错误 40%），剩 15 条，金额和日期还对，但**原来的五条决定都变成了「有人提出」或「倾向」**：大概是因为拍板的那句「好，就这样定」常和别人的话叠在一起，没有认全（这一点没有逐句查证）。所以面对面的会，决定要自己核对，最好会上清楚地复述一遍。同一份文字让 DeepSeek 写两遍，选哪些事写进去本来就有出入。

**用不了的时候。** 目前只有 64 位 Windows（Intel / AMD）能在本机认字，其它系统还可以导入文字记录。录电脑里的声音要 Chrome 或 Edge（Firefox 和 Safari 不提供）；浏览器只允许在 localhost 或 https 上录音。线上会议里，坐在你旁边、共用你麦克风的人都会算成「你」。超过 8 个人时有些人会混在一起。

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

## 会议软件已经写好了纪要，或者只有纪要

**一段录音里有两场会。** 「其他人可以先下了」以后还接着谈的，导入时、录音填完名字以后会问一次：列出前后几句，你来确认、挪位置，或者说这是一场会。确认以后是两场独立的会，各写各的纪要，各有各的链接。让人离开的那句话、道别、前面提到「一会儿留一下」的句子，两边都不写。人多的那一场，文字、标题、封条数、时间和任何接口里都没有另一场；写它的模型也没有读过另一场。只有组织者看得到两场是一对。没回答的，发布时服务器会拦下来再问一次（409 `split_open`）。
规则加模型只负责提示：11 份虚构的记录（其中 4 份其实是一场会）没有漏，也没有误报，跑了四遍；8 段公开的真实会议录音没有误报。真实的「两场会」录音还没有测过。

**已有的纪要。** 腾讯会议、飞书、钉钉、Zoom、Teams 写好的纪要可以直接贴进来，或者放 .docx / .txt / .md。措辞和顺序不改：「张三认为…」改成「有人认为…」，归属只封给张三；待办的负责人照旧；私事、内部数字、客户名先封起来；对人的评价（「显得心不在焉」）单独列出来，去掉或确认保留以后才能发布（409 `remarks_open`）。没有文字记录可以对照，原文的错会留下，审阅页会写明。版式的来源和样例：[ember/seal/eval/minutes/README.md](../ember/seal/eval/minutes/README.md)。

**发出去。** 发布以后有三种现成的文字：发到群里的一条（最多三个要点、待办和日期、公开链接；负责人的名字要勾选才写）、邮件（带主题）、给每个人的（先写这个人自己的待办）。Hub 只有本机打得开的时候，三种都不放链接，直接写公开的内容，页面上会说明原因。

**客户和供应商的名字。** 不管从文字记录还是从现成的纪要来，客户、供应商、合作方、候选公司和项目的名字都默认封给在场的人（规则在 [ember/seal/parties.mjs](../ember/seal/parties.mjs)）。外人读到「一家客户的导出功能答复为三月可用」。飞书、DeepSeek 这类工具和教育部这类公共机构照常可读。审阅时点一次「公开这一处」，这家的名字在整份纪要里都公开。

接口：`POST /api/splits {transcript}` → `{sentences, cuts, mentions}`；`POST /api/meetings` 另收 `split`、`audience: [{at|time, present, title?}]`（来自参会人名单，精确）、`minutes`；`POST /api/meetings/:id/split` 事后拆分，或 `{answer:'one'}`。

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

**录音。** 声音不经过任何网络服务：浏览器发给本机的 Ember Hub，本机的程序认字。磁盘上有没加密的声音和文字，直到你确认名字或删除为止；能读你这台电脑的磁盘的人，在这段时间里能听到。联网只用来下载模型，下载时对方只知道你在下载什么。模型文件由固定的校验值核对，内容不对就不用。认字的程序是单独的进程，不写任何文件。放在公网上的 Ember Hub 不提供录音。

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
  server/attend/         进会：attend.mjs（一场会从头到尾）、ear.mjs（边听边认、读过就清）、accounts.mjs、tencent.mjs；各平台在 ../ember-meet/
  server/record/         录音：recordings.mjs（存盘、恢复、删除）、engine.mjs + worker.mjs（两个识别进程）、diarizer.mjs（分清谁在说）、
                         lines.mjs（拼成一句一句）、models.mjs（下载和核对模型）
  server/llm.mjs         DeepSeek（凭据文件、流式问答）与 mock
  server/public.mjs      公开模式：邀请码、限额、花费上限、响应头
  server/store.mjs       .data/ember-hub/ 下的 JSON 文件
  (ember/seal/review.mjs  审阅：buildReview / applyReview；link.mjs 个人链接；box.mjs 加密给组织者的草稿)
  server/seal-adapter.mjs  ember/seal 的唯一入口
  web/writing.js         写纪要的过程（事件来自 ember/seal/peek.mjs）；front.js 每份纪要开头的要点和待办、拆信；readas.js 发布前按人预览（在浏览器里真的封存再打开）；
                         start.js 新会议（录制 / 导入 / 会议链接的位置）；title.js 本地拟标题；mini.js 录音小窗；plate.js 书架上未完成的事、问答的问题和出处
  web/                   单页应用（原生 JS/CSS）：app.js（路由和其余页面）、review.js（过目）、share.js（发给大家）、
                         personal.js（个人链接页）、record.js + recorder.js + record-worklet.js（录音的页面、采集）、voices.js（名字、合并、拆分，和服务器共用）、record-strings.js、
                         import.js / filetext.js / zip.js（读文件、填名字）、export.js / docx.js / clip.js（带走）、
                         inapp.js（聊天软件里）、boot.js（最先运行：打不开时说明原因）、reach-strings.js（这几页的文字）、draft.js（草稿与加密笔记）、reading.js（读纪要的一页）、core.js、i18n.js（全部文字）、keystore.js
  tool/demo.mjs          演示数据
  tool/speech-bench/     识别和分人的测量（公开语料、参考文本），不随产品运行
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
| GET | `/api/meetings/:id/events` | SSE：步骤（所有能看这场会的人），以及只给组织者的中间结果 `{type:'peek', what:'names'\|'topics'\|'point'\|'checked'\|'sealed'\|'gone', …}`。文字已按公开层遮好；只在内存里，处理完就没有，不落盘、不进日志 |
| GET | `/api/meetings/:id/transcript` | 只给组织者，只在处理中或失败后（那时文字记录本来就还在）：`{lines:[[speaker, text]]}` |
| PUT | `/api/key` | 只在本地：第一次运行还没有 DeepSeek key 时，从页面填。先拿它试一次，再写进 `deepseek.env`，立刻生效；已有 key 时拒绝，也没有办法读回来 |
| GET | `/api/meetings/:id/artefact` | 封存文件（密文）；`?download=1` 作为附件下载 |
| GET | `/api/meetings/:id/public` | 公开版（去掉所有封条，签名仍然有效） |
| POST/DELETE | `/api/meetings/:id/share` | 组织者开 / 关公开链接 |
| POST | `/api/meetings/:id/speakers/:label/reset` | 组织者重置某个座位 |
| GET/POST | `/api/claim/:token` | 认领链接的预览 / 认领 |
| GET/POST | `/api/seat/:token` | 统一认领页：列出座位 / `{label}` 或 `{attendee:true}` |
| GET | `/api/public/:token` | 公开分享（不需要登录） |
| GET/POST/DELETE | `/api/speech` | 识别模型的状态 / 开始下载 / 停下（GET 不需要登录） |
| POST | `/api/attend/read` | 粘贴的文字里是哪种会议 |
| GET/POST | `/api/attend` | 我正在进行的 / 让 Ember 进会 `{text, title, lang, me, later}` |
| GET | `/api/attend/:id` | 状态、在场的人、最近几句 |
| POST | `/api/attend/:id/{now,pause,resume,leave,write,discard}` | 提前进 / 暂停 / 继续 / 离开 / 写纪要（可带 `names`）/ 删除 |
| GET/PUT/DELETE | `/api/attend/accounts[/tencent\|/feishu]` | 连了什么 / 连接 / 断开 |
| GET/POST | `/api/attend/tencent[/bring\|/auto]` | 最近录制的会议 / 取一场写纪要 / 自动取 |
| GET/POST | `/api/recordings` | 我没处理完的录音 / 新建 `{mode: call\|room}`，返回写入令牌 `writer` |
| GET/DELETE | `/api/recordings/:id` | 状态、进度、刚听到的几句 / 立刻删除全部 |
| POST/DELETE | `/api/recordings/:id/audio?at=&w=` | 追加声音（16 kHz、16 位、声道交错；`at` 是起始采样，重发没关系，有空缺回 409 `gap` 和文件长度）/ 只删声音 |
| POST | `/api/recordings/:id/{resume,pause,finish,retry}` | 换一个标签页接着录（旧的令牌失效）/ 暂停 / 结束 / 再认一次 |
| GET/PUT | `/api/recordings/:id/{naming,edits}` | 每一句、每个声音、名字提示 / 存下写了一半的名字 |
| GET | `/api/recordings/:id/clip?ch=&from=&to=` | 一小段声音（WAV），听声音认人 |
| POST | `/api/recordings/:id/confirm` | `{title, date, lang, me, edits}` → 建会、删录音，返回会议和 `audioDeleted` |
| POST | `/api/ask` | `{question, context:[{meetingId,title,date,text}]}` → SSE 流式答案 + 引用（`cited[].blocks` 是具体哪几条；`today` 是提问人的日期，可不给） |
| GET | `/api/demo/identities`、`/api/demo/identity/:slug` | 只在 `EMBER_HUB_DEMO=1` 时存在 |

# 真会测试

一次就要学到全部，所以都带着 dump 跑。数据放在 `.data/attend-live/<时间>/`（不进 git）：`log.txt` 和 `summary.json` 只有状态和数目；`dump/` 里有截图、名字和会上的话，看完就删。

仓库里不建账号、不建会议、不放口令。会议由用户开，账号由用户自己登录。

## Teams

操作的人先准备好这条命令，拿到链接就跑：

```powershell
node ember-meet/tool/live.mjs --url "<会议链接或整段邀请>" --lang zh --me "<用户在会里的名字>" [--write]
```

用户要做的：

1. 在 teams.live.com（或公司的 Teams）开一场会，自己先进去，最好再请一个人，或用手机再进一次。
2. 把会议链接发过来。
3. 等候的人里出现「Ember 纪要」时点允许。它可能被标成可疑或机器人，也要允许。
4. 两个人各说几句话，约两分钟；在会议聊天里发「Ember 暂停」，说一句，再发「Ember 继续」，然后问「Ember 刚才说了什么？」
5. 在聊天里发「Ember 离开」。

这次要确认的：公告有没有出现在聊天里（聊天的写和读）、`people in the list` 是不是人数、`words arrive … with a name`、有没有 `trouble: deaf`（没有声音）、离开。

## 飞书

用户要做的：

1. 用企业或团队账号，照 Ember Hub「新会议 → 连接飞书」页面上的五步建好应用，粘贴 App ID 和 App Secret。
2. 在飞书里开一场会，请另一个人进来。
3. 在会里打开「AI 总结」，再到「安全」里打开「允许智能体加入会议」。
4. 把会议链接粘贴到「新会议」，点「让 Ember 进会」。
5. 各说几句话，发「Ember 暂停」「Ember 继续」，最后发「Ember 离开」。

要确认的：这个组织有没有开放（没开放会显示 `lark_not_open`）；最后一页没有 `page_token` 时怎么接着取；字幕是整句还是逐步变长；`user_name` 有没有给。

## 腾讯会议

用户要做的：

1. 在腾讯会议里开一场至少两个人的会，打开云录制和逐字稿，说两三分钟，让一个人先走，再结束。
2. 等录制和逐字稿生成好。
3. 打开 <https://meeting.tencent.com/ai-skill.html>，登录，复制口令。
4. 在 Ember Hub「新会议 → 连接腾讯会议」里粘贴口令（不要发给任何人，也不要贴进聊天）。
5. 在列表里点「写纪要」。

要确认的：工具回答的字段名（代码按 REST 文档写，容得下几种写法）、名字是不是 base64、进出时间、一天能查几次。如果读不懂，用户在自己的终端里设好 `TENCENT_MEETING_TOKEN` 再跑下面这条，它只打印字段和类型，不打印内容：

```powershell
node ember-meet/tool/live.mjs --tencent
```

## Jitsi

```powershell
node ember-meet/tool/live-jitsi.mjs                        # 本机：服务器用替身，声音是真的 WebRTC
node ember-meet/tool/live-jitsi.mjs --server https://…     # 真服务器；网络要让 UDP 出去
```

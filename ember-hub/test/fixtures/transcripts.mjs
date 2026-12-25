// Transcript layouts of real tools, with invented content. `from`: where the layout comes from.
//   real     seen in a file that somebody exported and published (the URL points to it; nothing was copied but the layout)
//   parser   from a program that reads this tool's exports, not from an export itself
//   docs     the tool's help says that speakers and times can be exported, but shows no sample; the layout is a guess
export const FIXTURES = [
  { // https://github.com/c4pr1c3/cuc-ns4ai-ppt/tree/main/recordings/2026-09-17 (…-逐字稿文本-2.txt), https://github.com/huanggaole/huanggaole.github.io (paper3_CoG_26_Creative_Agency/notes_SCN)
    name: '腾讯会议 .txt', from: 'real', tool: 'tencent',
    text: '何静怡(00:00:13): 好，人齐了，我们开始。\n\n周建国(00:00:42): 我先说春游，地点两个：植物园、动物园。\n第一点：植物园便宜。\n\n4#(00:02:23): 我投植物园。\n\n何静怡(01:03:30): 那就定植物园。\n',
    speakers: ['何静怡', '周建国', '4#'], times: [13, 42, 143, 3810],
    lines: [['何静怡', '好，人齐了，我们开始。'], ['周建国', '我先说春游，地点两个：植物园、动物园。 第一点：植物园便宜。'], ['4#', '我投植物园。'], ['何静怡', '那就定植物园。']],
  },
  { // The .docx from 会中「导出」 (https://meeting.tencent.com/support/topic/1857/ lists PDF / Word / TXT, without a sample): assumed to hold the same lines
    name: '腾讯会议 .docx', from: 'docs', tool: 'tencent',
    docx: ['春游筹备会', '何静怡(00:00:13): 我们开始。', '', '周建国(00:00:42): 我先说春游。'],
    speakers: ['何静怡', '周建国'], lines: [['何静怡', '我们开始。'], ['周建国', '我先说春游。']], skipped: ['春游筹备会'],
  },
  { // https://github.com/mario206/qqsrx (2005/*.txt), https://github.com/SingularGuyLeBorn/Awesome-CS336-NoteForEveryone (CS336_Lecture/TxtFile(CN)/*.txt)
    name: '飞书妙记 .txt', from: 'real', tool: 'lark',
    text: '2026年10月20日 上午 11:34|58秒\n\n关键词:\n春游、植物园、预算\n\n文字记录:\n说话人 1 00:12 \n人差不多齐了，咱们开始吧。\n\n说话人 2 00:24 \n春游我先说两句？时间改成 9:30。\n\n说话人 1 01:02:05 \n好，就这么定。\n',
    speakers: ['说话人 1', '说话人 2'], times: [12, 24, 3725],
    lines: [['说话人 1', '人差不多齐了，咱们开始吧。'], ['说话人 2', '春游我先说两句？时间改成 9:30。'], ['说话人 1', '好，就这么定。']], skipped: ['关键词:', '春游、植物园、预算', '文字记录:'],
  },
  { // same files without blank lines, with names filled in as the product allows
    name: '飞书妙记, names filled in, no blank lines', from: 'real', tool: 'lark',
    text: '2026年7月14日 下午 10:12|1小时 21分钟 59秒\n关键词:\n预算、场地\n文字记录:\n何静怡 00:00\n先看预算。\n周建国 02:30\n一共三千。\n何静怡 03:07\n可以。\n李伟 03:30\n我没有意见。\n何静怡 03:59\n那下一项。',
    speakers: ['何静怡', '周建国', '李伟'], lines: [['何静怡', '先看预算。'], ['周建国', '一共三千。'], ['何静怡', '可以。'], ['李伟', '我没有意见。'], ['何静怡', '那下一项。']],
  },
  { // https://open.feishu.cn/document/minutes-v1/minute-transcript/get offers file_format=srt with need_speaker, and shows no sample
    name: '飞书妙记 .srt', from: 'docs',
    text: '1\n00:00:00,120 --> 00:00:03,400\n说话人 1: 人差不多齐了。\n\n2\n00:00:03,500 --> 00:00:06,000\n说话人 2：春游我先说？\n',
    speakers: ['说话人 1', '说话人 2'], lines: [['说话人 1', '人差不多齐了。'], ['说话人 2', '春游我先说？']],
  },
  { // https://help.dingtalk.io/ai-minutes/use-ai-minutes: export with speakers and times. The header line is the one the 听记 page shows and that readers of it expect (https://github.com/CityC196/ai-second-brain, 转写.py)
    name: '钉钉闪记 / AI 听记 .docx', from: 'docs',
    docx: ['周会 原文', '何静怡 00:03', '预算批了吗？', '周建国 00:09', '批了，三千。', '何静怡 00:15', '好。'],
    speakers: ['何静怡', '周建国'], lines: [['何静怡', '预算批了吗？'], ['周建国', '批了，三千。'], ['何静怡', '好。']], skipped: ['周会 原文'],
  },
  { // https://github.com/cat-xierluo/legal-skills (skills/dingtalk-minutes/scripts/sync.py) writes what the official CLI returns this way
    name: '钉钉 AI 听记, through its CLI', from: 'parser',
    text: '【何静怡】预算批了吗？\n【周建国】批了，三千。\n【何静怡】好。', speakers: ['何静怡', '周建国'], lines: [['何静怡', '预算批了吗？'], ['周建国', '批了，三千。'], ['何静怡', '好。']],
  },
  { // https://tingwu.aliyun.com/helpcenter/3117b0 (speakers and times can be ticked); header line per https://github.com/cat-xierluo/legal-skills (skills/local-asr: 「发言人1 00:00」)
    name: '通义听悟 .txt / .docx', from: 'parser',
    docx: ['周会', '发言人1 00:00', '预算批了吗？', '发言人2 00:08', '批了。', '发言人1 01:00:12', '好。'],
    speakers: ['发言人1', '发言人2'], times: [0, 8, 3612], lines: [['发言人1', '预算批了吗？'], ['发言人2', '批了。'], ['发言人1', '好。']],
  },
  { // https://github.com/CharlesWolff6/test/blob/main/0209, https://github.com/calendar0917/research (docs/luyin/*.txt), https://github.com/asnbby/InterviewSystem (input/Musk.txt): the tools are not named
    name: '「说话人1 00:00:12」 with an AI summary above', from: 'real',
    text: '20260909_115520-录制-1-1-语音转文字\n\nAI总结\n大家讨论了预算：总额三千。\n以上由AI大模型生成，可能包含不准确的信息。\n原文：\n说话人0 00:00:00\n预算批了吗？\n说话人1 00:03:01\n批了。\n然后是场地。\n说话人0 00:03:20\n好。',
    speakers: ['说话人0', '说话人1'], lines: [['说话人0', '预算批了吗？'], ['说话人1', '批了。'], ['说话人1', '然后是场地。'], ['说话人0', '好。']], skipped: ['AI总结', '原文：'],
  },
  { // https://github.com/YiniRuohong/sonicrhino-client (sonicrhino/parser.py): text export of a service that runs on 讯飞听见
    name: '讯飞听见 .txt', from: 'parser', tool: 'iflytek',
    text: '说话人1   00:00:01 --> 00:00:04\n今天先看预算。\n说话人2   00:00:05 --> 00:00:09\n一共三千。\n\n说话人1   00:00:10 --> 00:00:12\n可以。\n',
    speakers: ['说话人1', '说话人2'], times: [1, 5, 10], lines: [['说话人1', '今天先看预算。'], ['说话人2', '一共三千。'], ['说话人1', '可以。']],
  },
  { // https://zskzs.iflytek.com (会记如何下载导出: doc, docx, txt, srt, with speakers and time codes; no sample)
    name: '讯飞听见 .srt, the speaker above the words', from: 'docs',
    text: '1\n00:00:01,000 --> 00:00:04,000\n说话人1\n今天先看预算。\n\n2\n00:00:05,000 --> 00:00:09,000\n说话人2\n一共三千。\n', speakers: ['说话人1', '说话人2'], lines: [['说话人1', '今天先看预算。'], ['说话人2', '一共三千。']],
  },
  { // https://github.com/secwest/unprompted-vtt, https://github.com/revgizmo/engager (GMT…_Recording.transcript.vtt)
    name: 'Zoom cloud recording .vtt', from: 'real', tool: 'zoom',
    text: 'WEBVTT\n\n1\n00:00:02.150 --> 00:00:05.420\nTammy Coxen: Should we have a lobby?\n\n2\n00:00:05.500 --> 00:00:07.000\nYes.\n\n3\n00:00:43.500 --> 00:00:51.110\nDr. Melissa Ko: Can you zoom in, just so the text shows up?\n',
    speakers: ['Tammy Coxen', 'Dr. Melissa Ko'], lines: [['Tammy Coxen', 'Should we have a lobby? Yes.'], ['Dr. Melissa Ko', 'Can you zoom in, just so the text shows up?']],
  },
  { // https://github.com/c049/trapped-ion-rl-control-3 and others (meeting_saved_closed_caption.txt)
    name: 'Zoom saved captions .txt', from: 'real', tool: 'zoom',
    text: '[Vera Matsos] 13:53:41\nUm, you have to\n\n[Vera Matsos] 13:53:46\nbook the room first.\n\n[BRAM LIU] 13:53:50\nI can do that.\n', speakers: ['Vera Matsos', 'BRAM LIU'], times: [0, 9],
    lines: [['Vera Matsos', 'Um, you have to book the room first.'], ['BRAM LIU', 'I can do that.']],
  },
  { // https://github.com/PowerShell/PowerShell-RFC (CommunityCall/notes), and the paragraph structure in https://github.com/cassiocassio/bristlenose (tests/fixtures/platform-transcripts/teams-meeting-recording-2026-08-15.json): one paragraph per turn, broken by <w:br/>
    name: 'Microsoft Teams .docx', from: 'real', tool: 'teams',
    docx: ['Weekly call-20261015_093034-Meeting Recording', 'October 15, 2026, 4:30PM', '44m 3s', 'Jana Helm started transcription', "Jana Helm   0:35\nOkay everyone, let's start.\nTwo things today: the budget and the room.", 'Okafor, Tom   2:21\nI am here.', 'Mike Greene (GUEST)   1:02:05\nMeet at 10:30?', 'Jana Helm stopped transcription'],
    speakers: ['Jana Helm', 'Okafor, Tom', 'Mike Greene (GUEST)'], times: [35, 35, 141, 3725],
    lines: [['Jana Helm', "Okay everyone, let's start."], ['Jana Helm', 'Two things today: the budget and the room.'], ['Okafor, Tom', 'I am here.'], ['Mike Greene (GUEST)', 'Meet at 10:30?']], skipped: ['44m 3s', 'Jana Helm started transcription', 'Jana Helm stopped transcription'],
  },
  { // sample responses in https://learn.microsoft.com/graph/api/calltranscript-get, with both ways of writing a time
    name: 'Microsoft Teams .vtt', from: 'docs', tool: 'teams',
    text: "WEBVTT\n\n3f1a-0\n00:00:01.200 --> 00:00:04.000\n<v Jana Helm>Let's start with\nthe budget.</v>\n\n3f1a-1\n0:0:4.500 --> 0:0:7.0\n<v Okafor, Tom>We have &gt; 3,000 left.</v>\n",
    speakers: ['Jana Helm', 'Okafor, Tom'], lines: [['Jana Helm', "Let's start with the budget."], ['Okafor, Tom', 'We have > 3,000 left.']],
  },
  { // https://github.com/cassiocassio/bristlenose (gmeet-notes-by-gemini-2026-08-15.json, observed): the notes and the transcript arrive as one stream of paragraphs
    name: 'Google Meet .docx with Gemini notes', from: 'real', tool: 'meet',
    docx: ['📝 Notes', 'Aug 15, 2026', 'Invited a@example.org Hana Sato', 'Summary', 'Next steps: Hana Sato: will book the room.', '📖 Transcript', 'Room plan - Transcript', '00:00:11', 'Hana Sato: Can everyone hear me?', 'Tom Okafor: Yes.', '00:05:00', 'Hana Sato: Then the room.', 'Transcription ended after 00:06:39', 'This editable transcript was computer generated and might contain errors. People can also change the text after it was created.'],
    speakers: ['Hana Sato', 'Tom Okafor'], times: [11, undefined, 300], lines: [['Hana Sato', 'Can everyone hear me?'], ['Tom Okafor', 'Yes.'], ['Hana Sato', 'Then the room.']], skipped: ['📝 Notes', 'Next steps: Hana Sato: will book the room.', 'Transcription ended after 00:06:39'],
  },
  { // https://github.com/akash-network/community (sig-chain/meetings/*.md), https://github.com/Sandbox-lbenson/attendance-converter (transcripts/*.txt)
    name: 'Google Meet as text', from: 'real', tool: 'meet',
    text: "Room plan (2026-11-05 10:00 GMT+2) - Transcript\nAttendees\nHana Sato, Hana Sato's Presentation, Tom Okafor\nTranscript\n00:00:00\n\nHana Sato: Morning, everyone.\n\nTom Okafor: Morning.\n\nMeeting ended after 00:11:56 👋\n\nThis editable transcript was computer generated and might contain errors. People can also change the text after it was created.\n",
    speakers: ['Hana Sato', 'Tom Okafor'], lines: [['Hana Sato', 'Morning, everyone.'], ['Tom Okafor', 'Morning.']], skipped: ['Attendees'],
  },
  { // https://github.com/ila/TUM (Autonomous Driving/Transcripts/fusion_otter.ai.txt)
    name: 'Otter .txt', from: 'real', tool: 'otter',
    text: 'Hana Sato  0:05  \nThe room is too small.\n\nUnknown Speaker  4:49  \nWhich one do you mean?\n\nHana Sato  4:55  \nThe one on Tuesdays.\n\nTranscribed by https://otter.ai',
    speakers: ['Hana Sato', 'Unknown Speaker'], times: [5, 289, 295], lines: [['Hana Sato', 'The room is too small.'], ['Unknown Speaker', 'Which one do you mean?'], ['Hana Sato', 'The one on Tuesdays.']], skipped: ['Transcribed by https://otter.ai'],
  },
  { // https://github.com/xiangri678/meeting-transcription-minutes-skill (examples/transcript.example.txt)
    name: 'time first, full-width colons', from: 'parser',
    text: '[00:00:03] 发言人 1：项目评审过了。\n[00:00:11] 发言人 2：我来改，周三发。\n[00：00：18] 发言人 1：好：就这样。', speakers: ['发言人 1', '发言人 2'], times: [3, 11, 18], lines: [['发言人 1', '项目评审过了。'], ['发言人 2', '我来改，周三发。'], ['发言人 1', '好：就这样。']],
  },
  { name: 'copied from a web page: name, time and words on separate lines', from: 'docs',
    text: '何静怡\n00:03\n预算批了吗？\n周建国\n00:09\n批了，三千。\n何静怡\n00:15\n好。\n周建国\n00:20\n下一项。', speakers: ['何静怡', '周建国'], times: [3, 9, 15, 20], lines: [['何静怡', '预算批了吗？'], ['周建国', '批了，三千。'], ['何静怡', '好。'], ['周建国', '下一项。']] },
  { name: 'Markdown with bold names', from: 'parser', // https://github.com/modbender/skill-library-mcp (tencent-meeting-export)
    text: '**何静怡** [00:03]\n预算批了吗？\n\n**周建国** [00:09]\n批了。\n', speakers: ['何静怡', '周建国'], lines: [['何静怡', '预算批了吗？'], ['周建国', '批了。']] },
  { name: 'SRT without blank lines between cues', from: 'docs',
    text: '1\n00:00:01,000 --> 00:00:02,000\nAna: Hello.\n2\n00:00:03,000 --> 00:00:04,000\nBen: Hi.\n', speakers: ['Ana', 'Ben'], lines: [['Ana', 'Hello.'], ['Ben', 'Hi.']] },
  { name: 'a table: time, speaker, words', from: 'docs',
    text: '00:01\t何静怡\t预算批了吗？\n00:09\t周建国\t批了。\n00:12\t何静怡\t好。', speakers: ['何静怡', '周建国'], lines: [['何静怡', '预算批了吗？'], ['周建国', '批了。'], ['何静怡', '好。']] },
];

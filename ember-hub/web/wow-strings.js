// Ember Hub · words of the pages that the exported landing page does without: starting, writing, the first screen of a copy,
// reading as somebody else, the slip with what is still open, Ask, the key page. Each language is written on its own.
import { addStrings } from './i18n.js';

addStrings({
  zh: {
    // 开始
    'st.h': '新会议', 'st.lead': '草稿写好后先由你检查，发布以后才会发给别人。',
    'st.record': '录制会议', 'st.recordNote': '开会时打开这个页面录音，会后自动写纪要。录音只保存在这台电脑上。',
    'st.bring': '导入文字记录', 'st.bringNote': '腾讯会议、飞书妙记、Zoom、Teams 等导出的文件，或者复制的文字。', 'st.drop': '或把文件拖到页面上', 'st.letGo': '松开鼠标，导入这个文件', 'st.other': '换一份记录', 'st.got': '文字记录',
    'st.guessed': '根据记录自动拟的标题，可以修改。收到链接的人和外人都能看到标题。', 'st.back': '返回',
    'st.shareH': '共享电脑的声音', 'st.placeH': '把电脑放在桌子中间', 'st.place': '离每个人都近一些，远离风扇和键盘。',
    // 写纪要的过程
    'wr.h': '正在写纪要', 'wr.leave': '可以先关掉这个页面，写好后在书架里打开。', 'wr.steps': '处理步骤', 'wr.done': '，已完成',
    'wr.reading0': '正在读取文字记录', 'wr.reading': '正在读取文字记录，共 {n} 句', 'wr.names': '识别出 {n} 个名字，已换成代号', 'wr.write': '正在写初稿', 'wr.wrote': '已写 {n} 条',
    'wr.check': '正在逐条核对原话，不符的会改正', 'wr.checked': '正在逐条核对原话，已核对 {k} / {n} 条', 'wr.privacy': '正在查找不应公开的内容', 'wr.recheck': '正在复核', 'wr.seal': '正在封存不公开的内容', 'wr.stopped': '处理中断', 'wr.ready': '纪要草稿写好了，请检查。',
    'wr.s.names': '换名字', 'wr.s.write': '初稿', 'wr.s.check': '核对', 'wr.s.privacy': '查敏感内容', 'wr.s.recheck': '复核', 'wr.s.seal': '封存',
    'wr.lines': '会议原话', 'wr.more': '还有 {n} 句', 'wr.ok': '已核对原话', 'wr.clock': '{s} 秒', 'wr.clockM': '{m} 分 {s} 秒',
    // 打开自己的那一份
    'fr.label': '要点和待办', 'fr.decided': '会议决定', 'fr.main': '要点', 'fr.mine': '由你负责（{n} 件）', 'fr.mine1': '由你负责（1 件）', 'fr.more': '另外由你负责的 {n} 件', 'fr.more1': '另外由你负责的 1 件', 'fr.none': '没有由你负责的事。', 'fr.cover': '你的会议纪要', 'fr.rest': '议题', 'fr.tick': '完成后勾选。只在这个浏览器里记录',
    // 换个人来读
    'rv.tab.read': '按人预览', 'ra.as': '预览身份', 'ra.outsider': '外人', 'ra.you': '你', 'ra.isMe': '你自己看到的内容。', 'ra.sealing': '正在加密并打开预览…',
    'ra.isOut': '没有参加会议的人看到的内容。封存的部分打不开。', 'ra.isMine': '{x}会看到的内容。由{x}负责的事排在前面，「你说的」只在这一份里有。', 'ra.isSpoke': '{x}会看到的内容。「你说的」只在这一份里有。', 'ra.isThere': '{x}会看到的内容，封存的部分已经打开。',
    'ra.count': '预览在你的浏览器里加密，共 {n} 处封存；用这个人的钥匙打开了 {o} 处，用时 {ms} 毫秒。', 'ra.count0': '预览在你的浏览器里加密，共 {n} 处封存；没有钥匙，都打不开。', 'ra.unsent': '还没有发出去。', 'ra.changed': '改过的这一版还没有发布。', 'ra.read': '预览', 'ra.readSr': '预览{x}会看到的内容',
    // 归谁
    'ow.h': '负责人', 'ow.add': '指定负责人', 'ow.is': '负责人：{x}', 'ow.other': '其他人的名字', 'ow.who': '参加会议的人能看到负责人的名字，外人看不到。', 'ow.nobody': '记录里没有明确由谁负责。可以在这里指定，也可以空着。', 'ow.show': '在纪要里显示负责人',
    'rv.done.owners': '负责人已修改', 'rv.did.owners': '改负责人', 'rv.done.showOwners': '改好了', 'rv.did.showOwners': '显示或隐藏负责人', 'rv.err.bad_owner': '这个名字用不了。最多写 8 个人，名字短一点。',
    // 开头几条
    'rv.look1': '先检查这 1 处', 'tp.h': '开头显示的要点（最多三条）', 'tp.on': '放到开头', 'tp.off': '从开头拿掉', 'tp.offShort': '拿掉', 'tp.up': '往上', 'tp.upSr': '把第 {n} 条往上移', 'tp.offSr': '从开头拿掉第 {n} 条', 'tp.none': '还没有选。打开一条，点「放到开头」。', 'tp.full': '开头最多三条。先拿掉一条。', 'tp.moved': '换好了顺序',
    'rv.done.top': '已放到开头', 'rv.did.top': '放到开头', 'rv.done.untop': '开头的要点已修改', 'rv.did.untop': '改开头的要点', 'rv.err.bad_highlight': '这条大部分已封存，外人看不到，不能放到开头。',
    // 录音页
    'rec.youShort': '你', 'rec.othersShort': '别人', 'mini.open': '开小窗', 'mini.close': '收起小窗', 'mini.what': '显示在其他窗口上面的小窗，有时间、音量、暂停和结束', 'mini.finish': '结束',
    // 书架
    'lib.dec': '{n} 个决定', 'lib.dec1': '1 个决定', 'lib.todo': '{n} 件待办', 'lib.todo1': '1 件待办',
    'pl.h': '未完成的事', 'pl.looking': '正在读取你的会议…', 'pl.none': '会议里由你负责的事会列在这里。', 'pl.clear': '没有未完成的事。', 'pl.see': '在纪要里查看', 'pl.where': '完成状态只记录在这个浏览器里。',
    // 问答
    'ask.nothing': '还没有可以打开的纪要。', 'ask.q.mine': '「{m}」里由我负责的事有哪些？截止时间是什么？', 'ask.q.decided': '关于「{x}」，会议决定了什么？', 'ask.q.open': '关于「{x}」，还有哪些没有决定？', 'ask.q.said': '我在「{m}」上说过什么？', 'ask.q.todo': '「{m}」有哪些待办？', 'ask.q.sum': '「{m}」的主要结论是什么？',
    // 密钥
    'key.h': '需要 DeepSeek 密钥', 'key.has': '已经设置了 DeepSeek 密钥', 'key.hasNote': '需要更换时，删除这台电脑上的 .data/ember-hub/deepseek.env，再重新打开 Ember Hub。', 'key.lead': '纪要由 DeepSeek 生成，使用你自己的账号。一小时的会议一般不到五毛钱。', 'key.s1': '登录 DeepSeek 开放平台：', 'key.s2': '新建一个 API key 并复制。新账号需要先充值。', 'key.s3': '粘贴到下面。',
    'key.label': 'API key', 'key.go': '保存', 'key.going': '正在验证…', 'key.later': '稍后再说', 'key.ok': '密钥可用，已保存', 'key.where': '密钥保存在这台电脑的一个文件里，只会发送给 DeepSeek。保存后页面不再显示。',
    'key.e.key_present': '已经设置过密钥。', 'key.e.bad_key': '格式不对。DeepSeek 密钥以 sk- 开头，请完整复制。', 'key.e.key_refused': 'DeepSeek 不接受这个密钥。请检查是否复制完整，或者密钥是否已删除。', 'key.e.key_unreachable': '连不上 DeepSeek，无法验证。请检查网络后重试。',
    'e.key_missing': '还没有 DeepSeek 密钥。',
  },
  en: {
    'st.h': 'New meeting', 'st.lead': 'You check the draft first. Nothing is sent to others until you publish.',
    'st.record': 'Record a meeting', 'st.recordNote': 'Record on this page during the meeting; the minutes are written afterwards. The audio stays on this computer.',
    'st.bring': 'Import a transcript', 'st.bringNote': 'A file exported from Zoom, Teams, Google Meet or Otter, or copied text.', 'st.drop': 'or drop a file on this page', 'st.letGo': 'Release to import this file', 'st.other': 'Use another transcript', 'st.got': 'Transcript',
    'st.guessed': 'Suggested from the transcript; you can change it. Everyone with a link and all outsiders can see the title.', 'st.back': 'Back',
    'st.shareH': 'Share the computer’s sound', 'st.placeH': 'Put the computer in the middle of the table', 'st.place': 'Close to everyone, and away from fans and keyboards.',
    'wr.h': 'Writing the minutes', 'wr.leave': 'You can close this page. The finished draft will be in your library.', 'wr.steps': 'Processing steps', 'wr.done': ', done',
    'wr.reading0': 'Reading the transcript', 'wr.reading': 'Reading the transcript, {n} turns', 'wr.names': 'Found {n} names and replaced them with labels', 'wr.write': 'Writing the draft', 'wr.wrote': '{n} points written',
    'wr.check': 'Checking each point against the transcript and correcting what does not match', 'wr.checked': 'Checking each point against the transcript, {k} of {n} done', 'wr.privacy': 'Looking for content that should not be public', 'wr.recheck': 'Checking once more', 'wr.seal': 'Sealing content that is not public', 'wr.stopped': 'Processing stopped', 'wr.ready': 'The draft is ready to check.',
    'wr.s.names': 'Names', 'wr.s.write': 'Draft', 'wr.s.check': 'Check', 'wr.s.privacy': 'Privacy', 'wr.s.recheck': 'Recheck', 'wr.s.seal': 'Seal',
    'wr.lines': 'Transcript', 'wr.more': 'and {n} more', 'wr.ok': 'checked against the transcript', 'wr.clock': '{s} s', 'wr.clockM': '{m} min {s} s',
    'fr.label': 'Key points and tasks', 'fr.decided': 'Decisions', 'fr.main': 'Key points', 'fr.mine': 'Your tasks ({n})', 'fr.mine1': 'Your tasks (1)', 'fr.more': 'Your other tasks ({n})', 'fr.more1': 'Your other task', 'fr.none': 'You have no tasks from this meeting.', 'fr.cover': 'Your copy of the minutes', 'fr.rest': 'Topics', 'fr.tick': 'Tick when done. This is recorded only in this browser',
    'rv.tab.read': 'Preview by person', 'ra.as': 'Preview as', 'ra.outsider': 'An outsider', 'ra.you': 'you', 'ra.isMe': 'Your own copy.', 'ra.sealing': 'Encrypting and opening the preview…',
    'ra.isOut': 'What people who were not in the meeting see. They cannot open the sealed parts.', 'ra.isMine': 'What {x} will see. Their own tasks come first, and “You said this” is only in this copy.', 'ra.isSpoke': 'What {x} will see. “You said this” is only in this copy.', 'ra.isThere': 'What {x} will see. The sealed parts are open.',
    'ra.count': 'Your browser encrypted this preview: {n} seals, {o} opened with this person’s key in {ms} ms.', 'ra.count0': 'Your browser encrypted this preview: {n} seals. Without a key, none of them opens.', 'ra.unsent': 'Nothing has been sent.', 'ra.changed': 'This changed version is not published yet.', 'ra.read': 'Preview', 'ra.readSr': 'Preview what {x} will see',
    'ow.h': 'Owner', 'ow.add': 'Assign an owner', 'ow.is': 'Owner: {x}', 'ow.other': 'Another name', 'ow.who': 'People who were in the meeting see the owner’s name. Outsiders do not.', 'ow.nobody': 'The transcript does not clearly say who is responsible. You can assign someone here or leave it empty.', 'ow.show': 'Show owners in the minutes',
    'rv.done.owners': 'Owner changed', 'rv.did.owners': 'change the owner', 'rv.done.showOwners': 'Changed', 'rv.did.showOwners': 'show or hide owners', 'rv.err.bad_owner': 'That name cannot be used. At most 8 people, and short names.',
    'rv.look1': 'Check this one first', 'tp.h': 'Shown first (up to three points)', 'tp.on': 'Show first', 'tp.off': 'Remove from top', 'tp.offShort': 'Remove', 'tp.up': 'Up', 'tp.upSr': 'Move number {n} up', 'tp.offSr': 'Remove number {n} from the top', 'tp.none': 'None selected. Open a point and choose “Show first”.', 'tp.full': 'You can show up to three points first. Remove one before adding another.', 'tp.moved': 'Order changed',
    'rv.done.top': 'Shown first', 'rv.did.top': 'show first', 'rv.done.untop': 'First points changed', 'rv.did.untop': 'change the first points', 'rv.err.bad_highlight': 'Most of this point is sealed and outsiders cannot read it, so it cannot be shown first.',
    'rec.youShort': 'You', 'rec.othersShort': 'Others', 'mini.open': 'Small window', 'mini.close': 'Close small window', 'mini.what': 'A small window on top of other windows, with time, sound levels, pause and finish', 'mini.finish': 'Finish',
    'lib.dec': '{n} decisions', 'lib.dec1': '1 decision', 'lib.todo': '{n} to-dos', 'lib.todo1': '1 to-do',
    'pl.h': 'Open tasks', 'pl.looking': 'Reading your meetings…', 'pl.none': 'Tasks assigned to you in meetings are listed here.', 'pl.clear': 'No open tasks.', 'pl.see': 'Open in the minutes', 'pl.where': 'Completed tasks are recorded only in this browser.',
    'ask.nothing': 'There are no minutes you can open yet.', 'ask.q.mine': 'What are my tasks from “{m}”, and when are they due?', 'ask.q.decided': 'What was decided about “{x}”?', 'ask.q.open': 'What is still undecided about “{x}”?', 'ask.q.said': 'What did I say in “{m}”?', 'ask.q.todo': 'What are the to-dos from “{m}”?', 'ask.q.sum': 'What were the main conclusions of “{m}”?',
    'key.h': 'A DeepSeek key is needed', 'key.has': 'A DeepSeek key is already set', 'key.hasNote': 'To change it, delete .data/ember-hub/deepseek.env on this computer and open Ember Hub again.', 'key.lead': 'The minutes are generated by DeepSeek with your own account. A one-hour meeting usually costs less than ten US cents.', 'key.s1': 'Sign in to the DeepSeek platform:', 'key.s2': 'Create an API key and copy it. A new account needs to be topped up first.', 'key.s3': 'Paste it below.',
    'key.label': 'API key', 'key.go': 'Save', 'key.going': 'Checking the key…', 'key.later': 'Not now', 'key.ok': 'The key works and has been saved', 'key.where': 'The key is stored in a file on this computer and is sent only to DeepSeek. It is not shown again after saving.',
    'key.e.key_present': 'A key is already set.', 'key.e.bad_key': 'This does not look like a DeepSeek key. It starts with sk- and has to be copied in full.', 'key.e.key_refused': 'DeepSeek does not accept this key. Perhaps a few characters are missing, or it has been deleted.', 'key.e.key_unreachable': 'DeepSeek could not be reached to try the key. Check your connection and press again.',
    'e.key_missing': 'There is no DeepSeek key yet.',
  },
});

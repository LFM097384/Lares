// Ember Hub · words of the pages that the exported landing page does without: starting, writing, the first screen of a copy,
// reading as somebody else, the slip with what is still open, Ask, the key page. Each language is written on its own.
import { addStrings } from './i18n.js';

addStrings({
  zh: {
    // 开始
    'st.h': '新会议', 'st.lead': '写好的纪要先给你看。你点发布之前，不会发给任何人。',
    'st.record': '录下来', 'st.recordNote': '开会的时候开着这一页，会开完，纪要就开始写。声音只留在这台电脑上。',
    'st.bring': '带一份记录来', 'st.bringNote': '腾讯会议、飞书妙记、Zoom、Teams 导出的文件，或者复制来的文字。', 'st.drop': '拖到页面哪里都行', 'st.letGo': '松手就行', 'st.other': '换一份', 'st.got': '你带来的记录',
    'st.guessed': '这是从记录里猜的，不合适就改。收到链接的人都会看到，外人也会。', 'st.back': '换一种方式',
    'st.shareH': '再把电脑里的声音打开', 'st.placeH': '把电脑放在桌子中间', 'st.place': '离大家都近一点。风扇和敲键盘的声音会盖住远处的人。',
    // 炉灵在写
    'wr.h': '正在写', 'wr.leave': '可以先去忙别的，写好了它在书架里等你。', 'wr.steps': '进行到哪一步', 'wr.done': '，已完成',
    'wr.reading0': '在读你带来的记录', 'wr.reading': '在读你带来的 {n} 句话', 'wr.names': '认出 {n} 个名字，都换成了代号', 'wr.write': '在写第一稿', 'wr.wrote': '写下了 {n} 条',
    'wr.check': '逐条对照原话，对不上的就改', 'wr.checked': '逐条对照原话：{n} 条里对过了 {k} 条', 'wr.privacy': '在找只该留在会内的话', 'wr.recheck': '从头再核一遍', 'wr.seal': '在封', 'wr.stopped': '停在了半路', 'wr.ready': '写好了，请你过目。',
    'wr.s.names': '换掉名字', 'wr.s.write': '初稿', 'wr.s.check': '对照原话', 'wr.s.privacy': '会内的话', 'wr.s.recheck': '复核', 'wr.s.seal': '封好',
    'wr.lines': '你带来的原话', 'wr.more': '后面还有 {n} 句', 'wr.ok': '对照过原话', 'wr.clock': '{s} 秒', 'wr.clockM': '{m} 分 {s} 秒',
    // 打开自己的那一份
    'fr.label': '先看这些', 'fr.decided': '会上定了', 'fr.main': '最要紧的', 'fr.mine': '你有 {n} 件事要做', 'fr.mine1': '你有一件事要做', 'fr.more': '另外还有 {n} 件事归你', 'fr.more1': '另外还有一件事归你', 'fr.none': '没有哪件事写着归你。', 'fr.cover': '给你一个人的那一份', 'fr.rest': '还谈到', 'fr.tick': '做完了就勾掉，只记在这个浏览器里',
    // 换个人来读
    'rv.tab.read': '换个人来读', 'ra.as': '这会儿读的人是', 'ra.outsider': '外人', 'ra.you': '你', 'ra.youAre': '你', 'ra.sealing': '正在封一遍，再换一把钥匙打开…',
    'ra.isOut': '没到场的人读到的就是这样。火漆底下的，他们打不开。', 'ra.isMine': '{x}会读到的，一字不差。归自己做的事排在最前面，「你说的」也只有这一份里有。', 'ra.isSpoke': '{x}会读到的，一字不差。「你说的」只有这一份里有。', 'ra.isThere': '{x}会读到的，一字不差。会内的事在这一份里是打开的。',
    'ra.count': '刚在你的浏览器里封了 {n} 枚封条，再用这个人的钥匙打开了 {o} 枚，用时 {ms} 毫秒。', 'ra.count0': '刚在你的浏览器里封了 {n} 枚封条，没有钥匙，一枚也打不开。', 'ra.unsent': '还没有发出去。', 'ra.changed': '改过的这一版还没有发布。', 'ra.read': '先看看这一份', 'ra.readSr': '看看{x}会读到的那一份',
    // 归谁
    'ow.h': '归谁做', 'ow.add': '写上归谁', 'ow.is': '归 {x}', 'ow.other': '不在名单上的人', 'ow.who': '在场的人会看到名字，本人那份里标着「归你」，外人只看到火漆。', 'ow.nobody': '记录里没有听出归谁。知道的话，点一下名字。', 'ow.show': '在大家的纪要里写明归谁',
    'rv.done.owners': '改好了归谁', 'rv.did.owners': '改归谁', 'rv.done.showOwners': '改好了', 'rv.did.showOwners': '写不写明归谁', 'rv.err.bad_owner': '这个名字用不了。最多写 8 个人，名字短一点。',
    // 开头几条
    'rv.look1': '先看这一处', 'tp.h': '大家打开以后，最先看到', 'tp.on': '放到开头', 'tp.off': '从开头拿掉', 'tp.offShort': '拿掉', 'tp.up': '往上', 'tp.upSr': '把第 {n} 条往上移', 'tp.offSr': '从开头拿掉第 {n} 条', 'tp.none': '还没有选。点开一条，可以把它放到开头，最多三条。', 'tp.full': '开头最多三条。先拿掉一条。', 'tp.moved': '换好了顺序',
    'rv.done.top': '放到开头了', 'rv.did.top': '放到开头', 'rv.done.untop': '开头改好了', 'rv.did.untop': '改开头几条', 'rv.err.bad_highlight': '这条大半封着，外人读不到，放不到开头。',
    // 录音页
    'rec.youShort': '你', 'rec.othersShort': '别人', 'mini.open': '开小窗', 'mini.close': '收起小窗', 'mini.what': '一个浮在会议上面的小窗：时间、音量、暂停、结束', 'mini.finish': '开完了',
    // 书架
    'lib.dec': '{n} 个决定', 'lib.dec1': '1 个决定', 'lib.todo': '{n} 件待办', 'lib.todo1': '1 件待办',
    'pl.h': '还在你手上', 'pl.looking': '正在翻你的会议…', 'pl.none': '会上说好归你做的事，会列在这里。', 'pl.clear': '都做完了。', 'pl.see': '看原处', 'pl.where': '勾掉的只记在这个浏览器里。',
    // 问答
    'ask.nothing': '你还没有能打开的纪要。先开一场会，再来问。', 'ask.q.mine': '「{m}」里，归我的事有哪些？各要什么时候做完？', 'ask.q.decided': '「{x}」最后是怎么定的？', 'ask.q.open': '「{x}」还有什么没定下来？', 'ask.q.said': '「{m}」上，我说过什么？', 'ask.q.todo': '「{m}」之后，还有哪些事要做？', 'ask.q.sum': '「{m}」最要紧的三件事是什么？',
    // 密钥
    'key.h': '还差一把 DeepSeek 密钥', 'key.has': 'DeepSeek 密钥已经有了', 'key.hasNote': '要换一把的话，先在这台电脑上删掉 .data/ember-hub/deepseek.env 这个文件，重新打开 Ember Hub，这里就会再问一次。', 'key.lead': '写纪要的是 DeepSeek，用的是你自己的账号。一场一小时的会，一般花不到五毛钱。', 'key.s1': '登录 DeepSeek 开放平台：', 'key.s2': '新建一个 API key，复制下来。第一次用的话，先充一点钱。', 'key.s3': '粘贴到下面。',
    'key.label': 'API key', 'key.go': '存下来', 'key.going': '正在试这把密钥…', 'key.later': '以后再说', 'key.ok': '可以用了', 'key.where': '密钥只存在这台电脑上的一个文件里，除了 DeepSeek，不会发给任何人。存好以后，这里也不会再显示它。',
    'key.e.key_present': '已经有一把密钥了。', 'key.e.bad_key': '这不像一把 DeepSeek 密钥。它以 sk- 开头，要整段复制。', 'key.e.key_refused': 'DeepSeek 不认这把密钥。看看有没有少复制几个字，或者它已经被删掉了。', 'key.e.key_unreachable': '连不上 DeepSeek，没法试。请检查网络，再点一次。',
    'e.key_missing': '还没有 DeepSeek 密钥。',
  },
  en: {
    'st.h': 'New meeting', 'st.lead': 'You read the minutes first. Nothing goes to anyone until you publish.',
    'st.record': 'Record it', 'st.recordNote': 'Leave this page open during the meeting. When it ends, the minutes get written. The audio stays on this computer.',
    'st.bring': 'Bring a transcript', 'st.bringNote': 'A file from Zoom, Teams, Google Meet or Otter, or text you copied.', 'st.drop': 'or drop it anywhere on this page', 'st.letGo': 'Let go', 'st.other': 'Use another one', 'st.got': 'Your transcript',
    'st.guessed': 'A guess from the transcript; change it if it is wrong. Everyone who gets a link will see it, outsiders too.', 'st.back': 'Another way',
    'st.shareH': 'Then let in the sound of the call', 'st.placeH': 'Put the computer in the middle of the table', 'st.place': 'Close to everyone. Fans and typing drown out people at the far end.',
    'wr.h': 'Writing', 'wr.leave': 'You can go and do something else. It will be waiting in your library.', 'wr.steps': 'Where it has got to', 'wr.done': ', done',
    'wr.reading0': 'Reading your transcript', 'wr.reading': 'Reading the {n} things that were said', 'wr.names': 'Found {n} names and put them under wax', 'wr.write': 'Writing the first draft', 'wr.wrote': '{n} points written down',
    'wr.check': 'Holding every point against what was said', 'wr.checked': 'Holding every point against what was said: {k} of {n} done', 'wr.privacy': 'Looking for what should stay in the room', 'wr.recheck': 'Reading it all once more', 'wr.seal': 'Sealing', 'wr.stopped': 'It stopped halfway', 'wr.ready': 'The minutes are ready for you to read.',
    'wr.s.names': 'Names', 'wr.s.write': 'Draft', 'wr.s.check': 'Against the words', 'wr.s.privacy': 'Room-only', 'wr.s.recheck': 'Once more', 'wr.s.seal': 'Sealed',
    'wr.lines': 'What was said', 'wr.more': 'and {n} more', 'wr.ok': 'checked against what was said', 'wr.clock': '{s} s', 'wr.clockM': '{m} min {s} s',
    'fr.label': 'First things first', 'fr.decided': 'What was decided', 'fr.main': 'What matters most', 'fr.mine': '{n} things for you to do', 'fr.mine1': 'One thing for you to do', 'fr.more': 'And {n} more for you to do', 'fr.more1': 'And one more for you to do', 'fr.none': 'Nothing here has your name on it.', 'fr.cover': 'Your copy, and only yours', 'fr.rest': 'Also discussed', 'fr.tick': 'Tick it when it is done. Only this browser remembers.',
    'rv.tab.read': 'Read it as someone else', 'ra.as': 'Now reading as', 'ra.outsider': 'An outsider', 'ra.you': 'you', 'ra.youAre': 'you', 'ra.sealing': 'Sealing it, then opening it with their key…',
    'ra.isOut': 'This is what people who were not there get. They cannot open what is under the wax.', 'ra.isMine': 'Word for word what {x} will get. Their own tasks come first, and only this copy says “You said this”.', 'ra.isSpoke': 'Word for word what {x} will get. Only this copy says “You said this”.', 'ra.isThere': 'Word for word what {x} will get. What stays in the room is open to them.',
    'ra.count': 'Just now your browser pressed {n} seals and opened {o} of them with this reader’s key, in {ms} ms.', 'ra.count0': 'Just now your browser pressed {n} seals. Without a key, none of them opens.', 'ra.unsent': 'Nothing has been sent.', 'ra.changed': 'This changed version is not published yet.', 'ra.read': 'Read their copy', 'ra.readSr': 'Read what {x} will get',
    'ow.h': 'Who does it', 'ow.add': 'Add who does it', 'ow.is': 'For {x}', 'ow.other': 'Someone not on the list', 'ow.who': 'People who were there see the name. For the person it says “Yours”. Outsiders see wax.', 'ow.nobody': 'The transcript does not say who. If you know, pick a name.', 'ow.show': 'Say who does what in everyone’s minutes',
    'rv.done.owners': 'Changed who does it', 'rv.did.owners': 'who does it', 'rv.done.showOwners': 'Changed', 'rv.did.showOwners': 'whether names are shown', 'rv.err.bad_owner': 'That name cannot be used. At most 8 people, and short names.',
    'rv.look1': 'Look at this one first', 'tp.h': 'What people see first', 'tp.on': 'Put it first', 'tp.off': 'Take it off the top', 'tp.offShort': 'Remove', 'tp.up': 'Up', 'tp.upSr': 'Move number {n} up', 'tp.offSr': 'Remove number {n} from the top', 'tp.none': 'Nothing chosen yet. Open a point to put it here, up to three.', 'tp.full': 'Only three fit at the top. Remove one first.', 'tp.moved': 'Order changed',
    'rv.done.top': 'Now at the top', 'rv.did.top': 'put it first', 'rv.done.untop': 'Changed what comes first', 'rv.did.untop': 'what comes first', 'rv.err.bad_highlight': 'Most of this point is sealed, so outsiders could not read it. It cannot go first.',
    'rec.youShort': 'You', 'rec.othersShort': 'Others', 'mini.open': 'Small window', 'mini.close': 'Close small window', 'mini.what': 'A small window on top of your call: time, sound levels, pause, finish', 'mini.finish': 'Finish',
    'lib.dec': '{n} decisions', 'lib.dec1': '1 decision', 'lib.todo': '{n} to-dos', 'lib.todo1': '1 to-do',
    'pl.h': 'Still on your plate', 'pl.looking': 'Looking through your meetings…', 'pl.none': 'Whatever a meeting leaves for you to do will be listed here.', 'pl.clear': 'All done.', 'pl.see': 'See it in place', 'pl.where': 'Only this browser remembers what you tick.',
    'ask.nothing': 'You have no minutes to ask about yet. Have a meeting first.', 'ask.q.mine': 'What do I have to do after “{m}”, and by when?', 'ask.q.decided': 'What was decided about “{x}”?', 'ask.q.open': 'What is still open on “{x}”?', 'ask.q.said': 'What did I say in “{m}”?', 'ask.q.todo': 'What is left to do after “{m}”?', 'ask.q.sum': 'What are the three main points of “{m}”?',
    'key.h': 'One thing is missing: a DeepSeek key', 'key.has': 'There is a DeepSeek key already', 'key.hasNote': 'To use another one, delete the file .data/ember-hub/deepseek.env on this computer and open Ember Hub again. This page will then ask for it.', 'key.lead': 'DeepSeek writes the minutes, on your own account. An hour-long meeting usually costs less than ten US cents.', 'key.s1': 'Sign in to the DeepSeek platform:', 'key.s2': 'Create an API key and copy it. A new account needs a small top-up first.', 'key.s3': 'Paste it below.',
    'key.label': 'API key', 'key.go': 'Save it', 'key.going': 'Trying the key…', 'key.later': 'Not now', 'key.ok': 'It works', 'key.where': 'The key is kept in one file on this computer and goes to nobody but DeepSeek. Once saved, it is not shown here again.',
    'key.e.key_present': 'There is a key already.', 'key.e.bad_key': 'This does not look like a DeepSeek key. It starts with sk- and has to be copied in full.', 'key.e.key_refused': 'DeepSeek does not accept this key. Perhaps a few characters are missing, or it has been deleted.', 'key.e.key_unreachable': 'DeepSeek could not be reached to try the key. Check your connection and press again.',
    'e.key_missing': 'There is no DeepSeek key yet.',
  },
});

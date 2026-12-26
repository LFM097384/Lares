// Invented meetings for the audience tests. expect.cuts: [first words of the last sentence BEFORE the change, first words of the
// next meeting, who]. private: words that must never reach the larger meeting (its files, or the model that writes it).
// keep: words the larger meeting must still have in the lines it is written from.
export const SPLITS = [
{ id: 'zh-layoffs', lang: 'zh', title: '华东区月会', expect: { cuts: [['周五下班前发我', '裁撤的方案我先说', 'leave']], private: ['裁', '补偿', 'N+1', '嘉兴', '股东'], keep: ['回款', '周五下班前发我', '展位'], small: ['顾振邦', '罗敏', '沈泽'] }, text: `顾振邦: 人齐了，咱们开始。先看十一月的回款。
罗敏: 十一月回款四百二十万，比计划少六十万，主要是宁波那家还没付。
田小雨: 宁波的客户说十二月十号之前付，我已经拿到他们的邮件。
顾振邦: 好，那就盯到十号。展会的事呢？
马俊: 上海的展位定了，二十四平米，搭建商下周三来量尺寸。
田小雨: 物料我来做，样册需要重印，大概要五百本。
顾振邦: 样册就印五百本。马俊把展会的时间表整理一下，周五下班前发我。
马俊: 没问题，周五下班前发。
顾振邦: 一会儿股东几个人留一下，还有点事。先说客服，田小雨，投诉多吗？
田小雨: 这个月投诉十一起，九起已经关掉了，剩两起是物流的问题。
马俊: 物流那边我去催，下周一给答复。
顾振邦: 行，物流的事马俊下周一给答复。今天就到这儿，其他人可以先下了，股东留一下。
田小雨: 好的，大家再见。
马俊: 再见顾总。
顾振邦: 都下了吧？
罗敏: 都下了，就剩我们三个。
顾振邦: 裁撤的方案我先说，嘉兴分公司明年一月底关掉，二十三个人。
沈泽: 补偿按N+1，总共大概两百一十万，这个数别往外说。
罗敏: 刚才会上说的那笔回款要是十号不到账，补偿的钱就得从备用金里出。
顾振邦: 先从备用金出。罗敏你一月五号之前把补偿名单做出来。
罗敏: 好，一月五号之前给你。
沈泽: 通知谁去谈？
顾振邦: 我自己去嘉兴谈，春节前不要让他们知道。`},
{ id: 'zh-indirect', lang: 'zh', title: '产品评审', expect: { cuts: [['周三出第一版', '是这样，韩冰', 'leave']], private: ['韩冰', '试用期', '转正', '绩效'], keep: ['搜索', '周三出第一版'], small: ['曹雪', '梁伟'] }, text: `曹雪: 今天过两个需求，先说搜索。
韩冰: 搜索结果现在要等三秒，我查了日志，慢在排序。
梁伟: 排序可以改成先出前二十条，后面的再慢慢加载。
曹雪: 同意，搜索先出前二十条。谁来改？
韩冰: 我来改，下周二能上测试环境。
彭佳: 那测试用例我周一写好。
曹雪: 第二个是导出，客户要Excel格式。
彭佳: 客户只要三列，名称、数量、日期。
梁伟: 三列的话两天就够。
曹雪: 那导出就做三列，界面彭佳出图。
彭佳: 好，周三出第一版。
曹雪: 辛苦大家，没别的事的话就先忙去吧。梁伟你等我一下。
韩冰: 好嘞。
彭佳: 拜拜。
曹雪: 是这样，韩冰的试用期下个月到，你觉得能转正吗？
梁伟: 技术可以，但是他三次没按时交，绩效我只能给到合格。
曹雪: 那就延长一个月再看，这个你先别跟他讲。
梁伟: 行，我一月十五号之前写个评语给你。
曹雪: 好，写完直接发我。`},
{ id: 'en-two-splits', lang: 'en', title: 'Harbour project weekly', expect: { cuts: [['Yes, by Thursday', 'Okay, the client', 'leave'], ['I will send the numbers', 'Now, about Dana', 'leave']], private: ['Whitcombe', 'penalty', 'Dana', 'warning'], keep: ['crane', 'Thursday'], small: ['Priya Nair', 'Owen Blake'] }, text: `Priya Nair: Morning everyone. Let's start with the crane.
Marek Dvorak: The crane inspection passed yesterday, so we can lift again from Wednesday.
Dana Fox: Good, then the steel for level four goes up on Wednesday.
Priya Nair: Great. What about the drawings for the stairs?
Lucy Hart: Two dimensions were wrong. I corrected them and I will upload revision C tonight.
Owen Blake: Please tell the subcontractor directly, they were using revision B on Friday.
Lucy Hart: I will call them this afternoon.
Priya Nair: And the site diary, Marek?
Marek Dvorak: It is three days behind. I can catch up by Thursday.
Priya Nair: By Thursday then, please.
Marek Dvorak: Yes, by Thursday.
Priya Nair: That's all for the site team. Can the rest of you drop off? Owen and Dana, please stay for a minute.
Lucy Hart: Bye all.
Marek Dvorak: See you tomorrow.
Priya Nair: Okay, the client. Whitcombe wants to claim the delay penalty, ninety thousand pounds.
Owen Blake: The contract says the penalty only starts after twenty working days, and we are at sixteen.
Dana Fox: The crane was down for five days, and that was their supplier.
Priya Nair: Then we refuse the claim. Owen, can you draft the letter to Whitcombe by Monday?
Owen Blake: Sure, Monday.
Dana Fox: I will send the numbers for the five days today.
Priya Nair: Thanks Dana, you can go too. Owen, stay on for two more minutes.
Dana Fox: Okay, bye.
Priya Nair: Now, about Dana. HR wants to give a formal warning because of the overtime sheets.
Owen Blake: I think a warning is too much, a talk would do.
Priya Nair: Let's do a talk first. I will speak with HR on Friday.
Owen Blake: Agreed, and nothing in writing until then.`},
{ id: 'en-start-small', lang: 'en', title: 'Clinic software rollout', expect: { cuts: [['Seven percent is my limit', 'Welcome, everybody', 'join']], private: ['discount', 'seven percent', 'Seven percent', 'competitor'], keep: ['training', 'login'], small: ['Helen Voss', 'Amir Tehrani'] }, text: `Helen Voss: Before we let the others in, a quick word on the price.
Amir Tehrani: They will ask for a discount again. A competitor offered them ten percent.
Helen Voss: I don't want to go below what we agreed. How far can you go?
Amir Tehrani: Seven percent is my limit, otherwise we lose money on support.
Helen Voss: Okay, let everyone in now.
Helen Voss: Hello, can you all hear us?
Gwen Parry: Hi, yes, we can hear you.
Helen Voss: Welcome, everybody. Today we plan the rollout for the three sites.
Gwen Parry: The Bristol site can start on the eleventh of January.
Tom Leary: Our nurses need two hours of training before that, not one.
Amir Tehrani: Two hours is fine. We can do the training on the eighth of January, online.
Tom Leary: Good. And the login problem, is that solved?
Amir Tehrani: The login works since Monday. Please test it with two accounts this week.
Gwen Parry: I will test it by Thursday and write to you.
Helen Voss: As I said to Amir before you joined, we want this to be calm, one site after another.
Tom Leary: Then Cardiff second, in February, and Exeter in March.
Helen Voss: Agreed: Bristol in January, Cardiff in February, Exeter in March.
Gwen Parry: What about the price? You wanted to send a new offer.
Amir Tehrani: You will have the offer on Friday.
Gwen Parry: Thank you, that's all from our side.`},
{ id: 'zh-silent-gap', lang: 'zh', title: '校区运营例会', expect: { cuts: [['那我周四之前把排班表', '涨价的事', 'leave']], private: ['涨价', '学费', '百分之八', '竞争对手'], keep: ['排班表', '空调'], small: ['孟晓', '白露'] }, text: `[00:00:04] 孟晓: 先说一下寒假班，报名多少了？
[00:00:12] 祁阳: 目前一百三十六个，去年同期是一百二十。
[00:00:24] 白露: 教室不够，周末最多能排十二个班。
[00:00:36] 祁阳: 那可以把两个小班合起来，老师也省一位。
[00:00:49] 冯丽: 合班的家长要提前打电话，我来打。
[00:01:01] 孟晓: 好，合班可以，冯丽打电话，这周内打完。
[00:01:12] 冯丽: 好的，周五之前打完。
[00:01:20] 祁阳: 三楼的空调坏了，报修两周没人来。
[00:01:31] 白露: 空调我催物业，再不来就换一家。
[00:01:42] 孟晓: 行，白露明天给我回话。
[00:01:50] 祁阳: 还有老师的排班，寒假有三位老师请不到。
[00:02:02] 冯丽: 可以找兼职，我手上有五份简历。
[00:02:13] 孟晓: 先找两位兼职。
[00:02:20] 祁阳: 那我周四之前把排班表发出来。
[00:13:41] 孟晓: 涨价的事，董事会倾向明年三月开始，学费涨百分之八。
[00:13:55] 白露: 百分之八有点多，竞争对手今年只涨了五。
[00:14:09] 孟晓: 但是房租涨了，不涨就亏。
[00:14:20] 白露: 老学员能不能不涨？不然会流失。
[00:14:33] 孟晓: 老学员可以晚半年涨，你算一下影响。
[00:14:45] 白露: 我下周一把测算给你。
[00:14:54] 孟晓: 另外家长那边先不要透露，等通知写好再说。
[00:15:06] 白露: 通知我来起草，你定稿。
[00:15:15] 孟晓: 好，那就这么办。`},
{ id: 'zh-one-leaves', lang: 'zh', title: '供应链周会', expect: { cuts: [] }, text: `邓超: 今天说三件事，先说包材。
袁梅: 包材这周到了两批，还差一批标签。
邓超: 标签什么时候到？
袁梅: 供应商说周四。
石磊: 不好意思，我三点有个客户电话，得先下了，仓库的事让小郑说。
邓超: 好，你先忙。小郑你说吧。
郑凯: 仓库盘点做完了，差了四箱，正在找。
袁梅: 可能是上周退货的四箱，还没有入账。
郑凯: 那我今天核对一下退货单。
邓超: 核对完在群里说一声。第三件，年货的加班安排。
郑凯: 一月十五号到二十五号，每天多上两个小时。
袁梅: 加班要提前报给人事，我来报。
邓超: 行，袁梅本周报给人事。其他没事了，大家辛苦，散会。
郑凯: 好，再见。
袁梅: 再见。`},
{ id: 'en-break', lang: 'en', title: 'Curriculum workshop', expect: { cuts: [] }, text: `[00:00:05] Ruth Adler: Let's look at the first module. Is ten weeks still right?
[00:00:16] Ben Osei: Ten weeks is tight. I would move the lab to week eleven.
[00:00:28] Ines Prado: If we move the lab, the exam has to move as well.
[00:00:40] Ruth Adler: Then lab in week eleven and exam in week twelve.
[00:00:52] Ben Osei: Fine with me. I will change the outline today.
[00:01:03] Ines Prado: And the reading list is too long, forty titles.
[00:01:14] Ruth Adler: Cut it to twenty-five.
[00:01:22] Ines Prado: I will do that by Tuesday.
[00:01:30] Ruth Adler: Everyone can drop off for ten minutes, get a coffee, and we go on at half past.
[00:01:41] Ben Osei: Great, see you in ten.
[00:12:20] Ruth Adler: Welcome back. Second module, assessment.
[00:12:31] Ines Prado: Students asked for two small essays instead of one long one.
[00:12:43] Ben Osei: Two essays mean more marking, around thirty hours.
[00:12:55] Ruth Adler: We have money for a marker, so two essays.
[00:13:07] Ines Prado: Good. I will write the new questions by the end of January.
[00:13:18] Ben Osei: And I will ask the faculty about the marker.
[00:13:29] Ruth Adler: Perfect. That's it for today, thank you both.`},
{ id: 'en-offline', lang: 'en', title: 'Support team sync', expect: { cuts: [] }, text: `Carla Mendes: Let's go through the open tickets.
Joe Park: Forty-one open, six of them older than two weeks.
Nadia Rahman: Four of the six are waiting for the vendor.
Carla Mendes: Can you push the vendor?
Nadia Rahman: I will call them tomorrow morning.
Joe Park: The search bug is odd. I think it is the cache, but Nadia thinks it is the index.
Nadia Rahman: The index is rebuilt every night, so it could be both.
Carla Mendes: Let's take this offline with just Joe and Nadia, otherwise we lose half an hour.
Joe Park: Sure, I will set something up for tomorrow.
Carla Mendes: Next, the holiday rota. In the last all-hands they said everyone else can leave early on the twenty-third, but not support.
Nadia Rahman: I can cover the twenty-third.
Joe Park: Then I take the twenty-seventh and the twenty-eighth.
Carla Mendes: Thank you. I will put it in the calendar today.
Nadia Rahman: One more thing, the new headsets arrived, twelve of them.
Joe Park: I need one, mine is broken.
Carla Mendes: Take one from the box. That's it, talk to you next week.`},
];

// Written after the rules and the prompt were fixed, in words the rules do not know.
export const HELD = [
{ id: 'held-zh-polite', lang: 'zh', title: '门店周会', expect: { cuts: [['周六之前交给你', '老张那家店', 'leave']], private: ['老张', '撤店', '亏'], keep: ['灯箱', '周六之前交给你'], small: ['温岚', '戴军'] }, text: `温岚: 各店说一下灯箱更换的进度。
史磊: 我这边换了三家，还差两家。
苗青: 我的都换完了，照片在群里。
温岚: 好。盘点表谁还没交？
史磊: 我没交，周六之前交给你。
温岚: 行，那这边就不耽误你们时间了，店里都挺忙的。戴军，咱俩再捋一捋数。
苗青: 那我们撤啦。
史磊: 有事群里喊。
温岚: 老张那家店，连着四个月亏，我想撤店。
戴军: 房租到三月，现在撤要赔一个月。
温岚: 那就三月撤，二月底再通知他。
戴军: 库存我来调到另外两家，二月二十号之前调完。
温岚: 好，先不要声张。`},
{ id: 'held-en-soft', lang: 'en', title: 'Venue planning', expect: { cuts: [['I will book both by Monday', 'So, the sponsor', 'leave']], private: ['sponsor', 'Kestrel', 'bankrupt'], keep: ['caterer', 'by Monday'], small: ['Ruben Hale', 'Sofia Lind'] }, text: `Ruben Hale: Two topics today, the caterer and the buses.
Ada Moss: The caterer can do three hundred lunches.
Finn Doyle: We need six buses, two of them with a ramp.
Ruben Hale: Ada, can you book the caterer? And Finn the buses?
Ada Moss: Sure. I will book both by Monday, Finn is away tomorrow.
Ruben Hale: Lovely. I think we have kept you long enough, go and enjoy the sunshine. Sofia, one second.
Finn Doyle: Cheers!
Ada Moss: Have a good one.
Ruben Hale: So, the sponsor. Kestrel may be going bankrupt, their lawyer called me.
Sofia Lind: Then half of our budget is gone.
Ruben Hale: We need a second sponsor before the end of January.
Sofia Lind: I know two people I can ask, I will call them this week.
Ruben Hale: Please keep it between us until we know more.`},
{ id: 'held-zh-topic', lang: 'zh', title: '社区活动筹备', expect: { cuts: [] }, text: `万佳: 灯会的场地定在南广场。
宁涛: 南广场晚上不能放音乐，超过九点会有人投诉。
万佳: 那就八点半结束。
骆萍: 志愿者现在有十八个，还要再找六个。
宁涛: 我们小区可以出三个。
骆萍: 有事来不了的志愿者可以先跟我说，我好换人。
万佳: 好。大家回去以后把各自的物料清单发给我。
宁涛: 清单我周三发。
骆萍: 上次开会他们说其他人可以先走，结果收摊只剩我一个，这次要安排好。
万佳: 对，收摊安排六个人，名单骆萍来定。
骆萍: 行，我周五前定好。
万佳: 还有保险，要不要买？
宁涛: 买吧，去年有人摔了。
万佳: 那我去问价格，下周告诉大家。`},
];

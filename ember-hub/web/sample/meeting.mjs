// Ember Hub · 落地页示例会议的原稿(完全虚构)。【公开样例,不含任何真实信息】
// build-sample.mjs 用产品同一套策略(chatham-plus)和同一个 sealArtefact 把它封成真正的封存文件。
//   by: 谁说的(speaker = 切换器里的「发言人」;p2/p3 = 其他人)
//   {{名字}} → 名字,封给在场的人;[[片段]] → 会内敏感内容,封给在场的人
export const MEETING = {
  en: {
    meta: { meetingId: 'sample-en', title: 'Flood memory project: group meeting', date: '2026-12-03', sample: true },
    topics: [
      ['Second round of interviews', [
        ['fact', ['p2'], 'Fieldwork closed on Friday with 212 of last year’s 340 households. The figure we were waiting for is in: [[38% now tell that night differently]]'],
        ['idea', ['speaker'], 'The first questionnaire was careless, and the group has been polite about it for a year.'],
        ['decision', ['p2', 'p3', 'speaker'], 'Drop question 7. New wording goes round by 12 January, written by {{Lin Qiao}}'],
      ]],
      ['Paying the people we interview', [
        ['idea', ['p3'], 'Pay everyone a flat fee. They gave up an evening, and a thank-you card does not cover that.'],
        ['idea', ['speaker'], 'Do not pay. Money changes what people choose to remember, and reviewers will say so.'],
        ['fact', ['p2'], 'No agreement. Both positions go to the ethics board as they stand.'],
      ]],
      ['Who is around this winter', [
        ['fact', ['p3'], 'Interviews in the north stop for six weeks from February. The reason stays in this room: [[one of us is having surgery]]'],
        ['todo', ['p2'], 'Find cover for those six weeks. First person to ask: {{Tom Adeyemi}}'],
        ['fact', ['p2'], 'There is money for one more assistant, though less than the report says: [[€9,400 left, not €14,000]]'],
      ]],
      ['The paper', [
        ['decision', ['p2', 'p3'], 'Submit in March, without the audio archive.'],
        ['idea', ['p3'], 'If reviewers ask for the recordings, the answer is no. People were promised that.'],
        ['todo', ['speaker'], 'Draft the methods section by 20 January, including what went wrong in round one.'],
      ]],
    ],
  },
  zh: {
    meta: { meetingId: 'sample-zh', title: '洪水记忆课题组 · 组会', date: '2026-12-03', sample: true },
    topics: [
      ['第二轮访谈', [
        ['fact', ['p2'], '上周五收工，去年的 340 户里访到了 212 户。大家等的那个数出来了：[[38% 的人讲法变了]]'],
        ['idea', ['speaker'], '第一轮问卷做得很草率，组里客气了一年，没人明说。'],
        ['decision', ['p2', 'p3', 'speaker'], '第 7 题删掉。新的问法 1 月 12 日前发给大家看，执笔人：{{林乔}}'],
      ]],
      ['要不要给受访者报酬', [
        ['idea', ['p3'], '每户给一笔固定的钱。人家搭进去一个晚上，一张感谢卡说不过去。'],
        ['idea', ['speaker'], '不该给。给了钱，人会挑着记，审稿人也一定会问。'],
        ['fact', ['p2'], '没谈拢。两种意见原样交给伦理委员会。'],
      ]],
      ['这个冬天谁在', [
        ['fact', ['p3'], '北边的访谈从二月起停六周。原因只在屋里说：[[有位同事要做手术]]'],
        ['todo', ['p2'], '找人顶这六周，先去问：{{周以宁}}'],
        ['fact', ['p2'], '还请得起一位助理，不过钱没有报告上写的那么多：[[只剩 7.2 万，不是 11 万]]'],
      ]],
      ['论文', [
        ['decision', ['p2', 'p3'], '三月投稿，不附录音档案。'],
        ['idea', ['p3'], '审稿人要是来要录音，就说不行。当初答应过人家的。'],
        ['todo', ['speaker'], '1 月 20 日前写出方法部分，第一轮哪里出了问题也要写进去。'],
      ]],
    ],
  },
};

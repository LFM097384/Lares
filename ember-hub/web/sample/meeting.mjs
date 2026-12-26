// Ember Hub · 落地页示例会议的原稿(完全虚构)。【公开样例,不含任何真实信息】
// build-sample.mjs 用产品同一套策略(chatham-plus)和同一个 sealArtefact 把它封成真正的封存文件。
//   [种类, by, 正文, 负责人?]  by: 谁说的(speaker = 切换器里的「发言人」;p2/p3 = 其他人);负责人:[谁, 名字]
//   {{名字}} → 名字,封给在场的人;[[片段]] → 会内敏感内容,封给在场的人
// 写法照普通的部门周会纪要:直接写事情,不卖关子。
export const MEETING = {
  en: {
    meta: { meetingId: 'sample-en', title: 'Product team weekly', date: '2026-12-21', sample: true },
    topics: [
      ['New release', [
        ['decision', ['p2', 'p3'], 'The new version goes live on 15 January, to 10% of users first.'],
        ['todo', ['p2'], 'Fix the three payment page bugs by 8 January.', ['p2', 'Hannah Price']],
        ['idea', ['speaker'], 'The schedule is too tight; launch a week later.'],
        ['fact', ['p3'], 'After the last release the refund rate rose to [[4.7%]]; it is normally around 2%.'],
      ]],
      ['Customer renewals', [
        ['fact', ['p3'], 'One large customer has not confirmed its renewal: [[Northline Logistics, a £130,000 contract]].'],
        ['idea', ['speaker'], 'The customer is unhappy mainly because we reported the last outage too late.'],
        ['todo', ['p2'], 'Arrange a meeting with the customer by this Friday.', ['speaker', 'Daniel Reyes']],
      ]],
      ['Staffing', [
        ['fact', ['p2'], 'The test team is one person short in January: [[a colleague is having surgery and will be away for three weeks]].'],
        ['decision', ['p2', 'p3'], 'Hire outside testers for two weeks, with a budget of up to £3,500.'],
        ['fact', ['p2'], 'Next year’s headcount is not settled: [[the current plan is one person fewer in the test team]].'],
      ]],
    ],
  },
  zh: {
    meta: { meetingId: 'sample-zh', title: '产品部周会', date: '2026-12-21', sample: true },
    topics: [
      ['新版上线', [
        ['decision', ['p2', 'p3'], '新版 1 月 15 日上线，先开放给 10% 的用户。'],
        ['todo', ['p2'], '支付页的三个问题在 1 月 8 日前修完。', ['p2', '陈雨']],
        ['idea', ['speaker'], '时间太紧，建议推迟一周。'],
        ['fact', ['p3'], '上次发版后退款率升到 [[4.7%]]，平时在 2% 左右。'],
      ]],
      ['客户续约', [
        ['fact', ['p3'], '有一家大客户还没确定续约：[[启明物流，合同额 120 万元]]。'],
        ['idea', ['speaker'], '上次故障通知客户太晚，这是对方不满的主要原因。'],
        ['todo', ['p2'], '本周五前约客户见面。', ['speaker', '周楠']],
      ]],
      ['人手', [
        ['fact', ['p2'], '测试组一月会少一个人，[[有同事要做手术，请假三周]]。'],
        ['decision', ['p2', 'p3'], '测试外包两周，预算不超过 3 万元。'],
        ['fact', ['p2'], '明年的招聘名额还没定，[[目前的方案是测试组减一人]]。'],
      ]],
    ],
  },
};

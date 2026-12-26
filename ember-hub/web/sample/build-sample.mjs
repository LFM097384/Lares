#!/usr/bin/env node
// 生成落地页的示例封存文件和样例钥匙:  node ember-hub/web/sample/build-sample.mjs
// 走的是产品同一条路:chathamPlus(策略)→ sealArtefact(加密 + 签名)。每次运行都会换一套新的一次性钥匙。
// 签名私钥用完即弃,不写盘;写出的 PUBLIC-SAMPLE-KEYS.json 是故意公开的,只能打开这两份虚构的纪要。
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateIdentity, publicIdentity } from '../../../ember/seal/identity.mjs';
import { chathamPlus } from '../../../ember/seal/policy.mjs';
import { sealArtefact } from '../../../ember/seal/artefact.mjs';
import { MEETING } from './meeting.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ids = Object.fromEntries(await Promise.all(['participant', 'speaker', 'organiser', 'signer'].map(async (k) => [k, await generateIdentity({ name: `sample-${k}` })])));

for (const [lang, m] of Object.entries(MEETING)) {
  const items = m.topics.flatMap(([topic, blocks]) => blocks.map(([kind, by, src, owner]) => {
    const it = { topic, kind, text: src, provenance: by, sensitive: [], names: [], owners: owner ? [{ label: owner[0], name: owner[1] }] : [] };
    it.text = it.text.replace(/\[\[(.+?)\]\]/g, (_, x) => { it.sensitive.push({ placeholderText: `<S${it.sensitive.length}>`, plaintext: x }); return `<S${it.sensitive.length - 1}>`; })
      .replace(/\{\{(.+?)\}\}/g, (_, x) => { it.names.push({ token: `<N${it.names.length}>`, realName: x }); return `<N${it.names.length - 1}>`; });
    return it;
  }));
  // speaker 发过言;participant 在场但没说话;p2、p3 发过言但没有钥匙(他们的归属没有封给任何人)
  const { publicBlocks, seals } = chathamPlus({ items, roster: { participant: publicIdentity(ids.participant), speaker: publicIdentity(ids.speaker), p2: null, p3: null }, organiser: publicIdentity(ids.organiser) });
  const a = await sealArtefact({ meta: m.meta, publicBlocks, seals, signer: ids.signer });
  writeFileSync(path.join(HERE, `minutes.${lang}.ember.json`), JSON.stringify(a) + '\n');
  console.log(`${lang}: ${publicBlocks.length} blocks, ${seals.length} seals`);
}
const { participant, speaker, organiser } = ids;
writeFileSync(path.join(HERE, 'PUBLIC-SAMPLE-KEYS.json'), JSON.stringify({
  WARNING: 'PUBLIC THROWAWAY SAMPLE KEYS. Published on purpose: they open only the two fictional sample minutes next to this file. Never use them for anything else. 这些是故意公开的样例钥匙,只能打开旁边两份虚构的纪要。',
  signer: publicIdentity(ids.signer), readers: { participant, speaker, organiser },
}, null, 2) + '\n');

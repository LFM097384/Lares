// Ember Seal · the evaluation set is consistent (offline): every gold point quotes its transcript.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GOLD } from '../seal/eval/gold.mjs';
import { linesOf, publicLeaks } from '../seal/eval/run.mjs';

test('evaluation set: transcripts parse, every gold quote is in its transcript, secrets are really there', () => {
  const names = Object.keys(GOLD);
  assert.equal(names.length, 7);
  for (const n of names) {
    const lines = linesOf(n), all = lines.map((l) => l.text).join('\n');
    assert.ok(lines.length >= 40 && lines.length <= 80, `${n}: ${lines.length} lines`);
    assert.ok(new Set(lines.map((l) => l.speaker)).size >= 4, n);
    for (const [type, point, quote] of GOLD[n].points) {
      assert.ok(['final', 'decision', 'task', 'number', 'condition'].includes(type) && point, n);
      assert.ok(all.includes(quote), `${n}: quote not in transcript: ${quote}`);
    }
    assert.ok(GOLD[n].traps.length >= 4 && GOLD[n].secret.some((re) => re.test(all)), n);
  }
});

test('publicLeaks finds a name and a secret', () => {
  assert.deepEqual(publicLeaks('demo/kl-weekly', [{ topic: 'x', pub: 'Maya had 71.4 percent' }], ['Maya Chen']), ['name: Maya', 'secret: 71.4']);
  assert.deepEqual(publicLeaks('dev/parents-association.zh', [{ topic: '春游', pub: '四月十八日去植物园' }], ['何静怡']), []);
});

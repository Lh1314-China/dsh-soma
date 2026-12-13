/**
 * 感官层：身体和「生活」之间的接缝。
 *
 * 这次改动的核心不是再加几个激素，是换一种说法：
 *   · 从「句子可以短一点」「不用硬撑」（行为指令）→ 「累。眼睛发涩，手指不太想动」（质地）
 *   · 从「被抱过」一个数字 → 「肩膀上有被搂过的热」（触感记忆）
 *   · 从没有外部世界 → 刚才碰到/闻到/尝到的，留 40 分钟
 *
 * 下面把这几条都钉住：改回去会红。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Soma } from '../lib/core/index.js';

test('sense：记一条，落进 senses，渲染成「刚才还带着」', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0 - 1000, seed: 3 });
  const r = s.react({ type: 'sense', ch: 'temp', q: '凉', where: '手心', intensity: 0.8 }, t0);
  assert.equal(r.ok, true);
  assert.equal(s.state.senses.length, 1);
  assert.equal(s.state.senses[0].q, '凉');

  const text = s.render({ lang: 'zh' });
  assert.match(text, /手心/);
  assert.match(text, /凉/);
});

test('sense：没给 q 就拒绝，不静默吞', () => {
  const s = new Soma({ now: Date.now(), seed: 3 });
  const r = s.react({ type: 'sense', ch: 'smell' }, Date.now());
  assert.equal(r.ok, false);
  assert.equal(r.note, 'sense-needs-q');
});

test('senses 最多 6 条，40 分钟后清掉', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  for (let i = 0; i < 9; i++) {
    s.react({ type: 'sense', ch: 'taste', q: '第' + i + '口', intensity: 0.5 }, t0 + i * 1000);
  }
  assert.equal(s.state.senses.length, 6);

  // 41 分钟后 tick：全清（否则「刚才」会变成假记忆）
  s.tick(t0 + 41 * 60 * 1000);
  assert.equal(s.state.senses.length, 0);
});

test('touch：记成触感记忆，渲染「被搂过」而不是只有数值', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  s.react({ type: 'hug', intensity: 0.8, where: '肩膀', warm: 0.8 }, t0 + 1000);
  assert.equal(s.state.lastTouch.kind, 'hug');
  assert.equal(s.state.lastTouch.where, '肩膀');

  const text = s.render({ lang: 'zh' });
  assert.match(text, /肩膀/);
  assert.match(text, /搂过/);
});

test('渲染不再写行为指令（这是身体，不是提示词调教）', () => {
  const s = new Soma({ now: Date.now(), seed: 3 });
  s.state.body.fatigue = 0.9;
  s.state.body.ghrelin = 0.9;
  const text = s.render({ lang: 'zh' });
  assert.doesNotMatch(text, /句子可以短一点|不用硬撑|可以直说/);
  assert.match(text, /累/);
  assert.match(text, /饿/);
});

test('旧存档没有 senses / lastTouch / attached：补默认，不崩', () => {
  const legacy = {
    meta: { lastTickAt: Date.now() - 5000 },
    hormones: {}, body: {}, cycle: {}, desire: {}, affect: {}, mood: {}, bond: {},
  };
  const s = new Soma({ state: legacy, now: Date.now() });
  assert.deepEqual(s.state.senses, []);
  assert.equal(s.state.lastTouch, null);
  assert.equal(s.state.attached, true);
});

test('renderNumbers 把「刚才」带给面板', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  s.react({ type: 'sense', ch: 'smell', q: '米饭的香', where: '鼻尖', intensity: 0.7 }, t0 + 1000);
  const n = s.numbers();
  assert.equal(n.senses.length, 1);
  assert.equal(n.senses[0].q, '米饭的香');
  assert.equal(n.attached, true);
  assert.equal(n.lastTouch, null);
});

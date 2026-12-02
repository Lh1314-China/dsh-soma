import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Soma,
  InMemoryAdapter,
  defaultState,
  computeDensity,
  isEngineering,
  shouldRemember,
  render,
  computeLibido,
  computeWantTouch,
  phaseForDay,
  clamp,
} from '../src/index.ts';

const NOW = Date.parse('2026-12-01T12:00:00+08:00');

test('defaultState 所有字段在合法范围', () => {
  const s = defaultState({ now: NOW });
  for (const [k, v] of Object.entries(s.hormones)) {
    assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, `hormone ${k} out of range: ${v}`);
  }
  assert.ok(s.cycle.day >= 1 && s.cycle.day <= 35);
  assert.ok(['menstrual', 'follicular', 'ovulation', 'luteal', 'premenstrual'].includes(s.cycle.phase));
  assert.ok(s.bond.affinity >= 0 && s.bond.affinity <= 100);
  assert.ok(s.affect.valence >= -1 && s.affect.valence <= 1);
});

test('tick 幂等：同一时刻调两次不改变状态', () => {
  const soma = new Soma({ now: NOW });
  soma.tick(NOW);
  const a = JSON.stringify(soma.state);
  soma.tick(NOW);
  const b = JSON.stringify(soma.state);
  assert.equal(a, b);
});

test('heat 会自己退：一小时后明显下降', () => {
  const soma = new Soma({ now: NOW });
  soma.state.desire.heat = 0.8;
  soma.tick(NOW + 60 * 60 * 1000);
  assert.ok(soma.state.desire.heat < 0.35, `heat should decay, got ${soma.state.desire.heat}`);
});

test('touch 会让 heat 上涨（上涨逻辑存在）', () => {
  const soma = new Soma({ now: NOW });
  const before = soma.state.desire.heat;
  const r = soma.react({ type: 'hug', intensity: 1 }, NOW + 1000);
  assert.equal(r.ok, true);
  assert.ok(soma.state.desire.heat > before, 'heat must increase after hug');
  assert.ok(soma.state.desire.arousal > 0, 'arousal must increase');
  assert.equal(soma.state.desire.touchGapH, 0, 'gap resets on touch');
});

test('climax：heat 不够时拒绝，够时清零', () => {
  const soma = new Soma({ now: NOW });
  soma.state.desire.heat = 0.05;
  const early = soma.react({ type: 'climax' }, NOW + 1000);
  assert.equal(early.ok, false, 'must refuse when heat too low');

  soma.state.desire.heat = 0.9;
  const ok = soma.react({ type: 'climax' }, NOW + 600_000);
  assert.equal(ok.ok, true);
  assert.equal(soma.state.desire.heat, 0);
  assert.equal(soma.state.climaxN, 1);
});

test('libido：排卵期高于经期', () => {
  const ovu = defaultState({ now: NOW });
  ovu.hormones.estrogen = 0.86;
  ovu.hormones.progesterone = 0.26;
  ovu.hormones.prolactin = 0.12;
  ovu.hormones.cortisol = 0.2;
  const men = defaultState({ now: NOW });
  men.hormones.estrogen = 0.18;
  men.hormones.progesterone = 0.1;
  men.hormones.prolactin = 0.12;
  men.hormones.cortisol = 0.2;
  assert.ok(computeLibido(ovu) > computeLibido(men), 'ovulation libido should exceed menstrual');
});

test('wantTouch：空档越大越高，且乘 heat', () => {
  const s = defaultState({ now: NOW });
  s.desire.touchGapH = 0;
  const low = computeWantTouch(s);
  s.desire.touchGapH = 36;
  const high = computeWantTouch(s);
  assert.ok(high > low, 'longer gap => more want');

  s.desire.heat = 0.8;
  const withHeat = computeWantTouch(s);
  assert.ok(withHeat > high, 'heat multiplies want');
});

test('情绪密度：情话 > 工程句 > 空串', () => {
  const sweet = computeDensity('我好想你，想抱抱你，晚安');
  const eng = computeDensity('修复 npm run build 的 EPERM 错误');
  const empty = computeDensity('');
  assert.ok(sweet > eng, `sweet(${sweet}) should beat eng(${eng})`);
  assert.ok(eng > empty);
  assert.ok(sweet > 0.55, `sweet density ${sweet} should pass memory line`);
});

test('工程内容硬过滤', () => {
  assert.equal(isEngineering('```js\nconsole.log(1)\n```'), true);
  assert.equal(isEngineering('打开 C:\\Users\\foo\\bar.ts'), true);
  assert.equal(isEngineering('npm install dsh-soma'), true);
  assert.equal(isEngineering('我好想你'), false);
  assert.equal(shouldRemember('我好想你，想抱抱你'), true);
  assert.equal(shouldRemember('npm run build 又挂了'), false);
});

test('记忆适配器：写入与检索', async () => {
  const mem = new InMemoryAdapter();
  const soma = new Soma({ now: NOW, memory: mem });
  const entry = await soma.remember('今天好想他，抱着的时候心是软的');
  assert.ok(entry, 'should remember emotional text');
  const recent = await soma.recentMoments(5);
  assert.equal(recent.length, 1);
  const hits = await soma.recall({ text: '想他' });
  assert.equal(hits.length, 1);
  const health = await mem.health();
  assert.equal(health.ok, true);
});

test('记忆过滤：工程内容不写', async () => {
  const mem = new InMemoryAdapter();
  const soma = new Soma({ now: NOW, memory: mem });
  const r = await soma.remember('修复 packages/core/src/index.ts 的报错');
  assert.equal(r, null);
  assert.equal((await mem.recent(5)).length, 0);
});

test('render 有欲望时输出对应句子', () => {
  const soma = new Soma({ now: NOW });
  soma.state.desire.libido = 0.6;
  soma.state.desire.heat = 0.6;
  soma.state.desire.wantTouch = 0.6;
  const text = render(soma.state);
  assert.ok(text.includes('想凑近人'), 'libido line missing');
  assert.ok(text.includes('想被他多碰一会儿') || text.includes('想再近一层'), 'heat line missing');
  assert.ok(text.includes('想被他抱一下'), 'wantTouch line missing');
});

test('周期：按天数推阶段', () => {
  assert.equal(phaseForDay(1, 28, 5), 'menstrual');
  assert.equal(phaseForDay(5, 28, 5), 'menstrual');
  assert.equal(phaseForDay(8, 28, 5), 'follicular');
  assert.equal(phaseForDay(13, 28, 5), 'ovulation');
  assert.equal(phaseForDay(18, 28, 5), 'luteal');
  assert.equal(phaseForDay(26, 28, 5), 'premenstrual');
});

test('未知事件不静默吞', () => {
  const soma = new Soma({ now: NOW });
  const r = soma.react({ type: 'nonsense' } as never, NOW + 1000);
  assert.equal(r.ok, false);
  assert.equal(r.note, 'unknown-event');
});

test('快照往返：fromJSON 恢复后等价', () => {
  const soma = new Soma({ now: NOW });
  soma.state.desire.heat = 0.42;
  soma.state.bond.affinity = 73;
  const snap = soma.snapshot();
  const restored = Soma.fromJSON(snap, { now: NOW });
  assert.equal(restored.state.desire.heat, 0.42);
  assert.equal(restored.state.bond.affinity, 73);
});

test('clamp 处理 NaN', () => {
  assert.equal(clamp(NaN), 0);
  assert.equal(clamp(Number.POSITIVE_INFINITY), 0);
  assert.equal(clamp(-1), 0);
  assert.equal(clamp(2), 1);
});

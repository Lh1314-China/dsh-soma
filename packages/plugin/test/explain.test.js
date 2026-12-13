/**
 * 翻译层 + 身体向情绪对齐 + 疲惫跟活动走。
 *
 * 这一轮要证明的三件事：
 *   ① explain 把「为什么」说清，并且标出来源（设定 / 活动 / 心情 / 钟点 / 感官）
 *   ② 疲惫不跟时钟涨；歇久了才退
 *   ③ 心情送进来，身体的 affect 会向它靠（不是反过来）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Soma, explain, renderScene } from '../lib/core/index.js';

test('explain：疲惫标成「活动」，困标成「钟点」，经期标成「设定」', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  s.state.body.fatigue = 0.8;
  s.state.hormones.adenosine = 0.9;
  s.state.cycle.phase = 'menstrual';
  s.state.cycle.cramps = 0.5;

  const ex = explain(s.state, t0);
  const byKey = Object.fromEntries(ex.items.map((i) => [i.key, i]));
  assert.equal(byKey.tired.source, 'activity');
  assert.equal(byKey.sleepy.source, 'time');
  assert.equal(byKey.cramps.source, 'setting');
  // 经期那句必须说清「不是你真实的生理」
  assert.match(byKey.cramps.text, /不是你的真实生理/);
});

test('explain：周期关掉后不再提经期', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  s.state.cycle.enabled = false;
  s.state.cycle.phase = 'menstrual';
  const ex = explain(s.state, t0);
  assert.ok(!ex.items.some((i) => i.key === 'cramps'), '关掉后不该再解释经期');
});

test('疲惫不跟时钟走：歇着会退，不歇不涨', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  s.state.body.fatigue = 0.9;
  s.state.activity = { lastWakeAt: t0, streak: 3 };

  // 两小时没活动 → 退
  s.tick(t0 + 2 * 3600 * 1000);
  assert.ok(s.state.body.fatigue < 0.9, '歇了两小时该退一点');

  // 刚醒着（30 分钟内）→ 不退
  const s2 = new Soma({ now: t0, seed: 3 });
  s2.state.body.fatigue = 0.5;
  s2.state.activity = { lastWakeAt: t0, streak: 3 };
  s2.tick(t0 + 10 * 60 * 1000);
  assert.ok(s2.state.body.fatigue >= 0.5, '刚醒着不该按时间涨也不该退');
});

test('身体向情绪对齐：mind 把 affect.valence 拉过去', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  const before = s.state.affect.valence;
  s.react({ type: 'mood', valence: 0.9, arousal: 0.6 }, t0 + 1000);
  assert.equal(s.state.mind.valence, 0.9);
  assert.ok(s.state.affect.valence > before, '心情亮起来，身体该跟着亮');
});

test('场景：下午的光、坐久了、水没动', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  s.state.body.fatigue = 0.8;
  s.state.body.thirst = 0.8;
  const at = new Date();
  at.setHours(16, 0, 0, 0);
  const scene = renderScene(s.state, at.getTime());
  assert.match(scene, /光|灯/);
  assert.match(scene, /坐/);
  assert.match(scene, /水|喉咙/);
});

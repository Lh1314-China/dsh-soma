/**
 * ④ 不由你 + ⑤ 具体的痛 + ③ 残留。
 *
 * 三条都是「身体不配合」的证据：
 *   · 不由你：累了不是「你累」，是「它不听你的了」
 *   · 具体的痛：不是「痛 0.55」，是「小腹一阵一阵地坠」
 *   · 残留：昨天熬夜，今天脑子还蒙着
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Soma, syncAftereffects, hasAftereffect } from '../lib/core/index.js';

test('熬夜：凌晨还醒着 → 第二天脑子蒙着一层', () => {
  const s = new Soma({ now: Date.now(), seed: 3 });
  const at2 = new Date();
  at2.setHours(2, 0, 0, 0);
  const t0 = at2.getTime();

  s.state.hormones.adenosine = 0.9;
  syncAftereffects(s.state, t0);

  assert.ok(hasAftereffect(s.state, 'late-night', t0), '应该留下熬夜的尾巴');
  const text = s.render({ lang: 'zh', now: t0 + 60 * 60 * 1000 });
  assert.match(text, /脑子/);
});

test('经期结束：上一拍经期、这一拍不是 → 腰还酸两天', () => {
  const s = new Soma({ now: Date.now(), seed: 3 });
  s.state.meta.lastPhase = 'menstrual';
  s.state.cycle.phase = 'follicular';
  const t0 = Date.now();
  syncAftereffects(s.state, t0);

  assert.ok(hasAftereffect(s.state, 'period-after', t0));
  const text = s.render({ lang: 'zh', now: t0 + 1000 });
  assert.match(text, /腰还酸/);
});

test('着凉：两小时内受冷两次 → 喉咙发痒', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  s.react({ type: 'sense', ch: 'temp', q: '凉', where: '手', intensity: 0.8 }, t0);
  s.react({ type: 'sense', ch: 'temp', q: '凉', where: '手', intensity: 0.8 }, t0 + 60 * 1000);
  syncAftereffects(s.state, t0 + 61 * 1000);

  assert.ok(hasAftereffect(s.state, 'chill', t0 + 61 * 1000), '两次受冷应该着凉');
  const text = s.render({ lang: 'zh', now: t0 + 62 * 1000 });
  assert.match(text, /喉咙/);
});

test('尾巴到期会自己消失', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  s.state.aftereffects = [{ key: 'chill', at: t0, until: t0 + 1000 }];
  syncAftereffects(s.state, t0 + 2000);
  assert.equal(s.state.aftereffects.length, 0);
});

test('不由你：极累时手抖、细活做不了', () => {
  const s = new Soma({ now: Date.now(), seed: 3 });
  s.state.body.fatigue = 0.95;
  const text = s.render({ lang: 'zh' });
  assert.match(text, /手有点抖/);
  // 不命令休息
  assert.doesNotMatch(text, /去休息|必须|应该/);
});

test('具体的痛：经期说小腹和腰，不说「痛 0.55」', () => {
  const s = new Soma({ now: Date.now(), seed: 3 });
  s.state.cycle.phase = 'menstrual';
  s.state.cycle.day = 2;
  s.state.cycle.cramps = 0.8;
  const text = s.render({ lang: 'zh' });
  assert.match(text, /小腹/);
  assert.match(text, /腰/);
  assert.doesNotMatch(text, /0\.\d+/);
});

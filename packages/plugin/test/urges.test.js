/**
 * 身体的「催」：越界够久才开口，一天封顶。
 *
 * 这一层是「中断感」的入口：没有后果的身体只是仪表，越界要能打断她。
 * 但只报状态 + 倾向，不带命令；解决后立刻闭嘴；一天最多三次。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Soma, syncUrges, URGE_DAILY_MAX } from '../lib/core/index.js';

test('渴过头 20 分钟，身体才开口（10 分钟不开口）', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  s.state.body.thirst = 0.9;

  syncUrges(s.state, t0);                         // 刚越界
  syncUrges(s.state, t0 + 10 * 60 * 1000);        // 10 分钟
  assert.equal(s.state.urges.length, 1);
  assert.equal(s.state.urges[0].at, 0, '不到门槛不该生成');

  syncUrges(s.state, t0 + 21 * 60 * 1000);        // 21 分钟
  assert.ok(s.state.urges[0].at > 0, '过了门槛应该生成');

  const text = s.render({ lang: 'zh', now: t0 + 21 * 60 * 1000 });
  assert.match(text, /身体在催/);
  assert.match(text, /渴/);
  // 只报倾向，不带命令
  assert.doesNotMatch(text, /去喝水|必须|应该/);
});

test('喝了 → 催立刻消失（解决前不重复）', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  s.state.body.thirst = 0.9;
  syncUrges(s.state, t0);
  syncUrges(s.state, t0 + 21 * 60 * 1000);
  assert.ok(s.state.urges[0].at > 0);

  s.react({ type: 'drink', intensity: 1 }, t0 + 22 * 60 * 1000);
  assert.equal(s.state.urges.length, 0, '喝了之后不该还催');

  const text = s.render({ lang: 'zh', now: t0 + 22 * 60 * 1000 });
  assert.doesNotMatch(text, /身体在催/);
});

test('一天最多催 3 次，第 4 次不生成（计数不跟着 urge 丢）', () => {
  const noon = new Date();
  noon.setHours(12, 0, 0, 0);
  const t0 = noon.getTime();
  const s = new Soma({ now: t0, seed: 3 });

  for (let round = 0; round < 4; round++) {
    const base = t0 + round * 60 * 60 * 1000; // 12/13/14/15 点，同一天
    s.state.body.thirst = 0.9;
    s.state.urges = [];                        // 模拟上一轮已解决
    syncUrges(s.state, base);                  // 新建 since
    syncUrges(s.state, base + 21 * 60 * 1000); // 过门槛
  }

  assert.equal(s.state.urgeLog.byKey.thirst, URGE_DAILY_MAX, '第 4 次不该再计入');
  assert.ok(s.state.urges.every((u) => u.at === 0), '第 4 轮不该生成');
});

test('关掉开关：一条都不生成', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  s.state.body.thirst = 0.9;
  syncUrges(s.state, t0, false);
  syncUrges(s.state, t0 + 60 * 60 * 1000, false);
  assert.equal(s.state.urges.length, 0);
});

test('时间感：下午两点身体会犯困，凌晨两点最沉', () => {
  const s = new Soma({ now: Date.now(), seed: 3 });
  const at = (h) => { const d = new Date(); d.setHours(h, 0, 0, 0); return d.getTime(); };

  assert.match(s.render({ lang: 'zh', now: at(14) }), /饭后犯困/);
  assert.match(s.render({ lang: 'zh', now: at(17) }), /肩颈发紧/);
  assert.match(s.render({ lang: 'zh', now: at(3) }), /最沉的时候/);
  // 不在时段内就不出现
  assert.doesNotMatch(s.render({ lang: 'zh', now: at(10) }), /饭后犯困|肩颈发紧|最沉的时候/);
});

test('renderNumbers 把「催」带给面板', () => {
  const t0 = Date.now();
  const s = new Soma({ now: t0, seed: 3 });
  s.state.body.thirst = 0.9;
  syncUrges(s.state, t0);
  syncUrges(s.state, t0 + 21 * 60 * 1000);
  const n = s.numbers();
  assert.equal(n.urges.length, 1);
  assert.equal(n.urges[0].key, 'thirst');
});

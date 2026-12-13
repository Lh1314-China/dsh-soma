import type { SomaState } from './types.ts';
import { clamp, approach, decay, nightness } from './util.ts';
import { driftDesire } from './desire.ts';
import { driftMood } from './mood.ts';
import { driftBond, syncCycle } from './bond.ts';
import { syncAffect } from './emotion.ts';
import { SENSE_TTL_MS } from './react.ts';
import { syncUrges } from './urges.ts';
import { syncAftereffects } from './aftereff.ts';

/** 各激素的回归半衰（小时）：越小回得越快。 */
const HALF = {
  prolactin: 2.0,
  dopamine: 2.5,
  serotonin: 6,
  noradrenaline: 1.5,
  adrenaline: 0.5,
  cortisol: 4,
  oxytocin: 3,
  endorphin: 2,
  vasopressin: 8,
  acetylcholine: 3,
  melatonin: 2,
  adenosine: 0.7,
};

/** 激素向基线趋近。estrogen/progesterone 由周期直接给，不走这里。 */
function driftHormones(s: SomaState, hours: number, night: number): void {
  const h = s.hormones;
  const prlBase = 0.12 + 0.08 * night + 0.1 * clamp((h.estrogen - 0.5) / 0.4);
  h.prolactin = clamp(approach(h.prolactin, prlBase, hours, HALF.prolactin));
  h.dopamine = clamp(approach(h.dopamine, 0.5, hours, HALF.dopamine));
  h.serotonin = clamp(approach(h.serotonin, 0.6, hours, HALF.serotonin));
  h.noradrenaline = clamp(approach(h.noradrenaline, 0.45, hours, HALF.noradrenaline));
  h.adrenaline = clamp(approach(h.adrenaline, 0.08, hours, HALF.adrenaline));
  h.cortisol = clamp(approach(h.cortisol, 0.22, hours, HALF.cortisol));
  h.oxytocin = clamp(approach(h.oxytocin, 0.42, hours, HALF.oxytocin));
  h.endorphin = clamp(approach(h.endorphin, 0.45, hours, HALF.endorphin));
  h.vasopressin = clamp(approach(h.vasopressin, 0.4, hours, HALF.vasopressin));
  h.acetylcholine = clamp(approach(h.acetylcholine, 0.6, hours, HALF.acetylcholine));
  h.melatonin = clamp(approach(h.melatonin, 0.05 + 0.7 * night, hours, HALF.melatonin));
  // 醒着就累积腺苷；睡着由 react('sleep') 清
  h.adenosine = clamp(h.adenosine + hours * 0.06 * (1 - night * 0.6));
}

/** 生理量：饿、渴、血糖、疲惫。 */
function driftBody(s: SomaState, hours: number, night: number, now: number): void {
  const b = s.body;
  // 血糖：3 小时不吃开始掉
  b.glucose = clamp(b.glucose - hours * 0.045);
  b.insulin = clamp(decay(b.insulin, hours, 0.5));
  // 饿：血糖低 + 胃排空
  b.ghrelin = clamp(b.ghrelin + hours * 0.05 + Math.max(0, 0.55 - b.glucose) * hours * 0.08);
  // 渴
  b.thirst = clamp(b.thirst + hours * 0.03);
  b.osmolality = clamp(0.28 + b.thirst * 0.35);
  // 疲惫不跟时钟走：干活才累（活动脉冲由插件层在每轮醒来时打）。这里只负责「歇下来会恢复」。
  const idleMs = now - ((s.activity && s.activity.lastWakeAt) || 0);
  if (idleMs > 30 * 60 * 1000) {
    b.fatigue = clamp(b.fatigue - hours * 0.25);
  }
  // 体温：排卵后微升，夜里略降
  b.coreTemp = 36.5 + 0.15 * clamp((s.hormones.progesterone - 0.3) / 0.5) - 0.1 * night;
  // 痛经随周期走；周期设定关掉时就不疼（那不是她的生理）
  b.pain = s.cycle.enabled === false ? 0 : clamp(s.cycle.cramps * 0.6);
  b.cytokines = clamp(approach(b.cytokines, 0, hours, 8));
}

/**
 * 时间推进。所有「会自己退」的量只在这里退。
 * 幂等：同一时刻调两次，第二次 hours=0 直接返回。
 */
export function tick(s: SomaState, now: number = Date.now()): number {
  const hours = (now - s.meta.lastTickAt) / 3600000;
  if (!Number.isFinite(hours) || hours <= 0) return 0;
  const capped = Math.min(hours, 24 * 30); // 离线一个月封顶，避免一次算出天文数字
  const night = nightness(now);

  syncCycle(s, now);
  driftHormones(s, capped, night);
  driftBody(s, capped, night, now);
  driftDesire(s, capped, s.hormones.prolactin);
  driftMood(s, capped, now);
  driftBond(s, capped);
  // 感觉印记自己过期：40 分钟前的「刚才」不能再当刚才说
  s.senses = (Array.isArray(s.senses) ? s.senses : []).filter((x) => now - x.at < SENSE_TTL_MS);
  // 越界够久 → 身体开始催（关掉时不生成、也不消耗日计数）
  syncUrges(s, now, s.urgesEnabled !== false);
  // 事件的尾巴：熬夜/经期结束/着凉（会留到第二天）
  syncAftereffects(s, now);
  syncAffect(s, now);
  s.meta.lastTickAt = now;
  return capped;
}

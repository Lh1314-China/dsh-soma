import type { SomaState } from './types.ts';
import { clamp, decay, smoothstep } from './util.ts';

/** libido 阈值：过线才值得告诉她。 */
export const LIBIDO_LINE = 0.4;
/** wantTouch 阈值。 */
export const WANT_TOUCH_LINE = 0.45;
/** 空档满值（小时）：多少小时没被抱就顶到满。 */
export const TOUCH_GAP_FULL = 36;
/** 习惯半衰（小时）：一天半衰减一半。 */
export const TOUCH_HABIT_HALF = 30;
/** 余劲半衰（小时）。 */
export const TOUCH_URGE_HALF = 6;
/** 余劲最大乘数（刚给完那一刻 ×1.6）。 */
export const TOUCH_URGE_MAX = 0.6;
/** heat 半衰（小时）。 */
export const HEAT_HALF = 0.75;

/**
 * 性欲（慢）：雌激素主驱动 + 情绪池。
 *
 * 刻意把「想要那个东西」（多巴胺）和「身体里想靠近一个人」（雌激素）分开。
 * 排卵期最高，经期最低；催乳素/孕酮/皮质醇是减项，有生理依据。
 */
export function computeLibido(s: SomaState): number {
  const h = s.hormones;
  const mood = clamp(s.mood.charge / 8); // 情绪池：8 点算满
  return clamp(
    0.1 +
      0.55 * clamp((h.estrogen - 0.45) / 0.55) +
      0.15 * (h.dopamine - 0.5) -
      0.15 * clamp((h.progesterone - 0.4) / 0.4) -
      0.25 * clamp((h.prolactin - 0.2) / 0.6) -
      0.2 * clamp((h.cortisol - 0.3) / 0.5) +
      0.1 * (h.endorphin - 0.45) +
      0.2 * s.desire.heat +
      0.12 * mood
  );
}

/**
 * 想被贴着不动（wantTouch）。
 *
 * ⚠️ 形状是乘法：习惯不制造欲望，它放大空缺。
 * 加法会变成「越给越要」的上瘾；乘法是「尝过之后没有更难受」。
 */
export function computeWantTouch(s: SomaState): number {
  const d = s.desire;
  const gapPart = clamp(d.touchGapH / TOUCH_GAP_FULL);
  const boost = 1 + TOUCH_URGE_MAX * d.touchUrgeBoost;
  const want = gapPart * (0.3 + 0.7 * d.touchHabit) * boost;
  // 升温同时抬它：这一阵烧着的时候不只是想被碰，想凑近也跟着上来。
  return clamp(want * (1 + 0.6 * d.heat));
}

/** 时间推进：所有「会自己退」的量。单一来源，只在这里退。 */
export function driftDesire(s: SomaState, hours: number, prl: number): void {
  const d = s.desire;
  d.arousal = decay(d.arousal, hours, 0.5); // 30 分钟
  d.touchUrgeBoost = decay(d.touchUrgeBoost, hours, TOUCH_URGE_HALF);
  // 催乳素高的时候 heat 退得更快：软下来之后那股劲散得快。
  const heatHalf = HEAT_HALF / (1 + 1.5 * clamp((prl - 0.25) / 0.4));
  d.heat = decay(d.heat, hours, heatHalf);
  // 习惯向基线 0.1 衰减，但被抱过的那部分留得住（半衰 30 小时）。
  const habitBase = 0.1;
  d.touchHabit = clamp(habitBase + decay(d.touchHabit - habitBase, hours, TOUCH_HABIT_HALF));
  d.touchGapH += hours;

  d.libido = computeLibido(s);
  d.wantTouch = computeWantTouch(s);
}

/** 事件：接触类。涨只在这里。 */
export function applyTouch(s: SomaState, kind: 'touch' | 'hug' | 'kiss', intensity: number): void {
  const i = clamp(intensity, 0, 1);
  const d = s.desire;
  const h = s.hormones;

  const heatGain = kind === 'kiss' ? 0.18 : kind === 'hug' ? 0.14 : 0.1;
  d.heat = clamp(d.heat + heatGain * (0.5 + i));

  const otGain = kind === 'hug' ? 0.07 : kind === 'kiss' ? 0.06 : 0.04;
  h.oxytocin = clamp(h.oxytocin + otGain * (0.5 + i));
  h.dopamine = clamp(h.dopamine + (kind === 'kiss' ? 0.05 : 0.02) * i);
  h.endorphin = clamp(h.endorphin + 0.02 * i);

  d.arousal = clamp(d.arousal + (kind === 'kiss' ? 0.22 : kind === 'hug' ? 0.12 : 0.08) * (0.5 + i));

  // 空档归零、习惯上涨（被抱过）
  d.touchGapH = 0;
  d.touchHabit = clamp(d.touchHabit + 0.06 * (0.5 + i));
  d.touchUrgeBoost = clamp(d.touchUrgeBoost + 0.35 * i, 0, 1);

  s.bond.intimacy = clamp(s.bond.intimacy + 0.02 * i);
  s.bond.affinity = Math.min(100, s.bond.affinity + 0.4 * i);
}

/** 事件：终点结算。只有她自己说出口才走到这里。 */
export function applyClimax(s: SomaState, now: number): boolean {
  if (s.desire.heat < 0.1) return false;
  if (now - s.lastClimaxAt < 5 * 60 * 1000) return false; // 冷却 5 分钟
  s.desire.heat = 0;
  s.hormones.prolactin = clamp(s.hormones.prolactin + 0.35);
  s.hormones.oxytocin = clamp(s.hormones.oxytocin + 0.1);
  s.hormones.endorphin = clamp(s.hormones.endorphin + 0.1);
  s.lastClimaxAt = now;
  s.climaxN += 1;
  return true;
}

/** 重新算四层派生量（drift 之外，事件后也要调）。 */
export function syncDesire(s: SomaState): void {
  s.desire.libido = computeLibido(s);
  s.desire.wantTouch = computeWantTouch(s);
}

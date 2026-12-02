import type { SomaState, CyclePhase } from './types.ts';
import { PHASE_TABLE, phaseForDay } from './state.ts';
import { clamp, decay } from './util.ts';

/** 关系维度的衰减半衰（天）。 */
export const BOND_HALF_DAYS = 45;

/**
 * 关系轴更新。
 *
 * 规则：
 * - 正向事件涨，越接近上限越慢（边际递减，不能刷分）
 * - 负向事件跌得快、恢复慢
 * - 长期没互动，亲密/信任慢慢回落（但不退回陌生）
 */
export function applyBond(
  s: SomaState,
  kind: 'praise' | 'quarrel' | 'reconcile' | 'apology' | 'intimate' | 'message',
  intensity: number,
  density = 0.5
): void {
  const b = s.bond;
  const i = clamp(intensity, 0, 1);
  const grow = (cur: number, add: number) => clamp(cur + add * (1 - cur * 0.7));

  switch (kind) {
    case 'praise':
      b.affinity = Math.min(100, b.affinity + 2 * i);
      b.trust = grow(b.trust, 0.01 * i);
      break;
    case 'intimate':
      b.intimacy = grow(b.intimacy, 0.03 * i);
      b.affinity = Math.min(100, b.affinity + 1.2 * i);
      b.attachment = grow(b.attachment, 0.02 * i);
      break;
    case 'quarrel':
      b.trust = clamp(b.trust - 0.04 * i);
      b.affinity = Math.max(0, b.affinity - 3 * i);
      b.intimacy = clamp(b.intimacy - 0.02 * i);
      break;
    case 'reconcile':
      b.trust = grow(b.trust, 0.03 * i);
      b.affinity = Math.min(100, b.affinity + 1.5 * i);
      break;
    case 'apology':
      b.trust = grow(b.trust, 0.015 * i);
      break;
    case 'message':
      // 高密度消息才推好感，闲聊不推
      b.affinity = Math.min(100, b.affinity + 0.25 * i * density);
      b.intimacy = clamp(b.intimacy + 0.002 * i * density);
      break;
  }
}

/** 时间推进：缓慢回落，但不退到零。 */
export function driftBond(s: SomaState, hours: number): void {
  const half = (BOND_HALF_DAYS * 24) / 1; // 小时
  const b = s.bond;
  b.intimacy = clamp(0.1 + decay(b.intimacy - 0.1, hours, half));
  b.trust = clamp(0.15 + decay(b.trust - 0.15, hours, half));
  b.attachment = clamp(0.1 + decay(b.attachment - 0.1, hours, half));
  // 好感不衰减到 50 以下（长期关系有底）
  if (b.affinity > 52) b.affinity = 52 + decay(b.affinity - 52, hours, half);
}

/** 周期按日历推进。 */
export function syncCycle(s: SomaState, now: number): void {
  const anchor = s.meta.anchorDay || 1;
  const today = new Date(now).getDate();
  const len = s.cycle.len || 28;
  let day = ((today - anchor + len) % len) + 1;
  if (!Number.isFinite(day) || day < 1) day = 1;
  s.cycle.day = day;
  const phase = phaseForDay(day, len, 5);
  s.cycle.phase = phase;
  const t = PHASE_TABLE[phase];
  s.hormones.estrogen = clamp(t.est);
  s.hormones.progesterone = clamp(t.pro);
  s.cycle.cramps = clamp(t.cramps);
}

export type { CyclePhase };

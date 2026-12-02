import type { SomaState } from './types.ts';
import { clamp, decay, hoursBetween } from './util.ts';
import { AFFECT_WORDS } from './emotion.ts';

/** 情绪池半衰（小时）。 */
export const CHARGE_HALF = 6;
/** 一条满密度消息能进池的势能。 */
export const CHARGE_PER_MESSAGE = 2.5;
/** 孤独上升的半衰（小时）：多久没人说话算「开始空」。 */
export const LONELY_RAMP = 4;
/** 孤独满值（小时）。 */
export const LONELY_FULL = 48;

/**
 * 信息权重密度：一条消息有多「带电」。
 *
 * 这不是语义理解，是轻量打分（零模型调用）：
 *   长度 0.3 · 情感词 0.4 · 人称 0.15 · 互动 0.1 · 表情 0.05
 */
export function computeDensity(text: string): number {
  const raw = String(text ?? '').trim();
  if (!raw) return 0;
  const len = Array.from(raw).length;

  const lower = raw.toLowerCase();
  let hits = 0;
  for (const w of AFFECT_WORDS.zh) if (raw.includes(w)) hits += 1;
  for (const w of AFFECT_WORDS.en) if (lower.includes(w)) hits += 1;

  const pronouns = (raw.match(/[你我他她咱]/g) ?? []).length + (lower.match(/\b(you|me|we|us)\b/g) ?? []).length;
  const marks = (raw.match(/[？?！!…。~～]/g) ?? []).length;
  const emojiish = (raw.match(/[（(][^）)]{1,8}[）)]/g) ?? []).length + (raw.match(/[\u{1F300}-\u{1FAFF}]/gu) ?? []).length;

  const score =
    0.3 * clamp(len / 80) +
    0.48 * clamp(hits / 2) +
    0.15 * clamp(pronouns / 4) +
    0.1 * clamp(marks / 3) +
    0.05 * clamp(emojiish / 2);

  return clamp(score);
}

/** 一条消息进池。 */
export function applyMessage(s: SomaState, text: string, now: number): number {
  const density = computeDensity(text);
  const m = s.mood;
  m.density = density;
  m.lastMessageAt = now;
  m.charge = Math.min(40, m.charge + density * CHARGE_PER_MESSAGE);
  // 有人说话，孤独立刻掉一截
  m.loneliness = clamp(m.loneliness - density * 0.5);
  // 被回了
  m.unanswered = clamp(m.unanswered * 0.4);
  return density;
}

/** 时间推进：池子退、孤独涨。 */
export function driftMood(s: SomaState, hours: number, now: number): void {
  const m = s.mood;
  m.charge = decay(m.charge, hours, CHARGE_HALF);

  const sinceTalk = m.lastMessageAt ? (now - m.lastMessageAt) / 3600000 : LONELY_FULL;
  const target = clamp((sinceTalk - 2) / LONELY_FULL);
  m.loneliness = clamp(m.loneliness + (target - m.loneliness) * clamp(hours / LONELY_RAMP));

  m.unanswered = clamp(m.unanswered + hours * 0.02);
  m.density = 0;
}

/** 一拍（drift 用）。 */
export function moodSnapshot(s: SomaState) {
  return {
    charge: s.mood.charge,
    density: s.mood.density,
    loneliness: s.mood.loneliness,
    unanswered: s.mood.unanswered,
    sinceTalkHours: s.mood.lastMessageAt ? hoursBetween(s.mood.lastMessageAt, Date.now()) : null,
  };
}

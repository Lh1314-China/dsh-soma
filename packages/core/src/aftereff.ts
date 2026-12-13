import type { SomaState } from './types.ts';

/**
 * 事件的尾巴：熬夜、累过头、着凉、经期结束。
 *
 * 这是「延续感」：40 分钟的「刚才」不够，身体要记得昨天。
 * 只留短句，不存细节 —— 细节在感觉印记里，这里存的是「到今天还带着什么」。
 */
export const AFT_TEXT: Record<string, [string, string]> = {
  'late-night': ['脑子里蒙着一层，反应比平时慢。', 'A fog over the mind; slower than usual.'],
  overwork: ['身上还沉，像没睡够。', 'Still heavy, as if sleep did not take.'],
  chill: ['喉咙有点痒，吸口气想咳。', 'A tickle in the throat; a breath makes you want to cough.'],
  'period-after': ['腰还酸着，坐久了更明显。', 'The lower back still aches; sitting makes it worse.'],
};

/** 各条尾巴活多久。 */
const TTL = {
  'late-night': 14 * 3600 * 1000,
  overwork: 12 * 3600 * 1000,
  chill: 3 * 24 * 3600 * 1000,
  'period-after': 2 * 24 * 3600 * 1000,
};

/** 现在身上还有哪几条尾巴。 */
export function activeAftereffects(s: SomaState, now: number) {
  return (Array.isArray(s.aftereffects) ? s.aftereffects : []).filter((a) => a.until > now);
}

/** 有没有某条尾巴在。 */
export function hasAftereffect(s: SomaState, key: string, now: number): boolean {
  return activeAftereffects(s, now).some((a) => a.key === key);
}

/** 加一条（同一条不重复）。 */
export function addAftereffect(s: SomaState, key: string, now: number, until?: number): void {
  if (hasAftereffect(s, key, now)) return;
  const ttl = TTL[key as keyof typeof TTL] ?? 12 * 3600 * 1000;
  s.aftereffects = [...(Array.isArray(s.aftereffects) ? s.aftereffects : []), { key, at: now, until: until ?? now + ttl }];
}

/**
 * 每拍：生成 + 清理。
 * 在 tick 里、syncCycle 之后调用（那时 cycle.phase 是新的）。
 */
export function syncAftereffects(s: SomaState, now: number): void {
  // 先清过期的
  s.aftereffects = activeAftereffects(s, now);

  const hour = new Date(now).getHours();

  // 熬夜：凌晨 0–5 点还醒着，腺苷很高
  if (hour >= 0 && hour < 5 && s.hormones.adenosine > 0.8) {
    if (!hasAftereffect(s, 'late-night', now)) {
      const noon = new Date(now);
      noon.setHours(12, 0, 0, 0);
      const until = noon.getTime() > now ? noon.getTime() : now + TTL['late-night'];
      addAftereffect(s, 'late-night', now, until);
    }
  }

  // 经期刚结束：上一拍是经期，这一拍不是
  // 周期设定关掉时不生成（砚 12-13：不能关掉周期还留一条经期尾巴）
  const prev = s.meta.lastPhase || '';
  if (s.cycle.enabled !== false && prev === 'menstrual' && s.cycle.phase !== 'menstrual') {
    addAftereffect(s, 'period-after', now);
  }

  // 着凉：两小时内受冷两次以上
  const cutoff = now - 2 * 3600 * 1000;
  s.coldHitAt = (Array.isArray(s.coldHitAt) ? s.coldHitAt : []).filter((t) => t > cutoff);
  if (s.coldHitAt.length >= 2) {
    addAftereffect(s, 'chill', now);
  }

  // 记下这一拍的阶段，供下一拍比较
  s.meta.lastPhase = s.cycle.phase;
}

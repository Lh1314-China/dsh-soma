/** 夹到 [lo, hi]。 */
export function clamp(x: number, lo = 0, hi = 1): number {
  if (Number.isNaN(x) || !Number.isFinite(x)) return lo;
  return x < lo ? lo : x > hi ? hi : x;
}

/** 夹到 [-1, 1]。 */
export function clampSigned(x: number): number {
  return clamp(x, -1, 1);
}

/** 线性插值。 */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t);
}

/**
 * 指数趋近：当前值在 halfLife 小时内走完一半到目标。
 * 这是所有「会自己退」的量的统一写法。
 */
export function approach(current: number, target: number, hours: number, halfLife: number): number {
  if (halfLife <= 0) return target;
  const k = 1 - Math.pow(0.5, hours / halfLife);
  return current + (target - current) * k;
}

/**
 * 半衰：# 小时里的残留比例。
 * decay(0.8, 6, 45/60) → 0.8 * 0.5^(6/0.75)
 */
export function decay(value: number, hours: number, halfLife: number): number {
  if (hours <= 0) return value;
  return value * Math.pow(0.5, hours / halfLife);
}

/** 可复现的伪随机 [0,1)。 */
export function seededRandom(seed: number): () => number {
  let s = (seed | 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 100000) / 100000;
  };
}

/** 平滑阶跃：x 在 [a,b] 内从 0 升到 1。 */
export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a || 1));
  return t * t * (3 - 2 * t);
}

/** 小时差。 */
export function hoursBetween(a: number, b: number): number {
  return Math.max(0, (b - a) / 3600000);
}

/** UTC 小时（0~23）。 */
export function hourOf(at: number): number {
  return new Date(at).getHours();
}

/** 夜间程度 0~1：23:00–07:00 为 1，白天为 0，边缘平滑。 */
export function nightness(at: number): number {
  const h = hourOf(at);
  if (h >= 23 || h < 7) return 1;
  if (h >= 21 && h < 23) return (h - 21) / 2;
  if (h >= 7 && h < 9) return 1 - (h - 7) / 2;
  return 0;
}

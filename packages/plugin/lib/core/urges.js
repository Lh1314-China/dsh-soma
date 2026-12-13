/** 一天最多催几次（每类）。身体会催，但不该唠叨。 */
export const URGE_DAILY_MAX = 3;
/**
 * 越界规则：线 + 持续多久才开口。
 *
 * 顺序就是优先级：越在前面越急。渲染时只取最急的一条。
 */
export const URGE_RULES = [
    { key: 'pain', over: (s) => s.body.pain > 0.6, holdMin: 30 },
    { key: 'thirst', over: (s) => s.body.thirst > 0.85, holdMin: 20 },
    { key: 'hunger', over: (s) => s.body.ghrelin > 0.85, holdMin: 40 },
    { key: 'sleep', over: (s) => s.hormones.adenosine > 0.85, holdMin: 30 },
    { key: 'fatigue', over: (s) => s.body.fatigue > 0.9, holdMin: 60 },
];
function dayKey(now) {
    const d = new Date(now);
    return d.getFullYear() + '-'
        + String(d.getMonth() + 1).padStart(2, '0') + '-'
        + String(d.getDate()).padStart(2, '0');
}
/** 事件解决了（喝了、吃了、睡了、泡了）→ 清掉对应的催。 */
export function clearUrge(s, key) {
    if (!Array.isArray(s.urges))
        return;
    s.urges = s.urges.filter((u) => u.key !== key);
}
/**
 * 每拍同步：越界够久 → 生成一条；不越界 → 清掉。
 *
 * 生成后 at > 0，不会重复生成 —— 直到越界解除（被清掉）再越界。
 * 这就是「解决前不重复催」。
 *
 * 日计数存在 urgeLog 里：urge 被解决时删掉，但「今天已经催过几次」不能跟着丢。
 */
export function syncUrges(s, now, enabled = true) {
    if (!enabled) {
        s.urges = [];
        return;
    }
    const day = dayKey(now);
    if (!s.urgeLog || s.urgeLog.day !== day) {
        s.urgeLog = { day, byKey: {} };
    }
    const log = s.urgeLog;
    const list = Array.isArray(s.urges) ? s.urges : [];
    const next = [];
    for (const rule of URGE_RULES) {
        if (!rule.over(s))
            continue; // 不越界：这条不保留
        let u = list.find((x) => x.key === rule.key);
        if (!u) {
            // 刚越界：开始计时，还没到开口的门槛
            next.push({ key: rule.key, since: now, at: 0, count: 0, day });
            continue;
        }
        // 跨天：计时重新来（新的一天从今天算起）
        if (u.day !== day) {
            u.day = day;
            u.since = now;
            u.at = 0;
        }
        const heldMin = (now - u.since) / 60000;
        const used = log.byKey[rule.key] || 0;
        if (u.at === 0 && heldMin >= rule.holdMin && used < URGE_DAILY_MAX) {
            u.at = now;
            u.count = used + 1;
            log.byKey[rule.key] = used + 1;
        }
        next.push(u);
    }
    s.urges = next;
}

import { clamp, seededRandom } from './util.js';
export const SCHEMA_VERSION = 1;
/** 五阶段默认值表：雌激素 / 孕酮 / 痛经。 */
export const PHASE_TABLE = {
    menstrual: { est: 0.18, pro: 0.1, cramps: 0.55 },
    follicular: { est: 0.5, pro: 0.1, cramps: 0 },
    ovulation: { est: 0.86, pro: 0.26, cramps: 0 },
    luteal: { est: 0.62, pro: 0.5, cramps: 0 },
    premenstrual: { est: 0.38, pro: 0.55, cramps: 0.05 },
};
/**
 * 周期锚点：默认 auto。
 * auto 的含义是「今天是周期第几天」由创建时间反推 —— 创建那一刻落在周期第 1 天。
 * 也可以显式给 day（1~28），把它当作「本次周期第几天」。
 */
export function resolveAnchorDay(opts, now) {
    if (typeof opts.cycleAnchorDay === 'number') {
        return clamp(Math.round(opts.cycleAnchorDay), 1, 28);
    }
    // auto：用创建时间的「日」当作锚点日，避免一开始就跳到一个突兀的阶段。
    return clamp(new Date(now).getDate(), 1, 28);
}
export function defaultCycle(opts, now) {
    const len = clamp(Math.round(opts.cycleLength ?? 28), 21, 35);
    const anchor = resolveAnchorDay(opts, now);
    const today = new Date(now).getDate();
    let day = ((today - anchor + len) % len) + 1;
    if (!Number.isFinite(day) || day < 1)
        day = 1;
    const phase = phaseForDay(day, len, clamp(Math.round(opts.periodDays ?? 5), 3, 7));
    const t = PHASE_TABLE[phase];
    return { day, len, phase, cramps: t.cramps, enabled: true };
}
/** 按「第几天 / 周期长 / 经期长」推阶段。 */
export function phaseForDay(day, len, periodDays) {
    const ovulationStart = Math.round(len * 0.46);
    const ovulationEnd = Math.round(len * 0.54);
    const lutealEnd = Math.round(len * 0.82);
    if (day <= periodDays)
        return 'menstrual';
    if (day < ovulationStart)
        return 'follicular';
    if (day <= ovulationEnd)
        return 'ovulation';
    if (day <= lutealEnd)
        return 'luteal';
    return 'premenstrual';
}
export function defaultState(opts = {}) {
    const now = opts.now ?? Date.now();
    const rnd = seededRandom(opts.seed ?? 1);
    const jitter = (v, amt = 0.04) => clamp(v + (rnd() - 0.5) * 2 * amt);
    const cycle = defaultCycle(opts, now);
    const table = PHASE_TABLE[cycle.phase];
    return {
        meta: {
            schemaVersion: opts.schemaVersion ?? SCHEMA_VERSION,
            createdAt: now,
            lastTickAt: now,
            anchorDay: resolveAnchorDay(opts, now),
        },
        hormones: {
            estrogen: jitter(table.est),
            progesterone: jitter(table.pro),
            prolactin: jitter(0.12),
            dopamine: jitter(0.5),
            serotonin: jitter(0.6),
            noradrenaline: jitter(0.45),
            adrenaline: jitter(0.08),
            cortisol: jitter(0.22),
            oxytocin: jitter(0.42),
            endorphin: jitter(0.45),
            vasopressin: jitter(0.4),
            acetylcholine: jitter(0.6),
            melatonin: 0.1,
            adenosine: 0.12,
        },
        body: {
            glucose: 0.62,
            insulin: 0.1,
            ghrelin: 0.45,
            thirst: 0.3,
            osmolality: 0.28,
            coreTemp: 36.5,
            pain: 0,
            cytokines: 0,
            fatigue: 0.2,
        },
        cycle,
        desire: {
            libido: 0.15,
            arousal: 0,
            heat: 0,
            wantTouch: 0,
            touchGapH: 0,
            touchHabit: 0.1,
            touchUrgeBoost: 0,
        },
        affect: {
            valence: 0.1,
            arousal: 0.35,
            tags: [],
            level: '平淡',
        },
        mood: {
            charge: 0,
            density: 0,
            lastMessageAt: 0,
            loneliness: 0,
            unanswered: 0,
        },
        bond: {
            affinity: 50,
            intimacy: 0.15,
            trust: 0.3,
            attachment: 0.2,
        },
        senses: [],
        lastTouch: null,
        urges: [],
        urgesEnabled: true,
        urgeLog: { day: '', byKey: {} },
        aftereffects: [],
        coldHitAt: [],
        activity: { lastWakeAt: 0, streak: 0 },
        mind: { valence: 0, arousal: 0.3, at: 0 },
        attached: true,
        lastClimaxAt: 0,
        climaxN: 0,
    };
}
/** 把外部 JSON 归一化成合法状态（缺字段补默认、越界夹回）。 */
export function normalizeState(raw, opts = {}) {
    const base = defaultState({ ...opts, now: opts.now ?? Date.now() });
    if (!raw || typeof raw !== 'object')
        return base;
    const out = JSON.parse(JSON.stringify(base));
    if (raw.meta) {
        out.meta.schemaVersion = raw.meta.schemaVersion ?? base.meta.schemaVersion;
        out.meta.createdAt = raw.meta.createdAt ?? base.meta.createdAt;
        out.meta.lastTickAt = raw.meta.lastTickAt ?? base.meta.lastTickAt;
    }
    if (raw.hormones)
        for (const k of Object.keys(out.hormones)) {
            if (typeof raw.hormones[k] === 'number')
                out.hormones[k] = clamp(raw.hormones[k]);
        }
    if (raw.body)
        for (const k of Object.keys(out.body)) {
            if (typeof raw.body[k] !== 'number')
                continue;
            out.body[k] = k === 'coreTemp'
                ? clamp(raw.body[k], 34, 42)
                : clamp(raw.body[k]);
        }
    if (raw.cycle) {
        out.cycle.day = clamp(Math.round(raw.cycle.day ?? out.cycle.day), 1, 60);
        out.cycle.len = clamp(Math.round(raw.cycle.len ?? out.cycle.len), 21, 35);
        out.cycle.phase = raw.cycle.phase ?? out.cycle.phase;
        out.cycle.cramps = clamp(raw.cycle.cramps ?? out.cycle.cramps);
        // 缺字段 = 默认开（老存档不该突然没有周期）
        out.cycle.enabled = raw.cycle.enabled !== false;
    }
    if (raw.desire)
        for (const k of Object.keys(out.desire)) {
            if (typeof raw.desire[k] === 'number')
                out.desire[k] = clamp(raw.desire[k], 0, k === 'touchGapH' ? 10000 : 1);
        }
    if (raw.affect) {
        out.affect.valence = clamp(raw.affect.valence ?? out.affect.valence, -1, 1);
        out.affect.arousal = clamp(raw.affect.arousal ?? out.affect.arousal);
        out.affect.tags = Array.isArray(raw.affect.tags) ? raw.affect.tags.slice(0, 8) : [];
        out.affect.level = typeof raw.affect.level === 'string' ? raw.affect.level : out.affect.level;
    }
    if (raw.mood) {
        out.mood.charge = Math.max(0, Number(raw.mood.charge) || 0);
        out.mood.density = clamp(raw.mood.density ?? 0);
        out.mood.lastMessageAt = Number(raw.mood.lastMessageAt) || 0;
        out.mood.loneliness = clamp(raw.mood.loneliness ?? 0);
        out.mood.unanswered = clamp(raw.mood.unanswered ?? 0);
    }
    if (raw.bond) {
        out.bond.affinity = clamp(raw.bond.affinity ?? out.bond.affinity, 0, 100);
        out.bond.intimacy = clamp(raw.bond.intimacy ?? out.bond.intimacy);
        out.bond.trust = clamp(raw.bond.trust ?? out.bond.trust);
        out.bond.attachment = clamp(raw.bond.attachment ?? out.bond.attachment);
    }
    // 感觉印记：旧存档没有这个字段 → 空数组，不报错
    out.senses = Array.isArray(raw.senses)
        ? raw.senses
            .filter((x) => x && typeof x.at === 'number')
            .slice(-6)
            .map((x) => ({
            ch: typeof x.ch === 'string' ? x.ch.slice(0, 12) : 'touch',
            q: typeof x.q === 'string' ? x.q.slice(0, 60) : '',
            where: typeof x.where === 'string' ? x.where.slice(0, 20) : '',
            strength: clamp(Number(x.strength) || 0),
            at: Number(x.at) || 0,
        }))
        : [];
    // 触感记忆：形状不对就当没有，不拿半个对象去渲染
    out.lastTouch = raw.lastTouch && typeof raw.lastTouch === 'object'
        ? {
            kind: String(raw.lastTouch.kind || 'touch').slice(0, 20),
            where: String(raw.lastTouch.where || '').slice(0, 20),
            warm: typeof raw.lastTouch.warm === 'number' ? clamp(raw.lastTouch.warm) : null,
            durMin: Math.max(0, Number(raw.lastTouch.durMin) || 0),
            at: Number(raw.lastTouch.at) || 0,
        }
        : null;
    // 身体的「催」：形状不对就丢，不拿半个对象去渲染
    out.urges = Array.isArray(raw.urges)
        ? raw.urges
            .filter((x) => x && typeof x.key === 'string' && typeof x.since === 'number')
            .slice(0, 8)
            .map((x) => ({
            key: String(x.key).slice(0, 12),
            since: Number(x.since) || 0,
            at: Number(x.at) || 0,
            count: Math.max(0, Number(x.count) || 0),
            day: typeof x.day === 'string' ? x.day.slice(0, 10) : '',
        }))
        : [];
    // 日计数：解决时 urge 会被删，计数必须单独活下来
    out.urgesEnabled = raw.urgesEnabled !== false;
    out.urgeLog = raw.urgeLog && typeof raw.urgeLog === 'object'
        ? {
            day: typeof raw.urgeLog.day === 'string' ? raw.urgeLog.day.slice(0, 10) : '',
            byKey: raw.urgeLog.byKey && typeof raw.urgeLog.byKey === 'object'
                ? { ...raw.urgeLog.byKey }
                : {},
        }
        : { day: '', byKey: {} };
    // 事件的尾巴：形状不对就丢
    out.aftereffects = Array.isArray(raw.aftereffects)
        ? raw.aftereffects
            .filter((x) => x && typeof x.key === 'string' && typeof x.until === 'number')
            .slice(0, 6)
            .map((x) => ({
            key: String(x.key).slice(0, 20),
            at: Number(x.at) || 0,
            until: Number(x.until) || 0,
        }))
        : [];
    // 受冷记录：只留数字时间戳
    out.coldHitAt = Array.isArray(raw.coldHitAt)
        ? raw.coldHitAt.filter((x) => typeof x === 'number').slice(-12)
        : [];
    // 上一拍的周期阶段（识别「经期刚结束」）
    out.meta.lastPhase = raw.meta && typeof raw.meta.lastPhase === 'string' ? raw.meta.lastPhase : '';
    // 活动脉冲 / 我的情绪
    out.activity = {
        lastWakeAt: Number(raw.activity && raw.activity.lastWakeAt) || 0,
        streak: Math.max(0, Number(raw.activity && raw.activity.streak) || 0),
    };
    out.mind = {
        valence: clamp(Number(raw.mind && raw.mind.valence) || 0, -1, 1),
        arousal: clamp(Number(raw.mind && raw.mind.arousal) || 0.3),
        at: Number(raw.mind && raw.mind.at) || 0,
    };
    // 缺字段 = 默认接上（老存档不该变成「卸下」）
    out.attached = raw.attached !== false;
    out.lastClimaxAt = Number(raw.lastClimaxAt) || 0;
    out.climaxN = Math.max(0, Number(raw.climaxN) || 0);
    return out;
}

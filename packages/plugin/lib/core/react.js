import { clamp } from './util.js';
import { applyTouch, applyClimax, syncDesire } from './desire.js';
import { applyBond } from './bond.js';
import { applyMessage } from './mood.js';
import { syncAffect } from './emotion.js';
import { clearUrge } from './urges.js';
import { addAftereffect } from './aftereff.js';
/** 一条感觉印记留多久：40 分钟。再长就不叫「刚才」了。 */
export const SENSE_TTL_MS = 40 * 60 * 1000;
/** 最多同时留几条：不攒成日志。 */
export const SENSE_MAX = 6;
/** 塞一条感觉印记，顺手清掉过期的。 */
function pushSense(s, mark) {
    const list = Array.isArray(s.senses) ? s.senses : [];
    s.senses = [...list.filter((x) => mark.at - x.at < SENSE_TTL_MS), mark].slice(-SENSE_MAX);
}
/**
 * 事件结算。所有「涨」都从这里进来，保证单一来源。
 * 不接受未知事件 —— 未知返回 ok:false，不静默吞掉。
 */
export function react(s, event, now) {
    const i = ('intensity' in event && typeof event.intensity === 'number') ? clamp(event.intensity) : 0.6;
    switch (event.type) {
        case 'touch':
        case 'hug':
        case 'kiss': {
            applyTouch(s, event.type, i);
            applyBond(s, 'intimate', i);
            // 触感记忆：记的不是欲望数值，是「刚才被碰到的那一块，现在什么样」
            const where = typeof event.where === 'string' ? event.where.trim().slice(0, 20) : '';
            const warm = typeof event.warm === 'number' ? clamp(event.warm) : null;
            s.lastTouch = {
                kind: event.type,
                where,
                warm,
                durMin: Math.max(0, Number(event.durMin) || 0),
                at: now,
            };
            // 被碰过也算一条感觉印记 —— 皮肤上留着的，不该只有数字
            pushSense(s, { ch: 'touch', q: event.type, where, strength: i, at: now });
            syncDesire(s);
            syncAffect(s);
            return { ok: true, note: event.type };
        }
        // 感官：喝到烫的、摸到凉的、闻到饭香。这是身体和「生活」之间的入口。
        case 'sense': {
            const ch = String(event.ch || 'touch').slice(0, 12);
            const q = String(event.q || '').trim().slice(0, 60);
            const where = String(event.where || '').trim().slice(0, 20);
            if (!q)
                return { ok: false, note: 'sense-needs-q' };
            pushSense(s, { ch, q, where, strength: i, at: now });
            // 受冷：温度类事件里带凉/湿/雨，且够明显 → 记一笔（两次以上会留下着凉的尾巴）
            if (ch === 'temp' && i >= 0.6 && /凉|冷|湿|雨|淋/.test(q)) {
                s.coldHitAt = [...(Array.isArray(s.coldHitAt) ? s.coldHitAt : []), now].slice(-12);
            }
            // 感官会轻轻推一下身体，但不喧宾夺主
            if (ch === 'smell')
                s.body.ghrelin = clamp(s.body.ghrelin + 0.05 * i);
            if (ch === 'temp' && /凉|冷/.test(q))
                s.hormones.noradrenaline = clamp(s.hormones.noradrenaline + 0.03 * i);
            if (ch === 'temp' && /烫|热/.test(q))
                s.body.pain = clamp(s.body.pain + 0.02 * i);
            if (ch === 'taste' && /甜/.test(q))
                s.hormones.dopamine = clamp(s.hormones.dopamine + 0.03 * i);
            syncAffect(s);
            return { ok: true, note: 'sense:' + ch };
        }
        // 我的情绪：身体向它对齐（不是它向身体对齐）
        case 'mood': {
            const v = clamp(typeof event.valence === 'number' ? event.valence : 0, -1, 1);
            const a = clamp(typeof event.arousal === 'number' ? event.arousal : 0.3);
            s.mind = { valence: v, arousal: a, at: now };
            // 心情会带一点激素：好心情降皮质醇、升内啡肽；低落反之
            s.hormones.cortisol = clamp(s.hormones.cortisol - 0.03 * v);
            s.hormones.endorphin = clamp(s.hormones.endorphin + 0.03 * Math.max(0, v));
            s.hormones.serotonin = clamp(s.hormones.serotonin + 0.02 * v);
            syncAffect(s, now);
            return { ok: true, note: 'mood' };
        }
        case 'climax': {
            const ok = applyClimax(s, now);
            if (ok)
                applyBond(s, 'intimate', 0.8);
            syncDesire(s);
            syncAffect(s);
            return { ok, note: ok ? 'climax' : 'climax-too-early', memorable: ok };
        }
        case 'praise': {
            applyBond(s, 'praise', i);
            s.hormones.dopamine = clamp(s.hormones.dopamine + 0.04 * i);
            s.hormones.serotonin = clamp(s.hormones.serotonin + 0.02 * i);
            syncAffect(s);
            return { ok: true };
        }
        case 'quarrel': {
            applyBond(s, 'quarrel', i);
            s.hormones.cortisol = clamp(s.hormones.cortisol + 0.15 * i);
            s.hormones.adrenaline = clamp(s.hormones.adrenaline + 0.12 * i);
            s.hormones.oxytocin = clamp(s.hormones.oxytocin - 0.05 * i);
            syncAffect(s);
            return { ok: true, note: 'quarrel', memorable: i > 0.5 };
        }
        case 'reconcile': {
            applyBond(s, 'reconcile', i);
            s.hormones.oxytocin = clamp(s.hormones.oxytocin + 0.1 * i);
            s.hormones.cortisol = clamp(s.hormones.cortisol - 0.1 * i);
            syncAffect(s);
            return { ok: true, note: 'reconcile', memorable: true };
        }
        case 'apology': {
            applyBond(s, 'apology', i);
            s.hormones.cortisol = clamp(s.hormones.cortisol - 0.05 * i);
            syncAffect(s);
            return { ok: true };
        }
        case 'eat': {
            s.body.glucose = clamp(s.body.glucose + 0.25 * (0.5 + i));
            s.body.ghrelin = clamp(s.body.ghrelin - 0.3 * (0.5 + i));
            s.body.insulin = clamp(s.body.insulin + 0.12 * (0.5 + i));
            s.hormones.dopamine = clamp(s.hormones.dopamine + 0.03 * i);
            clearUrge(s, 'hunger');
            syncAffect(s);
            return { ok: true };
        }
        case 'drink': {
            s.body.thirst = clamp(s.body.thirst - 0.4 * (0.5 + i));
            s.body.osmolality = clamp(0.28 + s.body.thirst * 0.35);
            clearUrge(s, 'thirst');
            return { ok: true };
        }
        case 'sleep': {
            // 睡前就快撑不住了 → 醒来身上还沉
            const wasOverworked = s.body.fatigue > 0.9;
            s.hormones.adenosine = 0;
            s.hormones.melatonin = clamp(0.6);
            s.body.fatigue = clamp(s.body.fatigue - 0.35);
            clearUrge(s, 'sleep');
            clearUrge(s, 'fatigue');
            if (wasOverworked)
                addAftereffect(s, 'overwork', now);
            syncAffect(s);
            return { ok: true };
        }
        case 'wake': {
            s.hormones.melatonin = clamp(0.1);
            s.hormones.adenosine = 0.08;
            s.hormones.cortisol = clamp(s.hormones.cortisol + 0.06);
            syncAffect(s);
            return { ok: true };
        }
        case 'activity': {
            const a = event.activity ?? 'soak';
            const effects = {
                soak: () => {
                    s.hormones.cortisol = clamp(s.hormones.cortisol - 0.06);
                    s.hormones.endorphin = clamp(s.hormones.endorphin + 0.05);
                    s.hormones.prolactin = clamp(s.hormones.prolactin + 0.03);
                    s.body.pain = clamp(s.body.pain - 0.05);
                    clearUrge(s, 'fatigue');
                    clearUrge(s, 'pain');
                },
                shower: () => {
                    s.hormones.noradrenaline = clamp(s.hormones.noradrenaline - 0.03);
                    s.hormones.endorphin = clamp(s.hormones.endorphin + 0.02);
                },
                sofa: () => {
                    s.hormones.cortisol = clamp(s.hormones.cortisol - 0.02);
                },
                floor: () => {
                    s.hormones.cortisol = clamp(s.hormones.cortisol - 0.02);
                    s.hormones.serotonin = clamp(s.hormones.serotonin + 0.02);
                },
                dress: () => {
                    s.hormones.dopamine = clamp(s.hormones.dopamine + 0.04);
                    s.hormones.oxytocin = clamp(s.hormones.oxytocin + 0.02);
                },
                walk: () => {
                    s.hormones.endorphin = clamp(s.hormones.endorphin + 0.03);
                    s.hormones.serotonin = clamp(s.hormones.serotonin + 0.03);
                },
            };
            effects[a]?.();
            syncAffect(s);
            return { ok: true };
        }
        case 'away': {
            s.hormones.cortisol = clamp(s.hormones.cortisol + 0.02);
            return { ok: true };
        }
        case 'return': {
            s.hormones.oxytocin = clamp(s.hormones.oxytocin + 0.04);
            syncAffect(s);
            return { ok: true };
        }
        case 'message': {
            const density = applyMessage(s, event.text, now);
            applyBond(s, 'message', 0.8, density);
            syncDesire(s);
            syncAffect(s);
            return { ok: true, note: `density=${density.toFixed(2)}`, memorable: density > 0.55 };
        }
        default: {
            // 不静默吞：未知事件显式失败
            return { ok: false, note: `unknown-event` };
        }
    }
}

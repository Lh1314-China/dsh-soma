import { clamp } from './util.js';
import { applyTouch, applyClimax, syncDesire } from './desire.js';
import { applyBond } from './bond.js';
import { applyMessage } from './mood.js';
import { syncAffect } from './emotion.js';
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
            syncDesire(s);
            syncAffect(s);
            return { ok: true, note: event.type };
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
            syncAffect(s);
            return { ok: true };
        }
        case 'drink': {
            s.body.thirst = clamp(s.body.thirst - 0.4 * (0.5 + i));
            s.body.osmolality = clamp(0.28 + s.body.thirst * 0.35);
            return { ok: true };
        }
        case 'sleep': {
            s.hormones.adenosine = 0;
            s.hormones.melatonin = clamp(0.6);
            s.body.fatigue = clamp(s.body.fatigue - 0.35);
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

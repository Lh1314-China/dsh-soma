import { defaultState, normalizeState } from './state.js';
import { tick as driftTick } from './drift.js';
import { react as reactEvent } from './react.js';
import { render, renderBrief, renderNumbers } from './render.js';
import { shouldRemember, buildEntry, InMemoryAdapter, isEngineering } from './memory.js';
export * from './types.js';
export * from './util.js';
export { defaultState, normalizeState, PHASE_TABLE, phaseForDay } from './state.js';
export { computeLibido, computeWantTouch, LIBIDO_LINE, WANT_TOUCH_LINE, HEAT_HALF, } from './desire.js';
export { computeEmotionTags, AFFECT_WORDS } from './emotion.js';
export { computeDensity, CHARGE_HALF } from './mood.js';
export { syncUrges, clearUrge, URGE_RULES, URGE_DAILY_MAX } from './urges.js';
export { syncAftereffects, activeAftereffects, hasAftereffect, addAftereffect, AFT_TEXT } from './aftereff.js';
export { explain, renderScene } from './explain.js';
export { render, renderBrief, renderNumbers } from './render.js';
export { shouldRemember, buildEntry, isEngineering, InMemoryAdapter } from './memory.js';
/**
 * Soma —— 一个 agent 的身体感。
 *
 * 用法：
 *   const soma = new Soma();
 *   soma.react({ type: 'hug', intensity: 0.7 });
 *   soma.tick();
 *   soma.render();
 */
export class Soma {
    state;
    memory;
    autoRemember;
    constructor(opts = {}) {
        this.state = opts.state ? normalizeState(opts.state, opts) : defaultState(opts);
        this.memory = opts.memory;
        this.autoRemember = opts.autoRemember ?? false;
    }
    /** 时间推进：把上次到现在之间该退的退掉。 */
    tick(now = Date.now()) {
        return driftTick(this.state, now);
    }
    /** 事件结算。 */
    react(event, now = Date.now()) {
        // 卸下 = 冻结：连事件也不结算，否则 praise/房间消息会把三小时空档补算掉
        if (this.state.attached === false) {
            return { ok: false, note: 'detached' };
        }
        this.tick(now);
        const result = reactEvent(this.state, event, now);
        if (this.autoRemember && result.memorable && event.type === 'message') {
            void this.remember(event.text);
        }
        return result;
    }
    /** 状态 → 一段话。 */
    render(opts = {}) {
        return render(this.state, opts);
    }
    /** 一行摘要。 */
    brief(lang = 'zh') {
        return renderBrief(this.state, lang);
    }
    /** 数值视图（给页面）。 */
    numbers() {
        return renderNumbers(this.state);
    }
    /** 挂记忆适配器。 */
    attachMemory(adapter) {
        this.memory = adapter;
    }
    /** 记忆一条情感片段（先过滤工程内容）。 */
    async remember(text, kind = 'moment') {
        if (!this.memory?.write || !shouldRemember(text))
            return null;
        const entry = buildEntry(text, kind, {
            valence: this.state.affect.valence,
            arousal: this.state.affect.arousal,
            phase: this.state.cycle.phase,
            libido: this.state.desire.libido,
            heat: this.state.desire.heat,
            tags: this.state.affect.tags,
        });
        await this.memory.write(entry);
        return entry;
    }
    /** 最近心事。 */
    async recentMoments(n = 5) {
        if (!this.memory?.recent)
            return [];
        return this.memory.recent(n);
    }
    /** 搜往事。 */
    async recall(q) {
        if (!this.memory?.search)
            return [];
        return this.memory.search(q);
    }
    /** 快照（可存盘）。 */
    snapshot() {
        return JSON.parse(JSON.stringify(this.state));
    }
    /** 从快照恢复。 */
    static fromJSON(raw, opts = {}) {
        return new Soma({ ...opts, state: raw });
    }
}
export { InMemoryAdapter as defaultMemoryAdapter };

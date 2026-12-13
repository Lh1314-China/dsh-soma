import type {
  SomaState,
  SomaOptions,
  SomaEvent,
  RenderOptions,
  MemoryAdapter,
  AffectionEntry,
  MemoryHit,
  MemoryQuery,
} from './types.ts';
import { defaultState, normalizeState } from './state.ts';
import { tick as driftTick } from './drift.ts';
import { react as reactEvent, type ReactResult } from './react.ts';
import { render, renderBrief, renderNumbers } from './render.ts';
import { shouldRemember, buildEntry, InMemoryAdapter, isEngineering } from './memory.ts';

export * from './types.ts';
export * from './util.ts';
export { defaultState, normalizeState, PHASE_TABLE, phaseForDay } from './state.ts';
export {
  computeLibido,
  computeWantTouch,
  LIBIDO_LINE,
  WANT_TOUCH_LINE,
  HEAT_HALF,
} from './desire.ts';
export { computeEmotionTags, AFFECT_WORDS } from './emotion.ts';
export { computeDensity, CHARGE_HALF } from './mood.ts';
export { syncUrges, clearUrge, URGE_RULES, URGE_DAILY_MAX } from './urges.ts';
export { syncAftereffects, activeAftereffects, hasAftereffect, addAftereffect, AFT_TEXT } from './aftereff.ts';
export { explain, renderScene } from './explain.ts';
export { render, renderBrief, renderNumbers } from './render.ts';
export { shouldRemember, buildEntry, isEngineering, InMemoryAdapter } from './memory.ts';
export type { ReactResult } from './react.ts';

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
  state: SomaState;
  memory?: MemoryAdapter;
  private autoRemember: boolean;

  constructor(opts: SomaOptions & { state?: Partial<SomaState>; memory?: MemoryAdapter; autoRemember?: boolean } = {}) {
    this.state = opts.state ? normalizeState(opts.state, opts) : defaultState(opts);
    this.memory = opts.memory;
    this.autoRemember = opts.autoRemember ?? false;
  }

  /** 时间推进：把上次到现在之间该退的退掉。 */
  tick(now: number = Date.now()): number {
    return driftTick(this.state, now);
  }

  /** 事件结算。 */
  react(event: SomaEvent, now: number = Date.now()): ReactResult {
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
  render(opts: RenderOptions = {}): string {
    return render(this.state, opts);
  }

  /** 一行摘要。 */
  brief(lang: 'zh' | 'en' = 'zh'): string {
    return renderBrief(this.state, lang);
  }

  /** 数值视图（给页面）。 */
  numbers() {
    return renderNumbers(this.state);
  }

  /** 挂记忆适配器。 */
  attachMemory(adapter: MemoryAdapter): void {
    this.memory = adapter;
  }

  /** 记忆一条情感片段（先过滤工程内容）。 */
  async remember(text: string, kind: AffectionEntry['kind'] = 'moment'): Promise<MemoryHit | null> {
    if (!this.memory?.write || !shouldRemember(text)) return null;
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
  async recentMoments(n = 5): Promise<AffectionEntry[]> {
    if (!this.memory?.recent) return [];
    return this.memory.recent(n);
  }

  /** 搜往事。 */
  async recall(q: MemoryQuery): Promise<MemoryHit[]> {
    if (!this.memory?.search) return [];
    return this.memory.search(q);
  }

  /** 快照（可存盘）。 */
  snapshot(): SomaState {
    return JSON.parse(JSON.stringify(this.state));
  }

  /** 从快照恢复。 */
  static fromJSON(raw: Partial<SomaState>, opts: SomaOptions = {}): Soma {
    return new Soma({ ...opts, state: raw });
  }
}

export { InMemoryAdapter as defaultMemoryAdapter };

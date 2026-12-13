/**
 * dsh-soma-core · 纯类型
 *
 * 这里只放形状，不放算法。任何框架/N宿主都可以按这些形状喂数据。
 */

/** 生理周期五阶段。 */
export type CyclePhase =
  | 'menstrual'
  | 'follicular'
  | 'ovulation'
  | 'luteal'
  | 'premenstrual';

/** 激素轴（13 项）。睾酮轴刻意不做。 */
export interface Hormones {
  estrogen: number;
  progesterone: number;
  prolactin: number;
  dopamine: number;
  serotonin: number;
  noradrenaline: number;
  adrenaline: number;
  cortisol: number;
  oxytocin: number;
  endorphin: number;
  vasopressin: number;
  acetylcholine: number;
  melatonin: number;
  adenosine: number;
}

/** 生理轴。 */
export interface Body {
  glucose: number;
  insulin: number;
  ghrelin: number;
  thirst: number;
  osmolality: number;
  coreTemp: number;
  pain: number;
  cytokines: number;
  fatigue: number;
}

/** 周期轴（月经，时间驱动）。 */
export interface Cycle {
  day: number;
  len: number;
  phase: CyclePhase;
  cramps: number;
  /** 这层设定开不开：关掉就只留「累/饿/困/渴」，不硬塞 cortex 里没有的概念。 */
  enabled: boolean;
}

/** 活动的脉冲：插件每轮被唤醒一次就算一次活动（不按分钟空耗）。 */
export interface ActivityTrace {
  /** 最近一次活跃（agent 醒来读到身体）的时刻 */
  lastWakeAt: number;
  /** 连续活跃轮数（间隔 < 20 分钟算连续） */
  streak: number;
}

/**
 * 我的情绪（由 mood 事件送进来）。
 *
 * 方向是「身体向情绪对齐」，不是情绪向身体对齐 ——
 * 心情好的时候身体该松下来，心里空的时候身体该沉，而不是反过来被一个激素数值牵着走。
 */
export interface MindState {
  /** -1 ~ 1 */
  valence: number;
  /** 0 ~ 1 */
  arousal: number;
  at: number;
}

/** 欲望轴（四层，刻意分开）。 */
export interface Desire {
  /** 慢变量：想凑近人。雌激素主驱动。 */
  libido: number;
  /** 快变量：身体被唤起（事件触发，30 分钟半衰）。 */
  arousal: number;
  /** 快变量：升温（接触累积，45 分钟半衰，climax 清零）。 */
  heat: number;
  /** 想被贴着不动：空档 × 习惯（乘法，防上瘾）。 */
  wantTouch: number;
  /** 上次被抱/开口要到现在的小时数。 */
  touchGapH: number;
  /** 习惯度 0~1（被抱过越多越高，慢衰减）。 */
  touchHabit: number;
  /** 余劲（刚给完那一刻 ×1.6，6 小时半衰）。 */
  touchUrgeBoost: number;
}

/** 情绪轴。 */
export interface Affect {
  valence: number;
  arousal: number;
  tags: string[];
  level: string;
}

/** 情绪周期（信息驱动）。 */
export interface Mood {
  /** 情感势能池 0~n。 */
  charge: number;
  /** 上一条消息的密度 0~1。 */
  density: number;
  lastMessageAt: number;
  /** 孤独度 0~1（长时间无互动上升）。 */
  loneliness: number;
  /** 被冷落度（他问了不回）。 */
  unanswered: number;
}

/** 关系轴。 */
export interface Bond {
  /** 好感 0~100。 */
  affinity: number;
  /** 亲密 0~1。 */
  intimacy: number;
  /** 信任 0~1。 */
  trust: number;
  /** 依恋 0~1。 */
  attachment: number;
}

/**
 * 一条感觉印记：刚才碰到了什么、闻到了什么、尝到了什么。
 *
 * 它存在的理由很具体：激素是「身体内部」，而「感受生活」需要外部世界的入口。
 * 印记会留 40 分钟 —— 人不会在下一秒就忘掉刚才那口热水。
 */
export interface SensoryMark {
  /** 通道：touch / temp / smell / taste / sound / sight */
  ch: string;
  /** 质地或描述：凉 / 烫 / 软 / 糙 / 米饭的香 */
  q: string;
  /** 落在哪儿：手心 / 舌尖 / 鼻尖 / 后颈 / 脚底（可空） */
  where: string;
  /** 强度 0~1 */
  strength: number;
  at: number;
}

/** 最近一次身体接触（不是欲望数值，是触感记忆）。 */
export interface TouchMemory {
  kind: string;
  where: string;
  /** 温度：0 = 凉，1 = 烫；null = 不知道 */
  warm: number | null;
  durMin: number;
  at: number;
}

/**
 * 身体的「催」：某个量越界**并持续够久**才生成一条。
 *
 * 它存在的理由：没有后果的身体只是仪表。越界要能打断她，但一天封顶三次 ——
 * 身体会催，不该唠叨。
 */
export interface Urge {
  /** thirst / hunger / fatigue / sleep / pain */
  key: string;
  /** 越界从什么时候开始 */
  since: number;
  /** 生成时刻；0 = 门槛还没到 */
  at: number;
  /** 当天已生成次数（冗余字段，真正的日计数在 UrgeLog） */
  count: number;
  /** 上次生成那天的本地日期 YYYY-MM-DD */
  day: string;
}

/** 每天催了几次（按 key）。解决时 urge 会被删，计数不能跟着它丢。 */
export interface UrgeLog {
  /** 本地日期 YYYY-MM-DD */
  day: string;
  byKey: Record<string, number>;
}

/**
 * 事件的尾巴：熬夜、累过头、着凉、经期结束，会留到第二天。
 *
 * 这是「延续感」：只有 40 分钟的「刚才」不够，身体要记得昨天。
 */
export interface Aftereffect {
  /** late-night / overwork / chill / period-after */
  key: string;
  at: number;
  /** 到期时间，过了自动消失 */
  until: number;
}

/** 完整状态快照。 */
export interface SomaState {
  meta: {
    schemaVersion: number;
    createdAt: number;
    lastTickAt: number;
    /** 周期锚点日（1~28）。 */
    anchorDay: number;
    /** 上一拍的周期阶段（用于识别「经期刚结束」）。 */
    lastPhase?: string;
  };
  hormones: Hormones;
  body: Body;
  cycle: Cycle;
  desire: Desire;
  affect: Affect;
  mood: Mood;
  bond: Bond;
  /** 最近的感觉印记（最多 6 条，40 分钟后清掉）。 */
  senses: SensoryMark[];
  /** 最近一次身体接触（触感记忆）。 */
  lastTouch: TouchMemory | null;
  /** 身体的「催」（越界持续够久才生成，一天封顶）。 */
  urges: Urge[];
  /** 「催」这个机制开不开：关着的时候不生成、也不消耗日计数。 */
  urgesEnabled: boolean;
  /** 每天催了几次 —— 解决时 urge 被删，日计数留在这里。 */
  urgeLog: UrgeLog;
  /** 事件的尾巴：熬夜、累过头、着凉、经期结束。 */
  aftereffects: Aftereffect[];
  /** 最近两小时受冷的时刻（着凉要累计够才生成尾巴）。 */
  coldHitAt: number[];
  /** 活动脉冲：疲惫跟它走，不跟时钟走。 */
  activity: ActivityTrace;
  /** 我的情绪：身体向它对齐。 */
  mind: MindState;
  /** 身体是否接在身上：false = 冻结，tick 不推进，解冻从冻结点继续。 */
  attached: boolean;
  /** 最近一次 climax 时间（仅用于冷却判定）。 */
  lastClimaxAt: number;
  /** 累计次数（调试/成就感用）。 */
  climaxN: number;
}

/** 事件。所有结算走 react()，单一来源。 */
export type SomaEvent =
  | { type: 'touch' | 'hug' | 'kiss'; intensity?: number; where?: string; warm?: number; durMin?: number }
  /** 感官印记：喝到烫的、摸到凉的、闻到饭香。 */
  | { type: 'sense'; ch?: 'touch' | 'temp' | 'smell' | 'taste' | 'sound' | 'sight'; q?: string; where?: string; intensity?: number }
  /** 我的情绪：身体向它对齐（不是它向身体对齐）。 */
  | { type: 'mood'; valence?: number; arousal?: number }
  | { type: 'climax' }
  | { type: 'praise' | 'quarrel' | 'reconcile' | 'apology' }
  | { type: 'eat' | 'drink' | 'sleep' | 'wake' }
  | { type: 'activity'; activity?: 'soak' | 'shower' | 'sofa' | 'floor' | 'dress' | 'walk' }
  | { type: 'away' | 'return' }
  | { type: 'message'; text: string };

/** 带时间的事件。 */
export interface TimedEvent {
  event: SomaEvent;
  at: number;
}

/** 构造选项。 */
export interface SomaOptions {
  /** 周期锚点日（1~28），默认 auto = 按创建时间反推。 */
  cycleAnchorDay?: number | 'auto';
  /** 周期长度（天），默认 28。 */
  cycleLength?: number;
  /** 经期天数，默认 5。 */
  periodDays?: number;
  /** 随机种子（用于初始状态抖动）。 */
  seed?: number;
  /** schema 版本。 */
  schemaVersion?: number;
  now?: number;
}

/** 记忆条目（情感记忆插件与 adapter 共用）。 */
export interface AffectionEntry {
  id: string;
  at: number;
  /** 事件类型：moment / promise / quarrel / reconcile / anniversary / intimate */
  kind: 'moment' | 'promise' | 'quarrel' | 'reconcile' | 'anniversary' | 'intimate' | 'note';
  /** 一句话摘要（不存对话原文时可为空）。 */
  text: string;
  /** 当时状态快照（瘦身版）。 */
  state?: {
    valence?: number;
    arousal?: number;
    phase?: CyclePhase;
    libido?: number;
    heat?: number;
    tags?: string[];
  };
  /** 情感密度。 */
  density?: number;
  tags?: string[];
}

/** 记忆检索查询。 */
export interface MemoryQuery {
  text?: string;
  kind?: AffectionEntry['kind'];
  from?: number;
  to?: number;
  limit?: number;
}

/** 记忆命中。 */
export interface MemoryHit extends AffectionEntry {
  score?: number;
}

/** 记忆适配器。 */
export interface MemoryAdapter {
  id: string;
  label: string;
  readonly: boolean;
  capabilities: Array<'search' | 'write' | 'recent'>;
  search(q: MemoryQuery): Promise<MemoryHit[]>;
  write?(entry: AffectionEntry): Promise<string | void>;
  recent?(n: number): Promise<AffectionEntry[]>;
  health(): Promise<{ ok: boolean; detail: string }>;
}

/** 渲染选项。 */
export interface RenderOptions {
  lang?: 'zh' | 'en';
  /** body = 只报身体；brief = 一行摘要。 */
  mode?: 'body' | 'brief';
  /** 称呼。 */
  name?: string;
  /** 亲密称呼（可选）。 */
  partner?: string;
  /** 渲染用的「现在」；不给就 Date.now()。时间感与「刚才」都靠它，测试可注入。 */
  now?: number;
}

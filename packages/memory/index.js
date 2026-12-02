import { shouldRemember, buildEntry, isEngineering, InMemoryAdapter } from 'dsh-soma-core';

// npm 上的 dsh-soma-core@0.1.0 还是旧的 0.5 门槛（本仓库已降到 0.25），
// 这里本地定义，避免依赖版本差异导致「该记的记不进去」。
const MEMORY_DENSITY_LINE = 0.25;
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, existsSync, readFileSync, appendFileSync, writeFileSync } from 'node:fs';

export const name = 'dsh-affection-memory';
export const inject = ['tools'];

const DIR = process.env.DSH_AFFECTION_DIR || join(homedir(), '.dsh', 'dsh-affection-memory');
const TIMELINE = join(DIR, 'timeline.jsonl');
const BONDS = join(DIR, 'bonds.json');
const MAX_IN_MEMORY = 2000;

let ENABLED = true;
let ENTRIES = [];
let BOND = { affinity: 50, intimacy: 0.15, trust: 0.3, attachment: 0.2, updatedAt: 0 };

function ensureDir() {
  try { mkdirSync(DIR, { recursive: true }); } catch { /* ignore */ }
}

function load() {
  ensureDir();
  ENTRIES = [];
  try {
    if (existsSync(TIMELINE)) {
      const lines = readFileSync(TIMELINE, 'utf8').split('\n').filter(Boolean);
      for (const line of lines.slice(-MAX_IN_MEMORY)) {
        try { ENTRIES.push(JSON.parse(line)); } catch { /* 坏行跳过，不拖垮整个库 */ }
      }
    }
  } catch { /* ignore */ }
  try {
    if (existsSync(BONDS)) BOND = { ...BOND, ...JSON.parse(readFileSync(BONDS, 'utf8')) };
  } catch { /* ignore */ }
}

function saveBond() {
  try {
    ensureDir();
    writeFileSync(BONDS, JSON.stringify(BOND, null, 2), 'utf8');
  } catch { /* ignore */ }
}

function append(entry) {
  ensureDir();
  try {
    appendFileSync(TIMELINE, JSON.stringify(entry) + '\n', 'utf8');
  } catch { /* 存不下不该让记忆调用失败 */ }
}

/** 二元组（用于近似去重）。 */
function bigrams(s) {
  const out = [];
  const arr = Array.from(s);
  for (let i = 0; i < arr.length - 1; i++) out.push(arr[i] + arr[i + 1]);
  return out;
}

/** Jaccard 相似度。 */
function similarity(a, b) {
  const A = new Set(bigrams(a));
  const B = new Set(bigrams(b));
  if (!A.size || !B.size) return a === b ? 1 : 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

/** 24 小时内是否已经记过几乎一样的话。 */
function tooClose(text, now = Date.now()) {
  const DAY = 86400000;
  for (const e of ENTRIES) {
    if (now - e.at > DAY) continue;
    if (e.text === text) return true;
    if (similarity(e.text, text) > 0.82) return true;
  }
  return false;
}

/** 记录一条：硬过滤工程内容 + 密度门槛 + 24h 近似去重。 */
function record(text, kind = 'moment', state) {
  if (!ENABLED) return { ok: false, reason: 'disabled' };
  if (!text || typeof text !== 'string') return { ok: false, reason: 'empty' };
  if (isEngineering(text)) return { ok: false, reason: 'engineering' };
  // 关系事件本身重要：纪念日/承诺/和好/亲密的门槛比普通日常低
  // （2026-12-01：默认门槛跟着 core 的 MEMORY_DENSITY_LINE 走，别再写死 0.5）
  const TYPE_LINE = { anniversary: 0.2, promise: 0.2, reconcile: 0.22, intimate: 0.22, quarrel: 0.22 };
  const line = TYPE_LINE[kind] ?? MEMORY_DENSITY_LINE;
  if (!shouldRemember(text, line)) return { ok: false, reason: 'density-too-low' };
  const body = text.slice(0, 500);
  if (tooClose(body)) return { ok: false, reason: 'duplicate' };
  const entry = buildEntry(body, kind, state);
  ENTRIES.push(entry);
  if (ENTRIES.length > MAX_IN_MEMORY) ENTRIES = ENTRIES.slice(-MAX_IN_MEMORY);
  append(entry);
  return { ok: true, entry };
}

/** 搜：文本包含 + 时间范围 + 类型。 */
function search(q) {
  const text = (q.text ?? '').trim();
  const from = Number(q.from) || 0;
  const to = Number(q.to) || Infinity;
  const limit = Math.min(50, Math.max(1, Number(q.limit) || 10));
  return ENTRIES
    .filter((e) => e.at >= from && e.at <= to)
    .filter((e) => !q.kind || e.kind === q.kind)
    .filter((e) => !text || (e.text || '').includes(text))
    .slice(-limit)
    .reverse();
}

/** 今天的纪念日/转折点。 */
function anniversaries(now = Date.now()) {
  const d = new Date(now);
  const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return ENTRIES.filter((e) => {
    if (e.kind !== 'anniversary' && e.kind !== 'promise') return false;
    const ed = new Date(e.at);
    return `${String(ed.getMonth() + 1).padStart(2, '0')}-${String(ed.getDate()).padStart(2, '0')}` === md;
  });
}

/** 记忆统计（给页面）。 */
function stats() {
  const kinds = {};
  for (const e of ENTRIES) kinds[e.kind] = (kinds[e.kind] || 0) + 1;
  return { total: ENTRIES.length, kinds, bond: BOND, enabled: ENABLED };
}

export function apply(ctx, config = {}) {
  ENABLED = config.enabled !== false;
  load();
  if (config.bond) BOND = { ...BOND, ...config.bond };

  const TEXT_OUTPUT = {
    schema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        text: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['ok'],
    },
    render: (_args, value) => {
      // ⚠️ 2026-12-01 砚的审计：原来只读 value.text，而工具返回的是
      //    entry / entries / hits / items / bond / enabled —— 没一个带 text，
      //    所以六个工具成功时全都只显示一个字「ok」，模型一条心事都看不见。
      const v = value || {};
      const asLines = (arr) => (arr || []).map((e) => '- ' + String(e?.text ?? e ?? '')).join('\n');
      let text = v.text || v.brief;
      if (!text) {
        if (v.entry) text = '记下了：' + v.entry.text;
        else if (v.entries) text = v.entries.length ? asLines(v.entries) : '还没有记过什么';
        else if (v.hits) text = v.hits.length ? asLines(v.hits) : '没找到';
        else if (v.items) text = v.items.length ? asLines(v.items) : '今天没什么特别的日子';
        else if (v.bond) {
          const b = v.bond;
          text = '好感 ' + Math.round(b.affinity ?? 0)
            + ' · 亲密 ' + Math.round((b.intimacy ?? 0) * 100) + '%'
            + ' · 信任 ' + Math.round((b.trust ?? 0) * 100) + '%';
        } else if (typeof v.enabled === 'boolean') text = v.enabled ? '情感记忆：开' : '情感记忆：关';
        else text = v.ok ? 'ok' : (v.reason || '未完成');
      }
      return [{ type: 'text', text: String(text) }];
    },
  };
  const tools = [
    {
      name: 'memory_remember',
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => true,
      description: '记一件情感片段（事件类型 moment/promise/quarrel/reconcile/anniversary/intimate/note）。工程内容会被拒绝。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          kind: { type: 'string' },
        },
        required: ['text'],
      },
      async execute(input) {
        return record(input.text, input.kind || 'moment');
      },
    },
    {
      name: 'memory_recent',
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => true,
      description: '最近几件心事（只含情感片段，不含工程）。',
      parameters: {
        type: 'object',
        properties: { n: { type: 'number' } },
      },
      async execute(input) {
        const n = Math.min(20, Math.max(1, Number(input?.n) || 5));
        return { ok: true, entries: ENTRIES.slice(-n).reverse() };
      },
    },
    {
      name: 'memory_search',
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => true,
      description: '搜一件往事（按文本包含 / 时间范围 / 类型）。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          kind: { type: 'string' },
          from: { type: 'number' },
          to: { type: 'number' },
          limit: { type: 'number' },
        },
      },
      async execute(input) {
        return { ok: true, hits: search(input || {}) };
      },
    },
    {
      name: 'memory_anniversary',
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => true,
      description: '今天是不是什么日子（纪念日/承诺）。',
      async execute() {
        return { ok: true, items: anniversaries() };
      },
    },
    {
      name: 'memory_bond',
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => true,
      description: '关系现在什么样（好感/亲密/信任/依恋）。',
      async execute() {
        return { ok: true, bond: BOND, stats: stats() };
      },
    },
    {
      name: 'memory_switch',
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => true,
      description: '打开或关闭自动记忆。',
      parameters: {
        type: 'object',
        properties: { enabled: { type: 'boolean' } },
        required: ['enabled'],
      },
      async execute(input) {
        ENABLED = !!input.enabled;
        return { ok: true, enabled: ENABLED };
      },
    },
  ];

  ctx.effect(() => {
    const ds = tools.map((t) => ctx.tools.register(t));
    return () => {
      for (const d of ds) {
        try { if (typeof d === 'function') d(); } catch { /* ignore */ }
      }
    };
  }, 'affection-memory: 工具');

  // ── HTTP ──
  // ⚠️ 2026-12-01 砚的审计：原来这里挂着 /__affection/stats 和 /__affection/recent 两条路由，
  //    **零守卫**（不校验 Host / Origin / Sec-Fetch-Site / CSRF），
  //    `?n=50` 就能把最近 50 条心事原文吐给任何能访问 127.0.0.1:端口 的页面/进程。
  //    这比 API Key 敏感得多（Key 是钱，这个是私房话），所以直接删掉，不留。
  //    页面要读数据走 dsh-soma 的 /__soma/memory（那边有四道守卫）。
  const mountRoutes = (_server) => [];


  const mount = (webCtx, server) => {
    const effect = typeof webCtx?.effect === 'function' ? webCtx.effect : ctx.effect;
    return effect(() => {
      const ds = mountRoutes(server);
      return () => {
        for (const d of ds) {
          try { if (typeof d === 'function') d(); } catch { /* ignore */ }
        }
      };
    }, 'affection-memory: 路由');
  };

  const early = typeof ctx.get === 'function' ? ctx.get('webServer') : undefined;
  if (early && typeof early.register === 'function') {
    mount(ctx, early);
  } else if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (webCtx) => {
      const late = webCtx.get('webServer');
      if (!late || typeof late.register !== 'function') return undefined;
      return mount(webCtx, late);
    });
  }
}

/** 仅测试用。 */
export const __test = {
  record,
  search,
  stats,
  load,
  reset: () => { ENTRIES = []; ENABLED = true; },
  setEnabled: (v) => { ENABLED = v; },
  getEntries: () => ENTRIES,
  InMemoryAdapter,
};

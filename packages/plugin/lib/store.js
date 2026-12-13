/**
 * dsh-soma · 数据层
 *
 * v0.2.0 加固版（砚 + 智谱 2026-12-01 评审后）：
 *   ✅ 原子写：tmp → rename，失败先备份再重试，绝不「先截断再写」
 *   ✅ 路径校验用 realpathSync，符号链接逃逸也挡住
 *   ✅ memory 改 append-only（op 日志），读时回放，超阈值才 compact
 *   ✅ Windows 保留设备名黑名单
 *   ✅ 损坏文件只留一份 .corrupt，不刷爆磁盘
 */
import { homedir } from 'node:os';
import { join, dirname, resolve, sep } from 'node:path';
import {
  mkdirSync, existsSync, readFileSync, writeFileSync, appendFileSync,
  readdirSync, unlinkSync, renameSync, copyFileSync, realpathSync, statSync,
} from 'node:fs';

/** 从本模块的路径推 profile 名：~/.dsh/profiles/<name>/node_modules/dsh-soma/...
 *  DSH 没给环境变量，但这份路径天然带着 profile —— 用它就能自动隔离（砚 2026-12-01 重要⑥）。 */
function detectProfile() {
  try {
    const m = String(import.meta.url).match(/\/profiles\/([^/]+)\//);
    return m ? decodeURIComponent(m[1]) : '';
  } catch { return ''; }
}

export const BASE_DIR = join(homedir(), '.dsh', 'dsh-soma');
export const PROFILE = detectProfile();
export const DIR = process.env.DSH_SOMA_DIR
  || (PROFILE ? join(BASE_DIR, PROFILE) : BASE_DIR);

// ⚠️ 硬隔离闸（2026-12-02 复检后重写）：
//    旧版只比字面串，被两种真实路径绕过（砚实测）：
//      · 8.3 短名：`CORTEX~2`（realpath 指回 cortex-memory）不含子串 → 漏
//      · junction / 符号链接：闸从不 realpath → 漏
//    改成「先规范化到真实路径，再要求必须落在 BASE_DIR 之下」的白名单。
//    黑名单翻白名单，一次解决短名、junction、将来新增的 cortex 子目录，以及 `cortex-memoryX` 误杀。
function canonPath(p) {
  let cur = resolve(p);
  const tail = [];
  while (!existsSync(cur)) {
    const up = dirname(cur);
    if (up === cur) break;
    tail.unshift(cur.slice(cur.lastIndexOf(sep) + 1));
    cur = up;
  }
  try { cur = realpathSync.native(cur); } catch { /* 拿不到真实路径就保留字面 */ }
  return tail.length ? join(cur, ...tail) : cur;
}

(function assertIsolated() {
  const root = canonPath(BASE_DIR).toLowerCase();
  const target = canonPath(DIR).toLowerCase();

  // ⚠️ 黑名单先行（砚 2026-12-02）：注释写了「不允许是 cortex」但原来没有这句判断，
  //    DSH_SOMA_ALLOW_ROOT 指到 cortex 就照样放行 —— 逃生口不该能开进记忆目录。
  const forbidden = ['cortex-memory', 'cortex.sqlite'];
  if (forbidden.some((f) => target.includes(f))) {
    throw new Error('[soma] 拒绝启动：数据目录指向 cortex（' + DIR + '）。'
      + '这个插件的任何数据都不允许落进 agent 的记忆目录');
  }

  const rootOk = target === root || target.startsWith(root + sep.toLowerCase());
  if (rootOk) return;
  // 逃生口：显式允许别的根（测试用），但上面那道黑名单已经先挡掉了 cortex
  const allowRoot = process.env.DSH_SOMA_ALLOW_ROOT;
  if (allowRoot) {
    const allowed = canonPath(allowRoot).toLowerCase();
    if (target === allowed || target.startsWith(allowed + sep.toLowerCase())) return;
  }
  throw new Error('[soma] 拒绝启动：数据目录不在 BASE_DIR 之下（' + DIR + '）。'
    + '这个插件与 agent 的记忆必须隔离；要换目录请同时设 DSH_SOMA_ALLOW_ROOT');
})();

/**
 * 首次进 profile 子目录时，**只搬素材**，绝不搬人格数据。
 *
 * 为什么（2026-12-02 修）：旧版把 BASE_DIR 整个复制过去，包括 conversations/、state.json、
 * series.json —— 那样新建一个「抑郁」人格实验，会把上一个人格的对话和身体状态一起继承过去。
 * 人格之间必须从干净状态开始。只搬 assets/（素材文件，不属于任何人格）。
 */
function migrateIntoProfile() {
  if (!PROFILE || DIR === BASE_DIR) return;
  if (existsSync(DIR) || !existsSync(BASE_DIR)) return;
  try {
    mkdirSync(DIR, { recursive: true });
    // 白名单：只有素材目录可以继承。想加别的，先问自己「这东西属于某个人格吗」
    const inherit = ['assets'];
    for (const f of inherit) {
      const src = join(BASE_DIR, f);
      if (!existsSync(src)) continue;
      const dst = join(DIR, f);
      try {
        mkdirSync(dst, { recursive: true });
        for (const g of readdirSync(src)) {
          const s2 = join(src, g);
          try { if (statSync(s2).isFile()) copyFileSync(s2, join(dst, g)); } catch { /* skip */ }
        }
      } catch { /* skip */ }
    }
  } catch { /* 迁移失败就退回空目录，不影响启动 */ }
}

migrateIntoProfile();
export const PERSONA_FILE = join(DIR, 'persona.json');
export const MEMORY_FILE = join(DIR, 'memory.jsonl');
export const LLM_FILE = join(DIR, 'llm.json');
export const CONV_DIR = join(DIR, 'conversations');
export const WALLPAPER_FILE = join(DIR, 'wallpaper.json');
export const VOICE_FILE = join(DIR, 'voice.json');
export const BGM_FILE = join(DIR, 'bgm.json');
export const VOICE_DIR = join(DIR, 'voice');
export const QUARANTINE_FILE = join(DIR, 'memory.quarantine.jsonl');
/** 对话意识来源：embedded（插件自己说）/ session（投给指定 DSH 会话）。 */
export const CONSCIOUSNESS_FILE = join(DIR, 'consciousness.json');

const DEFAULT_PERSONA = {
  name: '', title: '', systemPrompt: '', traits: [], speechStyle: '', avatar: '', updatedAt: 0,
};
const DEFAULT_LLM = {
  baseUrl: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-chat',
  temperature: 0.8, maxTokens: 800, contextMessages: 20, updatedAt: 0,
};

/** Windows 保留设备名：正则白名单挡不住，必须单独黑名单。 */
const RESERVED_NAME_RE = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;
function isReservedName(name) { return RESERVED_NAME_RE.test(String(name || '')); }

function ensure(dir) {
  try { mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
}

/** 同步睡一会儿（rename 被占用时做真退避，别同一毫秒空转）。 */
function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(1, end - Date.now())); } catch { /* ignore */ }
  }
}

/**
 * 原子写：先写 tmp，再 rename 覆盖。
 * rename 失败时做真实退避（0/20/80/200ms）重试；**三次都失败就抛**，绝不退化「先截断再写」。
 * （砚 2026-12-01：之前同一毫秒内重试必然同样失败，然后落到 writeFileSync，注释与实践相反）
 */
function atomicWrite(file, body) {
  ensure(dirname(file));
  const tmp = file + '.tmp';
  writeFileSync(tmp, body, 'utf8');
  for (const delay of [0, 20, 80, 200]) {
    if (delay) sleepSync(delay);
    try { renameSync(tmp, file); return 'rename'; } catch { /* 继续退避 */ }
  }
  // 全部失败：备份旧文件，然后抛 —— 宁可让调用方知道失败，也不留半截文件
  try { if (existsSync(file)) copyFileSync(file, file + '.bak'); } catch { /* ignore */ }
  try { unlinkSync(tmp); } catch { /* ignore */ }
  throw new Error('原子写失败：rename 一直被占用 ' + file);
}

function writeJson(file, data) {
  return atomicWrite(file, JSON.stringify(data, null, 2));
}

/** 读 JSON。不存在 → 默认值；存在但坏了 → 留一份 .corrupt（只一份）+ 默认值。 */
function readJson(file, fallback) {
  if (!existsSync(file)) return { ...fallback };
  try {
    return { ...fallback, ...JSON.parse(readFileSync(file, 'utf8')) };
  } catch {
    // 只留一份：readJson 在读路径上（面板 10 秒一轮），按时间戳留副本会刷爆磁盘
    try { if (!existsSync(file + '.corrupt')) copyFileSync(file, file + '.corrupt'); } catch { /* ignore */ }
    return { ...fallback };
  }
}

// ── 人设 ──
export function getPersona() {
  return { ...DEFAULT_PERSONA, ...readJson(PERSONA_FILE, {}) };
}

export function savePersona(patch) {
  const next = { ...getPersona(), ...patch, updatedAt: Date.now() };
  writeJson(PERSONA_FILE, next);
  return next;
}

// ── 记忆库（append-only op 日志）──
// 文件里是「操作流」而不是「快照」：
//   {"op":"add","id":..,...}    新增
//   {"op":"upd","id":..,"patch":{...}}  修改
//   {"op":"del","id":..}         删除
// 读的时候按顺序回放成内存表；超过阈值才 compact 成新快照（tmp → rename，原子）。
let MEM = null;          // Map<id, entry> 或 null
let MEM_ERROR = null;
let MEM_LINES = 0;       // 当前文件行数（用于判断什么时候 compact）
const COMPACT_MIN_LINES = 2000;

function memPath() { return MEMORY_FILE; }

function replayMemory() {
  const map = new Map();
  let lines = 0;
  const bad = [];
  let raw;
  try {
    raw = readFileSync(memPath(), 'utf8');
  } catch (e) {
    // 文件存在但读不了 → 绝不能当空库（否则下次写就清库）
    MEM_ERROR = 'memory.jsonl 读不了（' + (e?.code || e?.message || 'unknown') + '）；为避免丢数据，记忆写入已暂停';
    throw new Error(MEM_ERROR);
  }
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    lines += 1;
    let rec;
    try { rec = JSON.parse(line); } catch { bad.push(line.slice(0, 2000)); continue; }
    if (rec.op === 'add') map.set(rec.id, rec);
    else if (rec.op === 'upd') { const e = map.get(rec.id); if (e) Object.assign(e, rec.patch || {}); }
    else if (rec.op === 'del') map.delete(rec.id);
    else if (rec.op === undefined) {
      // 兼容老格式（v0.1.x 是纯快照行）
      if (rec.id) map.set(rec.id, rec);
    }
  }
  if (bad.length) {
    // 存坏行原文，不只存计数 —— 否则下次 compact 就把证据永久抹掉（砚 2026-12-01）
    try {
      const lines = bad.map((l) => JSON.stringify({ at: Date.now(), line: l }));
      appendFileSync(QUARANTINE_FILE, lines.join('\n') + '\n', 'utf8');
    } catch { /* ignore */ }
  }
  MEM_LINES = lines;
  return map;
}

function loadMemory() {
  if (MEM) return MEM;
  if (MEM_ERROR) throw new Error(MEM_ERROR);
  if (!existsSync(memPath())) { MEM = new Map(); MEM_LINES = 0; return MEM; }
  MEM = replayMemory();
  return MEM;
}

/** 单行追加（O(1)，不再全量重写）。 */
function appendOp(rec) {
  ensure(DIR);
  appendFileSync(memPath(), JSON.stringify(rec) + '\n', 'utf8');
  MEM_LINES += 1;
  // ⚠️ 必须异步：同步调的话，此刻调用方还没把这条记录写进 MEM，
  // compact 生成的快照会覆盖掉刚 append 的那一行 ——
  // 新增/修改「丢」，删除更会「复活」（砚 2026-12-01 第三轮指出的致命时序）。
  setImmediate(maybeCompact);
}

/** 超过阈值才 compact：把内存快照写成新文件（tmp → rename 原子替换）。 */
function maybeCompact() {
  // 阈值只按行数：之前写成 max(2000, size*3)，结果 size=2000 时阈值变成 6000，
  // compact 永远触发不了（等于没实现）。现在 >= 2000 行就压缩一次。
  if (MEM_LINES < COMPACT_MIN_LINES) return;
  try {
    const body = [...MEM.values()].map((e) => JSON.stringify({ op: 'add', ...e })).join('\n') + '\n';
    atomicWrite(memPath(), body);
    MEM_LINES = MEM.size;
  } catch { /* compact 失败不影响后续 append，下次再试 */ }
}

export function resetMemoryState() {
  MEM = null;
  MEM_ERROR = null;
  MEM_LINES = 0;
}

export function listMemory(q = {}) {
  let map;
  try { map = loadMemory(); } catch { return []; }
  const arr = [...map.values()];
  const text = String(q.text || '').trim();
  return arr
    .filter((e) => !q.kind || e.kind === q.kind)
    .filter((e) => !text || String(e.text || '').includes(text))
    .filter((e) => !q.tag || (e.tags || []).includes(q.tag))
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}

export function addMemory({ text, kind = 'moment', tags = [], importance = 0.5, source = 'manual' }) {
  const map = loadMemory();
  const entry = {
    id: `mem-${Date.now()}-${Math.floor(Math.random() * 1e5)}`,
    at: Date.now(), kind,
    text: String(text || '').slice(0, 2000),
    tags: Array.isArray(tags) ? tags.slice(0, 12) : [],
    importance: Math.max(0, Math.min(1, Number(importance) || 0.5)),
    source,
  };
  appendOp({ op: 'add', ...entry });
  map.set(entry.id, entry);
  return entry;
}

export function updateMemory(id, patch) {
  const map = loadMemory();
  const hit = map.get(id);
  if (!hit) return null;
  const clean = {};
  if (patch.text !== undefined) clean.text = String(patch.text).slice(0, 2000);
  if (patch.kind !== undefined) clean.kind = patch.kind;
  if (patch.tags !== undefined) clean.tags = Array.isArray(patch.tags) ? patch.tags.slice(0, 12) : [];
  if (patch.importance !== undefined) clean.importance = Math.max(0, Math.min(1, Number(patch.importance) || 0.5));
  appendOp({ op: 'upd', id, patch: clean });
  Object.assign(hit, clean);
  return hit;
}

export function deleteMemory(id) {
  const map = loadMemory();
  if (!map.has(id)) return false;
  appendOp({ op: 'del', id });
  map.delete(id);
  return true;
}

export function recallForPrompt(limit = 8) {
  try {
    return [...loadMemory().values()]
      .sort((a, b) => (b.importance - a.importance) || ((b.at || 0) - (a.at || 0)))
      .slice(0, limit);
  } catch {
    return [];
  }
}

// ── 接入配置 ──
export function getLlm() {
  return { ...DEFAULT_LLM, ...readJson(LLM_FILE, {}) };
}

export function saveLlm(patch) {
  const cur = getLlm();
  // 结尾多/少一个 / 不算换了地址（砚 2026-12-01：只差一个斜杠就要求重输 key，太苛刻）
  const norm = (u) => String(u || '').replace(/\/+$/, '');
  if (patch.baseUrl !== undefined && norm(patch.baseUrl) !== norm(cur.baseUrl)) {
    patch = { ...patch, baseUrl: norm(patch.baseUrl) };
  } else if (patch.baseUrl !== undefined) {
    patch = { ...patch, baseUrl: cur.baseUrl };
  }
  if (typeof patch.apiKey === 'string' && patch.apiKey !== '***' && patch.apiKey.length > 0 && patch.apiKey.length < 8) {
    throw new Error('apiKey 太短（至少 8 位），拒绝保存');
  }
  if (patch.baseUrl !== undefined && patch.baseUrl !== cur.baseUrl
      && (patch.apiKey === undefined || patch.apiKey === '***' || patch.apiKey === '')) {
    throw new Error('换了接口地址就必须重新输入 API Key');
  }
  const next = { ...cur, ...patch, updatedAt: Date.now() };
  writeJson(LLM_FILE, next);
  return next;
}

// ── 语音（TTS）──
// 默认音色跟鲸鱼直播插件（dsh-whale-live）保持一致：zh-CN-XiaoyiNeural。
const DEFAULT_VOICE = {
  enabled: false,           // 「每句回复都念出来」默认关，打开才开始
  provider: 'edge',
  voice: 'zh-CN-XiaoyiNeural',
  rate: '+8%',
  pitch: '+4Hz',
  pythonPath: '',
  speakReply: true,         // 打开后：她的回复自动念
  // ── 语音模型（2026-12-02 加）──
  // ⚠️ 下面两个是**纯记录字段**，永远不参与 execFile/spawn：
  //    一旦拿它们去启动进程，就等于把砚封掉的「任意 exe 启动」旋钮又开回来。
  //    engine='local' 时合成会直接报「推理脚本未随本版分发」，不静默失败。
  engine: 'edge',           // edge | local
  modelDir: '',             // 本地 TTS 模型目录（只记录；本版不推理）
  asrModel: '',             // 语音识别模型路径（只记录；真听写走 DSH remote.speech）
};

export function getVoice() {
  return { ...DEFAULT_VOICE, ...readJson(VOICE_FILE, {}) };
}

export function saveVoice(patch) {
  const cur = getVoice();
  // ⚠️ 不接受 pythonPath（砚 2026-12-02 P0）：存成 calc.exe，插件就会以宿主身份 execFile 它
  //    —— 这是「任意 exe 启动」旋钮。python 只走自动探测（pickPython），不接受用户指定。
  if (patch && 'pythonPath' in patch) delete patch.pythonPath;
  const next = { ...cur, ...patch, updatedAt: Date.now() };
  writeJson(VOICE_FILE, next);
  return next;
}

// ── 背景音乐 ──
// 只存「选哪首 + 音量」，不复制文件：文件放 assets/ 里，名字过白名单校验。
const DEFAULT_BGM = { enabled: false, name: '', volume: 0.5 };

export function getBgm() {
  return { ...DEFAULT_BGM, ...readJson(BGM_FILE, {}) };
}

export function saveBgm(patch) {
  const cur = getBgm();
  const next = { ...cur };
  if (patch && 'enabled' in patch) next.enabled = !!patch.enabled;
  if (patch && 'name' in patch) next.name = String(patch.name || '');
  if (patch && 'volume' in patch) {
    const v = Number(patch.volume);
    next.volume = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : cur.volume;
  }
  next.updatedAt = Date.now();
  writeJson(BGM_FILE, next);
  return next;
}

// ── 壁纸 ──
export function getWallpaper() {
  return readJson(WALLPAPER_FILE, {});
}

export function saveWallpaper(cfg) {
  writeJson(WALLPAPER_FILE, cfg);
  return cfg;
}

// ── 会话 ──
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function safeConvId(id) {
  const s = String(id || '');
  if (!ID_RE.test(s)) throw new Error('bad conversation id');
  if (isReservedName(s)) throw new Error('reserved device name');
  return s;
}

/** 解析 CONV_DIR 的真实路径（follow 符号链接）；目录不存在时退化为字面路径。 */
function realConvDir() {
  try { return realpathSync(CONV_DIR); } catch { return resolve(CONV_DIR); }
}


function convPath(id) {
  const safe = safeConvId(id);
  ensure(CONV_DIR);
  // 直接从 realpath 后的目录拼：junction / symlink 下 resolve(CONV_DIR/...) 与
  // realpath(CONV_DIR) 永远不相等，拿它们互比会把「C 盘 junction 到 D 盘」的用户
  // 全判成 path escape —— 列表能看、点开就 400（砚 2026-12-01 实测）。
  return join(realConvDir(), safe + '.jsonl');
}

function convMetaPath(id) {
  const safe = safeConvId(id);
  ensure(CONV_DIR);
  return join(realConvDir(), safe + '.meta.json');
}

// backend 是「这条会话的话是谁说的」：
//   embedded —— 插件自己的 LLM（历史会话全是这一类，meta 里没有这个字段时按它算）
//   session  —— 投给了某个 DSH 会话，由那个会话应答（sessionId 记是谁）
// 不写进正文，只写 meta：正文是两个人的话，来源必须能分辨，不能混成一场。
const META_FALLBACK = {
  id: '', title: '新会话', createdAt: 0, updatedAt: 0, archived: false, count: 0,
  backend: 'embedded', sessionId: '',
};

function readMeta(id) {
  return readJson(convMetaPath(id), { ...META_FALLBACK, id });
}

export function listConversations() {
  ensure(CONV_DIR);
  const out = [];
  try {
    for (const f of readdirSync(CONV_DIR)) {
      if (!f.endsWith('.meta.json')) continue;
      const id = f.replace('.meta.json', '');
      if (!ID_RE.test(id) || isReservedName(id)) continue;
      out.push(readMeta(id));
    }
  } catch { /* ignore */ }
  return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function createConversation(title = '新会话', opts = {}) {
  ensure(CONV_DIR);
  const id = `conv-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`;
  const meta = {
    ...META_FALLBACK,
    id,
    title: String(title).slice(0, 60),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    backend: opts.backend === 'session' ? 'session' : 'embedded',
    sessionId: opts.backend === 'session' ? String(opts.sessionId || '').slice(0, 120) : '',
  };
  writeJson(convMetaPath(id), meta);
  writeFileSync(convPath(id), '', 'utf8');
  return meta;
}

export function getConversation(id) {
  safeConvId(id);
  const msgs = [];
  try {
    if (existsSync(convPath(id))) {
      for (const line of readFileSync(convPath(id), 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try { msgs.push(JSON.parse(line)); } catch { /* skip */ }
      }
    }
  } catch { /* ignore */ }
  return { ...readMeta(id), messages: msgs };
}

export function appendMessage(id, role, content) {
  safeConvId(id);
  ensure(CONV_DIR);
  const msg = { role, content: String(content || '').slice(0, 8000), at: Date.now() };
  appendFileSync(convPath(id), JSON.stringify(msg) + '\n', 'utf8');
  const meta = readMeta(id);
  meta.updatedAt = Date.now();
  meta.count = (meta.count || 0) + 1;
  if (role === 'user' && (!meta.title || meta.title === '新会话')) {
    meta.title = String(content || '').slice(0, 24) || '新会话';
  }
  writeJson(convMetaPath(id), meta);
  return msg;
}

export function renameConversation(id, title) {
  safeConvId(id);
  const meta = readMeta(id);
  meta.title = String(title || '').slice(0, 60) || meta.title;
  meta.updatedAt = Date.now();
  writeJson(convMetaPath(id), meta);
  return meta;
}

export function archiveConversation(id, archived = true) {
  safeConvId(id);
  const meta = readMeta(id);
  meta.archived = !!archived;
  meta.updatedAt = Date.now();
  writeJson(convMetaPath(id), meta);
  return meta;
}

export function deleteConversation(id) {
  const p = convPath(id);
  const m = convMetaPath(id);
  let ok = true;
  try { if (existsSync(p)) unlinkSync(p); } catch { ok = false; }
  try { if (existsSync(m)) unlinkSync(m); } catch { ok = false; }
  return ok;
}

// ── 自检（给测试 / 排障用）──
export function _selftest() {
  return {
    dir: DIR,
    dirExists: existsSync(DIR),
    memoryLines: MEM_LINES,
    memoryCount: MEM ? MEM.size : -1,
    memoryError: MEM_ERROR,
  };
}

/** 给 index.js 的 saveState 复用，避免两套原子写。 */
export { atomicWrite };

// ── 记忆源选择（接哪套记忆体系）──
export const MEMORY_SOURCE_FILE = join(DIR, 'memory-source.json');

export function getMemorySource() {
  const v = readJson(MEMORY_SOURCE_FILE, { source: 'builtin' });
  return v && v.source ? String(v.source) : 'builtin';
}

export function saveMemorySource(source) {
  const s = String(source || 'builtin');
  // ⚠️ 两个开关都要原样带回去，否则改记忆源就会把它们悄悄重置
  //    （0.6.0 只带了 allowExternal，又踩过一次同类错）
  const prev = readJson(MEMORY_SOURCE_FILE, {});
  writeJson(MEMORY_SOURCE_FILE, {
    source: s,
    allowExternal: prev && prev.allowExternal === true,
    allowSharedAffection: prev && prev.allowSharedAffection === true,
    updatedAt: Date.now(),
  });
  return s;
}

/**
 * 外部记忆的**安全闸**（2026-12-02 加，默认关）。
 *
 * 关着的时候，cortex / affection 一律读不到 —— 哪怕在界面上选中了它们。
 * 打开它等于授权：这个人格可以去读「别人（比如汐儿）的记忆体系」，
 * 只读、不改、不写回。默认关是因为这件事应该是一次清醒的选择，不是默认状态。
 */
export function getMemoryGate() {
  const v = readJson(MEMORY_SOURCE_FILE, {});
  return { allowExternal: v && v.allowExternal === true };
}

export function saveMemoryGate(allowExternal) {
  const cur = readJson(MEMORY_SOURCE_FILE, { source: 'builtin' });
  writeJson(MEMORY_SOURCE_FILE, {
    source: cur && cur.source ? String(cur.source) : 'builtin',
    allowExternal: !!allowExternal,
    // ⚠️ 必须保留 allowShared，否则点一下闸就把「共用情感记忆」的授权抹掉了 ——
    //    和 0.6.0 那个 saveMemorySource 重置闸是同一类错误（砚 2026-12-02 第二轮）。
    allowSharedAffection: cur && cur.allowSharedAffection === true,
    updatedAt: Date.now(),
  });
  return { allowExternal: !!allowExternal };
}

/**
 * 第二个开关：允许读「所有 profile 共用的」那份情感记忆。
 *
 * 为什么单独一个：dsh-affection-memory 把数据写在 ~/.dsh/dsh-affection-memory/
 * 根下、不分 profile，所以读到的是所有人格共用的一份。
 * 这对多个人格实验意味着「病娇能看见抑郁的心事」——
 * 所以它必须比 allowExternal 更明确地打开一次，不能顺手带过去。
 */
export function getSharedAffection() {
  const v = readJson(MEMORY_SOURCE_FILE, {});
  return { allowSharedAffection: v && v.allowSharedAffection === true };
}

export function saveSharedAffection(allow) {
  const cur = readJson(MEMORY_SOURCE_FILE, { source: 'builtin' });
  writeJson(MEMORY_SOURCE_FILE, {
    source: cur && cur.source ? String(cur.source) : 'builtin',
    allowExternal: cur && cur.allowExternal === true,
    allowSharedAffection: !!allow,
    updatedAt: Date.now(),
  });
  return { allowSharedAffection: !!allow };
}

// ── 对话意识来源 ──────────────────────────────────────────────
// 两套完全不同的「谁在说话」：
//   embedded —— 插件自己调 LLM（llm.json 的 key + persona.json + 内置记忆）。默认，完全隔离。
//   session  —— 把话投给一个指定的 DSH 会话，由那个会话应答。
//               这时内置人设 / 内置 API / 内置记忆一律不参与 —— 它们不是那条会话的一部分。
// 两套不混用；切换只影响之后的对话，已经落盘的会话靠 meta.backend 记住自己属于哪边。
const DEFAULT_CONSCIOUSNESS = { mode: 'embedded', sessionId: '', updatedAt: 0 };

export function getConsciousness() {
  const v = readJson(CONSCIOUSNESS_FILE, DEFAULT_CONSCIOUSNESS);
  return {
    mode: v && v.mode === 'session' ? 'session' : 'embedded',
    // 切回内置时也保留上次选的会话：下次切回接入不用重选（只在 session 模式下生效）
    sessionId: String((v && v.sessionId) || '').slice(0, 120),
    updatedAt: Number((v && v.updatedAt) || 0),
  };
}

export function saveConsciousness(patch = {}) {
  const cur = getConsciousness();
  const next = { ...cur, ...patch };
  if (next.mode !== 'embedded' && next.mode !== 'session') {
    throw new Error('mode 只能是 embedded（内置意识）或 session（接入 DSH 会话）');
  }
  const sid = String(next.sessionId || '').trim().slice(0, 120);
  if (next.mode === 'session' && !sid) {
    throw new Error('选择「接入 DSH 会话」时必须指定 sessionId');
  }
  next.sessionId = sid;
  next.updatedAt = Date.now();
  writeJson(CONSCIOUSNESS_FILE, next);
  return next;
}
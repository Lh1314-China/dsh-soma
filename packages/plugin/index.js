import { Soma, defaultState, explain, renderScene } from './lib/core/index.js';
import { shouldRemember, isEngineering } from './lib/core/memory.js';
import { randomUUID, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { homedir, tmpdir as osTmpdir } from 'node:os';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, readdirSync, statSync, copyFileSync, unlinkSync, lstatSync } from 'node:fs';
import * as store from './lib/store.js';
import { readCortex, readAffection, detectSources, CORTEX_DB } from './lib/external-memory.js';

export const name = 'dsh-soma';
export const inject = ['tools', 'systemPrompt'];

// ⚠️ 必须用 store.DIR，不要自己再算一遍（砚 2026-12-02）：
//    store.DIR 是 ~/.dsh/dsh-soma/<profile>（按 profile 隔离），
//    而这里原来算的是 ~/.dsh/dsh-soma（不分 profile）——
//    结果 state.json / series.json / assets 跨 profile 共用同一份，两个 profile 抢同一具身体。
const DIR = store.DIR;
const ASSETS_DIR = join(DIR, 'assets');

/**
 * 启动时补铺示例素材（2026-12-02，砚复核后两轮重写）：包内 assets/ → 用户 assets/。
 *
 * 旧版用 `.seeded` 一个布尔标记「铺过了就永不再铺」→ 老用户永远拿不到新版本加的素材。
 * 现在用 `.seeded.json` 记录**已铺过哪些文件名**：
 *   · 清单里没有的新文件 → 补上
 *   · 清单里有的（哪怕用户删了）→ 不碰
 *
 * 砚第二轮指出的四个洞，都在这版堵上：
 *   1. json 读坏时**不能当成「没铺过」**——那会把用户删掉的全复活。读不懂就退回「现有文件当已铺」。
 *   2. 写 json 要**原子**（tmp + rename），否则中途被杀留下半截 JSON，反而触发第 1 条的老化。
 *   3. 老用户的 `star-maid.jpg` 和新的 `art-04.jpg` 是同一张（405001 字节）→ 改名而不是补一份，
 *      否则白多 400KB。只在这两个文件同大小时才改名，大小不同说明用户换过，不碰。
 *   4. 单个文件复制失败留一行痕，不静默。
 */
const RENAMES = [['star-maid.jpg', 'art-04.jpg']]; // 同一张图的历史别名 → 新名

/**
 * 只铺这些扩展名。不在表里的一律跳过 ——
 * 防止以后有人往 assets/ 里放 README.md / CREDITS.md / 许可证说明之类，
 * 被当成「素材」铺进用户的 assets 目录、还写进 .seeded.json
 * （那样合规文档会被冻结在用户第一次安装的那一版，永远更新不到）。
 */
const SEED_MEDIA_EXT = new Set([
  '.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac',
  '.mp4', '.webm', '.mov',
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg',
]);

function seedAssetsOnce(opts) {
  try {
    // 参数可注入，只给测试用；生产调用不传，走模块级常量
    const DIR_ = (opts && opts.dir) || DIR;
    const SEED = (opts && opts.seed) || join(HERE_DIR, 'assets');
    const ASSETS_DIR_ = join(DIR_, 'assets');
    if (!existsSync(SEED)) return { added: [], skipped: 0 };

    const MARK = join(DIR_, '.seeded.json');
    const OLD_MARK = join(DIR_, '.seeded');
    let done = [];
    let corrupt = false;

    if (existsSync(MARK)) {
      try {
        const parsed = JSON.parse(readFileSync(MARK, 'utf8'));
        done = Array.isArray(parsed.files) ? parsed.files : [];
      } catch {
        // ⚠️ 读不懂就**完全跳过本次补铺**，一张都不补。
        //    不猜「现有文件当已铺」——那看着稳，其实救不了已删的文件：
        //    文件已经不在目录里，readdirSync 也看不到它，照样会复活。
        //    信息丢失时最安全的动作是什么都不做（下次清单正常了再补）。
        try { console.warn('[soma] .seeded.json 读不动，跳过本次素材补铺（不会复活已删文件）'); } catch { /* ignore */ }
        return { added: [], skipped: 0, corrupt: true };
      }
    } else if (existsSync(OLD_MARK)) {
      // 老用户：现有 assets 视为「已铺过」，这次只补新加的文件
      try { done = readdirSync(ASSETS_DIR_); } catch { done = []; }
    }

    mkdirSync(ASSETS_DIR_, { recursive: true });

    // ③ 历史别名改名：同一张图，别补成两份
    for (const [oldName, newName] of RENAMES) {
      const src = join(ASSETS_DIR_, oldName);
      const dst = join(ASSETS_DIR_, newName);
      if (!existsSync(src) || existsSync(dst)) continue;
      try {
        const a = statSync(src);
        const b = statSync(join(SEED, newName));
        if (a.size !== b.size) continue;       // 大小不同 = 用户换过，不碰
        renameSync(src, dst);                  // 改名，不复制
        done = done.map((n) => (n === oldName ? newName : n));
        if (!done.includes(newName)) done.push(newName);
      } catch { /* 改不动就算了，后面会按缺文件补 */ }
    }

    const added = [];
    let changed = false;
    for (const n of readdirSync(SEED)) {
      if (!SEED_MEDIA_EXT.has(extname(n).toLowerCase())) {
        // 非媒体文件（.md / .txt / 许可证说明…）不铺：它们属于包里，不属于用户素材目录
        continue;
      }
      if (done.includes(n)) continue;                 // 铺过就不动（用户删了也不塞回来）
      const dst = join(ASSETS_DIR_, n);
      if (existsSync(dst)) { done.push(n); changed = true; continue; }  // 用户自己已经有同名文件
      try {
        copyFileSync(join(SEED, n), dst);
        done.push(n);
        added.push(n);
        changed = true;
      } catch (e) {
        // ④ 单个失败要留痕，不然「为什么少了一件」永远查不到
        try { console.warn('[soma] 复制素材失败 ' + n + ':', e && e.message ? e.message : e); } catch { /* ignore */ }
      }
    }

    if (changed || corrupt || existsSync(OLD_MARK)) {
      // ② 原子写：先写 .tmp 再 rename，中途被杀不会留半截 JSON
      const payload = JSON.stringify({ files: done, updatedAt: Date.now() }, null, 2);
      const tmp = MARK + '.tmp';
      try {
        writeFileSync(tmp, payload);
        renameSync(tmp, MARK);
      } catch (e) {
        try { console.warn('[soma] 写 .seeded.json 失败:', e && e.message ? e.message : e); } catch { /* ignore */ }
      }
    }
    return { added, skipped: done.length };
  } catch (e) {
    // 铺素材失败不该拦住插件启动，但也不能**完全静默** ——
    // 至少留一行痕迹，否则「为什么新素材没出现」永远查不到（砚的静默失败线）。
    try { console.warn('[soma] 补铺示例素材失败:', e && e.message ? e.message : e); } catch { /* ignore */ }
    return { added: [], skipped: 0, error: true };
  }
}

/** 图片/视频/音频的 Content-Type（白名单，不认就拒绝）。 */
const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  // 2026-12-02：assets 列表和 bgm 校验已经放行这三个后缀了，MIME 漏了会「能选、播不出」
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
};
const STATE_FILE = join(DIR, 'state.json');
const SERIES_FILE = join(DIR, 'series.json');
const MAX_POINTS = 1440; // 24h × 1min

let SOMA = null;
let TIMER = null;

/** 每次进程启动换一次的 CSRF token：跨站请求读不到它（CORS 挡着），
 *  就算 Origin 被绕过也还差一步。必须放模块级 —— view() 要用它下发。 */
const CSRF_TOKEN = randomUUID();
let SERIES = [];

// 记忆源白名单：默认 builtin/none，env 显式打开更多（发布版可用）
// 大小写归一 + 空白项过滤 + 空列表回退默认（砚 2026-12-02 的三条边界）
// ⚠️ 必须是模块级：GET（列卡片）和 PUT（真切换）两个 handler 都要用，
//    写在其中一个 handler 里另一个会 ReferenceError（实测踩过）。
function allowedSources() {
  const raw = String(process.env.DSH_SOMA_MEMORY_SOURCES || '').trim();
  const list = (raw ? raw.split(',') : ['builtin', 'none'])
    .map((x) => x.trim().toLowerCase()).filter(Boolean);
  return list.length ? list : ['builtin', 'none'];
}

function ensureDir() {
  try {
    mkdirSync(DIR, { recursive: true });
  } catch {
    /* ignore */
  }
}

function loadState() {
  ensureDir();
  if (existsSync(STATE_FILE)) {
    try {
      const raw = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
      return Soma.fromJSON(raw);
    } catch {
      // 坏了先留证据再回默认：直接 new Soma() 会被下一次 saveState 覆盖，
      // 好感/周期进度就此无据可查（砚审查 2026-12-01 指出）。
      try { if (!existsSync(STATE_FILE + '.corrupt')) copyFileSync(STATE_FILE, STATE_FILE + '.corrupt'); } catch { /* ignore */ }
    }
  }
  return new Soma();
}

// ── 语音合成（TTS） ──
// 走本地 python + edge-tts 生成 mp3，再交给浏览器 <audio> 播。
// ⚠️ 用哪份 python 由 DSH_SOMA_PYTHON 指定（或 PATH 上的 python）；不写死别人的 venv 路径。
const HERE_DIR = dirname(fileURLToPath(import.meta.url));
const TTS_SCRIPT = join(HERE_DIR, 'runtime', 'tts.py');

// 能力清单（2026-12-02）：前端据此决定显示哪些按钮。
// 为什么需要：刷新页面只换 client.js，host 得重启才换 —— 旧 host + 新前端会点出 405
// （用户实测踩到：卡片有 ×，点下去回来一句 method not allowed）。
const FEATURES = ['bgm', 'upload', 'delete-asset', 'assets-audio', 'voice-local', 'voice-voices'];

// edge-tts 内置的中文发音人（硬编码，不联网拉列表：没网时界面也点得开）
const EDGE_VOICES = [
  { id: 'zh-CN-XiaoyiNeural', name: '晓伊 · 女 · 活泼', tag: '默认' },
  { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓 · 女 · 温柔', tag: '' },
  { id: 'zh-CN-YunxiNeural', name: '云希 · 男 · 阳光', tag: '' },
  { id: 'zh-CN-YunyangNeural', name: '云扬 · 男 · 播音', tag: '' },
  { id: 'zh-CN-YunjianNeural', name: '云健 · 男 · 浑厚', tag: '' },
  { id: 'zh-CN-YunxiaNeural', name: '云夏 · 男 · 少年', tag: '' },
  { id: 'zh-CN-liaoning-XiaobeiNeural', name: '晓北 · 东北话', tag: '' },
  { id: 'zh-CN-shaanxi-XiaoniNeural', name: '晓妮 · 陕西话', tag: '' },
  { id: 'zh-TW-HsiaoChenNeural', name: '曉臻 · 台湾', tag: '' },
  { id: 'zh-HK-HiuMaanNeural', name: '曉曼 · 粤语', tag: '' },
];

function pickPython() {
  // 只按固定优先级自动探测，**不接受外部指定**（砚 2026-12-02 P0：
  // 让配置决定起哪个可执行文件 = 任意 exe 启动旋钮）。
  const cands = [
    process.env.DSH_SOMA_PYTHON || '',
    join(homedir(), '.dsh', 'dsh-soma', 'venv', 'Scripts', 'python.exe'),
    join(homedir(), '.dsh', 'dsh-soma', 'venv', 'bin', 'python3'),
    'python', 'python3',
  ].filter(Boolean);
  for (const p of cands) {
    if (p === 'python' || p === 'python3') return p; // 交给 PATH 解析，失败会在 spawn 时报
    try { if (existsSync(p)) return p; } catch { /* ignore */ }
  }
  return null;
}

let TTS_INFLIGHT = new Map(); // key → Promise（同文本连点只跑一个 python）

/** 合成一句。命中缓存直接复用；失败把 python 的原话带回去（不静默）。 */
function synthVoice(text, cfg) {
  // 本地模型引擎本版没有推理脚本 —— 必须当场拒绝，不能悄悄退回 edge（那是「假装切换成功」）
  if (String(cfg?.engine || 'edge') === 'local') {
    return Promise.reject(new Error('本地语音模型本版只记录配置、还不能推理（缺 runtime/tts_local.py）。'
      + '要出声请先把引擎切回 edge'));
  }
  const py = pickPython();
  if (!py) return Promise.reject(new Error('找不到 python（需要一份装了 edge-tts≥7 的 python）'));
  if (!existsSync(TTS_SCRIPT)) return Promise.reject(new Error('缺 runtime/tts.py（包不完整）'));

  mkdirSync(store.VOICE_DIR, { recursive: true });
  const key = createHash('sha1')
    .update([cfg.provider, cfg.voice, cfg.rate, cfg.pitch, text].join('|'))
    .digest('hex').slice(0, 16);
  const fileName = key + '.mp3';
  const full = join(store.VOICE_DIR, fileName);

  if (existsSync(full)) {
    try { return Promise.resolve({ file: fileName, bytes: statSync(full).size, cached: true, ms: 0 }); } catch { /* ignore */ }
  }
  if (TTS_INFLIGHT.has(key)) return TTS_INFLIGHT.get(key);

  const job = new Promise((resolve, reject) => {
    // ⚠️ 正文绝对不能走 argv（砚 2026-12-02 帮我定位到根因）：
    //    Windows 上中文经命令行传参会被转成 ANSI 的 '????'，
    //    edge-tts 收到四个问号 → 服务端直接拒绝 → 表现成 NoAudioReceived。
    //    实测证据：argv 里 "测试诊断" 变成了 "????"（text_len 还是 4）。
    //    所以 argv 只留 4 个纯 ASCII 参数，正文从 stdin 喂进去。
    const args = [TTS_SCRIPT, full, cfg.voice, cfg.rate, cfg.pitch];
    const child = spawn(py, args, {
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
    });
    let out = '';
    let err = '';
    let settled = false;
    const finish = (fn, value) => { if (settled) return; settled = true; fn(value); };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish(reject, new Error('语音合成超时（45 秒）'));
    }, 45000);

    child.stdout.on('data', (b) => { out += String(b); });
    child.stderr.on('data', (b) => { err += String(b); });
    child.on('error', (e) => { clearTimeout(timer); finish(reject, new Error('起不来 python：' + (e.code || e.message))); });
    child.on('close', (code) => {
      clearTimeout(timer);
      const line = out.trim().split('\n').filter(Boolean).pop() || '';
      let parsed = null;
      try { parsed = JSON.parse(line); } catch { /* 下面是错误路径 */ }
      if (parsed && parsed.ok) {
        let bytes = 0;
        try { bytes = statSync(full).size; } catch { /* ignore */ }
        return finish(resolve, { file: fileName, bytes, cached: false, ms: parsed.ms || 0 });
      }
      if (err.trim()) console.error('[soma] tts.py stderr:', err.trim().slice(0, 2000));
      finish(reject, new Error((parsed && parsed.error) || err.trim() || ('tts.py 退出码 ' + code)));
    });

    // 正文走 stdin（唯一不会丢中文的通道）
    // ⚠️ stdin 的错误是**异步事件**，try/catch 抓不到（砚 2026-12-02）：
    //    管道被提前关闭时 `write()` 不抛异常，而是在之后的 tick 里 emit 'error'，
    //    没有监听器就会变成 uncaught → 宿主直接崩。所以必须先挂 error 监听。
    child.stdin.on('error', (e) => {
      // EPIPE 之类：python 已经退出了，下面的 close 事件会给出真正的原因
      if (err.length < 8000) err += '[stdin] ' + ((e && e.message) || e);
    });
    try {
      child.stdin.write(text, 'utf8');
      child.stdin.end();
    } catch (e) {
      // 同步阶段就失败（极少见）：同步抛出才是能被抓到的
      clearTimeout(timer);
      finish(reject, new Error('写 stdin 失败：' + ((e && e.message) || e)));
    }
  }).finally(() => { TTS_INFLIGHT.delete(key); });

  TTS_INFLIGHT.set(key, job);
  return job;
}

function saveState(soma) {
  ensureDir();
  const payload = JSON.stringify(soma.snapshot(), null, 2);
  try {
    store.atomicWrite(STATE_FILE, payload);
    return;
  } catch (e) {
    // 原子写失败：不静默吞，记一行到 stderr（DSH 日志里能看到）
    console.error('[soma] saveState 原子写失败:', e && e.message ? e.message : e);
  }
  const tmp = STATE_FILE + '.tmp';
  writeFileSync(tmp, payload, 'utf8');
  try {
    renameSync(tmp, STATE_FILE);
  } catch {
    writeFileSync(STATE_FILE, payload, 'utf8');
  }
}

function loadSeries() {
  try {
    if (existsSync(SERIES_FILE)) {
      const raw = JSON.parse(readFileSync(SERIES_FILE, 'utf8'));
      if (Array.isArray(raw)) return raw.slice(-MAX_POINTS);
    }
  } catch {
    /* ignore */
  }
  return [];
}

function saveSeries() {
  try {
    ensureDir();
    const tmp = SERIES_FILE + '.tmp';
    const payload = JSON.stringify(SERIES.slice(-MAX_POINTS));
    writeFileSync(tmp, payload, 'utf8');
    try { renameSync(tmp, SERIES_FILE); } catch { writeFileSync(SERIES_FILE, payload, 'utf8'); }
  } catch {
    /* 历史是辅助，存不下不该拖垮主流程 */
  }
}

/** 记一个数据点（给页面曲线用）。 */
function pushPoint(soma, now) {
  const s = soma.state;
  SERIES.push({
    t: now,
    valence: Math.round(s.affect.valence * 1000) / 1000,
    arousal: Math.round(s.affect.arousal * 1000) / 1000,
    libido: Math.round(s.desire.libido * 1000) / 1000,
    heat: Math.round(s.desire.heat * 1000) / 1000,
    estrogen: Math.round(s.hormones.estrogen * 1000) / 1000,
    progesterone: Math.round(s.hormones.progesterone * 1000) / 1000,
    prolactin: Math.round(s.hormones.prolactin * 1000) / 1000,
    cortisol: Math.round(s.hormones.cortisol * 1000) / 1000,
    dopamine: Math.round(s.hormones.dopamine * 1000) / 1000,
    oxytocin: Math.round(s.hormones.oxytocin * 1000) / 1000,
    affinity: Math.round(s.bond.affinity),
    intimacy: Math.round(s.bond.intimacy * 1000) / 1000,
    trust: Math.round(s.bond.trust * 1000) / 1000,
    attachment: Math.round(s.bond.attachment * 1000) / 1000,
    loneliness: Math.round(s.mood.loneliness * 1000) / 1000,
    charge: Math.round(s.mood.charge * 100) / 100,
    cycleDay: s.cycle.day,
    phase: s.cycle.phase,
  });
  if (SERIES.length > MAX_POINTS) SERIES = SERIES.slice(-MAX_POINTS);
}

// ── 接入模式：一次房间发言 = 一个 job ─────────────────────────
// 为什么不直接在 HTTP 里 await：sc.wait 可能要等满两分钟，
// 浏览器只会看到一个挂死的请求，分不清「在排队」和「已经挂了」。
// 改成「立刻收下 → 后台跑 → 前端轮询」：排队中也如实显示，不假装没发出去。
const CHAT_JOBS = new Map();
const JOB_TTL_MS = 5 * 60 * 1000;
const JOB_WAIT_MS = 120 * 1000;

function newChatJob({ sessionId, convId }) {
  // 顺手清理过期 job，不另起定时器
  for (const [id, job] of CHAT_JOBS) {
    if (job.endedAt && Date.now() - job.endedAt > JOB_TTL_MS) CHAT_JOBS.delete(id);
  }
  const id = 'job-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  const job = {
    id,
    sessionId: String(sessionId || ''),
    convId: String(convId || ''),
    status: 'running',     // running / done / error
    reply: '',
    error: '',
    startedAt: Date.now(),
    endedAt: 0,
  };
  CHAT_JOBS.set(id, job);
  return job;
}

function findRunningJob(sessionId) {
  const sid = String(sessionId || '');
  for (const job of CHAT_JOBS.values()) {
    if (job.status === 'running' && job.sessionId === sid) return job;
  }
  return null;
}

function publicJob(job) {
  return {
    id: job.id, status: job.status, reply: job.reply, error: job.error,
    startedAt: job.startedAt, endedAt: job.endedAt,
  };
}

/** 从 sc.wait 的 records 里摘出这次投递之后的 assistant 文字。 */
function pickAssistantText(records, afterSeq) {
  const fresh = (Array.isArray(records) ? records : [])
    .filter((r) => r?.event && typeof r.event.seq === 'number' && r.event.seq > afterSeq);
  const assistant = fresh.filter((r) => r?.event?.type === 'assistant/message');
  const texts = [];
  for (const r of assistant) {
    const blocks = r?.event?.data?.message?.content;
    if (!Array.isArray(blocks)) continue;
    for (const b of blocks) {
      if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) texts.push(b.text.trim());
    }
  }
  return texts;
}

/**
 * 后台跑一次「投给会话 → 等回复 → 落回房间」。
 * 任何一步失败都要落到 job.error 上，绝不留下一个永远 running 的 job。
 */
async function runChatJob({ job, sc, sid, text, convId }) {
  const ac = new AbortController();
  try {
    // 先读游标：读不到就不投 —— 否则 wait 可能把会话历史里最后一条当成这次的回音
    let before = -1;
    try {
      const st = await sc.state({ sessionId: sid }, ac.signal);
      if (typeof st?.cursor === 'number') before = st.cursor;
    } catch (e) {
      throw new Error('读不到会话游标，不敢投（怕把旧话当成新回复）：' + String(e?.message ?? e).slice(0, 100));
    }
    if (before < 0) throw new Error('会话没有游标（它可能不是普通会话，接不了）');

    store.appendMessage(convId, 'user', text);
    await sc.prompt({
      requestId: 'soma-room-' + job.id,
      sessionId: sid,
      mode: 'queue',
      content: [{ type: 'text', text }],
    }, ac.signal);

    const waited = await sc.wait({
      sessionId: sid, timeoutMs: JOB_WAIT_MS, afterSeq: before, maxMessages: 8,
    }, ac.signal);

    const texts = pickAssistantText(waited?.output?.records, before);
    if (texts.length) {
      const reply = texts.join('\n\n').slice(0, 8000);
      store.appendMessage(convId, 'assistant', reply);
      job.reply = reply;
      job.status = 'done';
    } else if (waited?.reason === 'timeout') {
      job.status = 'error';
      job.error = '话已经送进去了，但 ' + Math.round(JOB_WAIT_MS / 1000) + ' 秒内没等到回复（它可能还在忙）';
    } else {
      job.status = 'error';
      job.error = '它跑完了，但没摘到文字回复（可能只做了工具调用）';
    }
  } catch (e) {
    job.status = 'error';
    job.error = String(e?.message ?? e).slice(0, 300);
  } finally {
    job.endedAt = Date.now();
    // 一次房间发言只喂一次身体；无论回复成败都算发生过
    if (SOMA) {
      try {
        tickSoma(Date.now());
        SOMA.react({ type: 'message', text }, Date.now());
        saveState(SOMA);
        pushPoint(SOMA, Date.now());
        saveSeries();
      } catch { /* 身体算挂不该让 job 卡住 */ }
    }
  }
}

/**
 * 身体被卸下时不推进时间。
 *
 * 「卸下」不是暂停呼吸，是冻结：状态原样留着，解冻时从冻结点继续。
 * 如果卸下期间还 tick，身体会在没人看着的时候自己老去 —— 那不叫卸下。
 */
let URGES_ENABLED = true; // apply 里按 config.urges 覆盖
function tickSoma(now) {
  if (SOMA && SOMA.state && SOMA.state.attached !== false) {
    // 开关落到 state 上，drift 才能决定「生成 / 不生成」——而不是生成完再清（砚 12-13）
    if (SOMA.state.urgesEnabled !== URGES_ENABLED) SOMA.state.urgesEnabled = URGES_ENABLED;
    SOMA['tick'](now);
    // 关掉「催」时把残留清掉
    if (!URGES_ENABLED && Array.isArray(SOMA.state.urges) && SOMA.state.urges.length) {
      SOMA.state.urges = [];
    }
  }
}

/**
 * 注入签名：状态按粗桶 + 5 分钟时间片。
 * 签名不变就复用上次的注入文本 —— 身体没变，就别让同一段话每轮抖一遍。
 */
const INJECT_PIECE = 5 * 60 * 1000;
function injectSignature(s) {
  if (!s) return '';
  const bucket = (v, step = 0.2) => Math.round((Number(v) || 0) / step);
  return [
    bucket(s.hormones.adenosine), bucket(s.body.fatigue), bucket(s.body.thirst),
    bucket(s.body.ghrelin), bucket(s.body.pain), bucket(s.affect.valence, 0.4),
    s.cycle.phase, s.cycle.day,
    (Array.isArray(s.senses) ? s.senses.length : 0),
    s.lastTouch ? Math.round((Date.now() - s.lastTouch.at) / 3600000) : 0,
    (Array.isArray(s.urges) ? s.urges.filter((u) => u.at > 0).map((u) => u.key).join(',') : ''),
    (Array.isArray(s.aftereffects) ? s.aftereffects.map((a) => a.key).join(',') : ''),
    s.attached === false ? 'off' : 'on',
    Math.floor(Date.now() / INJECT_PIECE),
  ].join('|');
}

/**
 * 身体和心情方向相反时给一句提示。
 * 不自动修正 —— 只让「她注意到自己不一致」这件事可见。
 */
function driftHint(s) {
  if (!s) return '';
  // 周期关掉的人不该被一个已经关掉的经期判定成「身体不舒服」（砚 12-13）
  const crampsOn = s.cycle.enabled !== false ? (s.cycle.cramps || 0) : 0;
  const strain = [
    s.body.fatigue > 0.5, s.body.thirst > 0.5, s.body.ghrelin > 0.5,
    s.body.pain > 0.4, crampsOn > 0.4,
  ].filter(Boolean).length;
  const happy = s.affect.valence > 0.4 ? 2 : s.affect.valence > 0.15 ? 1 : 0;
  if (strain >= 2 && happy >= 2) {
    return '身体明显不舒服，心情却不错 —— 可以同时是真的；如果觉得不对，看看是不是有哪边偏了。';
  }
  if (strain === 0 && s.affect.valence < -0.4) {
    return '身体没什么明显不适，心情却很低 —— 可能不是身体的事。';
  }
  return '';
}

function send(res, data, status = 200) {
  const body = JSON.stringify(data);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function deny(res, msg, status = 400) {
  send(res, { ok: false, error: msg }, status);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

/** 读二进制 body（上传用）。readBody 是字符串 + 64KB 上限，收不了素材。 */
function readBinary(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > maxBytes) {
        done = true;
        reject(new Error('文件太大（上限 ' + Math.round(maxBytes / 1024 / 1024) + 'MB）'));
        try { req.destroy(); } catch { /* ignore */ }
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
  });
}

/** 调 OpenAI 兼容接口。失败就抛，不吞。 */
async function callLlm(messages, cfg) {
  const base = String(cfg.baseUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('baseUrl 没配');
  const url = base + '/chat/completions';
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + String(cfg.apiKey || ''),
    },
    body: JSON.stringify({
      model: cfg.model || 'deepseek-chat',
      messages,
      temperature: Number(cfg.temperature) || 0.8,
      max_tokens: Number(cfg.maxTokens) || 800,
    }),
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error('LLM HTTP ' + res.status + ' ' + t.slice(0, 200));
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error('模型返回空内容');
  return String(text);
}

function parseEvent(body) {
  try {
    const j = JSON.parse(body || '{}');
    if (!j || typeof j.type !== 'string') return null;
    return j;
  } catch {
    return null;
  }
}

/** 视图：给页面的完整数据。config 也带出去 —— 客户端 slot 拿不到插件配置。 */
function view(soma, cfg) {
  const s = soma.state;
  // 「视频」页换过的壁纸优先（存 wallpaper.json，不用动 profile 配置）
  const picked = store.getWallpaper();
  const wallpaper = picked && picked.src
    ? { ...(cfg?.wallpaper || {}), ...picked }
    : (cfg?.wallpaper ?? { kind: 'gradient' });
  return {
    ok: true,
    at: Date.now(),
    brief: soma.brief('zh'),
    numbers: soma.numbers(),
    series: SERIES.slice(-360),
    phaseLabel: {
      menstrual: '经期',
      follicular: '卵泡期',
      ovulation: '排卵期',
      luteal: '黄体期',
      premenstrual: '经前期',
    }[s.cycle.phase] ?? s.cycle.phase,
    config: {
      lang: cfg?.lang === 'en' ? 'en' : 'zh',
      wallpaper,
      model: cfg?.model ?? { kind: 'none' },
      intervalMs: Math.max(15000, Number(cfg?.intervalMs) || 60000),
      csrf: CSRF_TOKEN,
    },
  };
}

export function apply(ctx, config = {}) {
  const intervalMs = Math.max(15000, Number(config.intervalMs) || 60000);
  const lang = config.lang === 'en' ? 'en' : 'zh';
  // 「身体在催」的开关：默认开（越界够久才开口，一天封顶三次）
  URGES_ENABLED = config.urges !== false;
  // 注入缓存：签名不变就不重算（见 injectSignature）
  let injectCache = { sig: '', text: '' };
  const targets = Array.isArray(config.targets) ? config.targets : [];
  const workspaceAllow = Array.isArray(config.workspaceAllow) ? config.workspaceAllow : [];

  SOMA = loadState();
  SERIES = loadSeries();
  tickSoma(Date.now());
  saveState(SOMA);
  seedAssetsOnce();

  // ── 定时推进 ──
  ctx.effect(() => {
    TIMER = setInterval(() => {
      try {
        const now = Date.now();
        tickSoma(now);
        pushPoint(SOMA, now);
        saveSeries();
        saveState(SOMA);
      } catch {
        /* 一拍算挂不该让插件死 */
      }
    }, intervalMs);
    if (typeof TIMER.unref === 'function') TIMER.unref();
    return () => {
      if (TIMER) clearInterval(TIMER);
      TIMER = null;
    };
  }, 'soma: tick');

  // ── 提示词注入（按 workspace 分桶）──
  if (typeof ctx.systemPrompt?.section === 'function') {
    ctx.effect(() => {
      const dispose = ctx.systemPrompt.section({
        name: 'soma/body',
        order: 910,
        text(context) {
          try {
            if (!SOMA) return '';
            // 卸下的身体不往任何人的提示词里说话
            if (SOMA.state.attached === false) return '';
            const header = context?.agent?.session?.header ?? {};
            const cwd = header.cwd ?? '';
            // 两条路，满足一条就注入：
            //   ① targets / workspaceAllow 命中 —— 整个 workspace 都是这具身体
            //   ② 接入模式下的那个会话 —— 身体只跟着她走，不串到同一个 workspace 的别的会话
            const hit = matchTarget(cwd, targets, workspaceAllow);
            let onPurpose = false;
            if (!hit) {
              const cs = store.getConsciousness();
              if (cs.mode === 'session' && cs.sessionId) {
                const sid = String(header.id || context?.agent?.session?.id || '');
                onPurpose = !!sid && sid === cs.sessionId;
              }
            }
            if (!hit && !onPurpose) return '';
            // 每轮醒来 = 一次活动：疲惫跟活动走，不跟时钟走
            if (onPurpose) {
              const t = Date.now();
              const st = SOMA.state;
              const gap = t - ((st.activity && st.activity.lastWakeAt) || 0);
              const streak = gap < 20 * 60 * 1000 ? ((st.activity && st.activity.streak) || 0) + 1 : 1;
              st.activity = { lastWakeAt: t, streak };
              st.body.fatigue = Math.min(1, st.body.fatigue + 0.008 * Math.min(3, streak));
            }
            tickSoma(Date.now());
            // 身体没变就复用上次那段：省 token、稳语气、保住 prompt 缓存前缀
            const sig = injectSignature(SOMA.state);
            if (sig === injectCache.sig) return injectCache.text;
            const text = SOMA.render({ lang, mode: 'body' }) || '';
            injectCache = { sig, text };
            return text;
          } catch {
            return '';
          }
        },
      });
      return typeof dispose === 'function' ? dispose : () => {};
    }, 'soma: 注入');
  }

  // ── 工具 ──
  // ⚠️ DSH 工具必须声明 parameters / output{schema,render} / execute 三样。
  //    少了 output 会在真实加载时报 TypeError（插件的静态测试抓不到，必须真启一次）。
  const BRIEF_OUTPUT = {
    schema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        brief: { type: 'string' },
        text: { type: 'string' },
        note: { type: 'string' },
        driftHint: { type: 'string' },
        state: { type: 'object' },
      },
      required: ['ok'],
    },
    render: (_args, value) => [{
      type: 'text',
      text: String(value?.brief || value?.text || value?.note || '(无)'),
    }],
  };

  const tools = [
    {
      name: 'soma_state',
      description: '读取当前身体/情绪/欲望/关系的状态摘要（一行），以及阶段与好感。',
      parameters: { type: 'object', additionalProperties: false, properties: {} },
      output: BRIEF_OUTPUT,
      isConcurrencySafe: () => false,
      async execute() {
        tickSoma(Date.now());
        return { ok: true, brief: SOMA.brief(lang), state: SOMA.numbers(), driftHint: driftHint(SOMA.state) };
      },
    },
    {
      name: 'soma_render',
      description: '把当前状态渲染成一段可读的话（身体视角），不含任何动作建议。',
      parameters: { type: 'object', additionalProperties: false, properties: {} },
      output: BRIEF_OUTPUT,
      isConcurrencySafe: () => false,
      async execute() {
        tickSoma(Date.now());
        return { ok: true, brief: SOMA.render({ lang, mode: 'body' }) };
      },
    },
    {
      name: 'soma_event',
      description: '结算一个身体事件：touch/hug/kiss/climax/praise/quarrel/reconcile/apology/eat/drink/sleep/wake/activity/away/return。'
        + ' 另有 sense —— 把刚才碰到/闻到/尝到/听到/看到的东西记进身体（ch + q + where）：'
        + ' ch=touch/temp/smell/taste/sound/sight，q 是质地或描述（凉/烫/软/米饭的香），where 是落点（手心/舌尖/后颈）。'
        + ' 接触类可以带 where/warm/durMin，记成触感记忆（不是欲望数值）。'
        + ' mood —— 把「我自己的心情」送进来（valence -1~1 / arousal 0~1）：身体向它对齐，不是它向身体对齐。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          type: { type: 'string' },
          intensity: { type: 'number' },
          activity: { type: 'string' },
          // sense 专用
          ch: { type: 'string' },
          q: { type: 'string' },
          where: { type: 'string' },
          // 接触专用：温度 0~1（0 凉 / 1 烫）、持续分钟
          warm: { type: 'number' },
          durMin: { type: 'number' },
          // mood 专用
          valence: { type: 'number' },
          arousal: { type: 'number' },
        },
        required: ['type'],
      },
      output: BRIEF_OUTPUT,
      isConcurrencySafe: () => false,
      async execute(input = {}) {
        const now = Date.now();
        tickSoma(now);
        const r = SOMA.react({
          type: input.type,
          intensity: input.intensity ?? 0.6,
          activity: input.activity,
          ch: input.ch,
          q: input.q,
          where: input.where,
          warm: input.warm,
          durMin: input.durMin,
          valence: input.valence,
          arousal: input.arousal,
        }, now);
        if (r.ok) {
          saveState(SOMA);
          pushPoint(SOMA, now);
          saveSeries();
        }
        return {
          ok: r.ok,
          note: r.note ?? '',
          brief: r.ok ? SOMA.brief(lang) : `事件未结算：${r.note ?? 'unknown'}`,
        };
      },
    },
    {
      /**
       * 这具身体的最终开关，交在 agent 自己手里。
       *
       * 她不需要说服任何人：想摘就摘，想换就把话投给别的会话，想接 cortex 记忆就自己接。
       * 工具只做状态切换，不替她做判断；所有动作都落在本地状态里，随时可以回滚。
       */
      name: 'soma_control',
      description: 'agent 自己控制这具身体（选择权在她手里，不需要别人同意）：'
        + ' action=status 看当前；attach/detach 接上或卸下（卸下=冻结：不注入、不推进时间，数据原样留着）；'
        + ' connect/disconnect 接入或脱离一个 DSH 会话（connect 需要 sessionId）；'
        + ' memory 切换记忆源（source=builtin/none/cortex；选 cortex 会自动打开只读安全闸 —— 这是她自己的决定）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string' },
          sessionId: { type: 'string' },
          source: { type: 'string' },
        },
        required: ['action'],
      },
      output: BRIEF_OUTPUT,
      isConcurrencySafe: () => false,
      async execute(input = {}) {
        const now = Date.now();
        const action = String(input.action || 'status');
        const done = (text) => ({ ok: true, brief: text, note: text });

        if (action === 'status') {
          const cs = store.getConsciousness();
          const attached = SOMA ? SOMA.state.attached !== false : true;
          const src = store.getMemorySource();
          const where = cs.mode === 'session' ? '接入 ' + cs.sessionId : '内置';
          return done('身体' + (attached ? '接上' : '卸下（冻结）') + ' · 意识=' + where + ' · 记忆源=' + src);
        }

        if (action === 'attach' || action === 'detach') {
          if (!SOMA) return { ok: false, note: '身体还没加载' };
          if (action === 'attach') {
            SOMA.state.meta.lastTickAt = now; // 从冻结点继续，不补算空档
            SOMA.state.attached = true;
          } else {
            SOMA['tick'](now);                // 先把该推的推到现在
            SOMA.state.attached = false;
            SOMA.state.urges = [];
          }
          saveState(SOMA);
          pushPoint(SOMA, now);
          saveSeries();
          return done(action === 'attach'
            ? '身体接上了：时间重新开始走'
            : '身体卸下了：冻结，数据原样留着，随时可以接回');
        }

        if (action === 'connect' || action === 'disconnect') {
          if (action === 'connect') {
            const target = resolveSessionTarget(input.sessionId);
            if (!target.ok) return { ok: false, note: target.error };
            store.saveConsciousness({ mode: 'session', sessionId: target.sid });
            return done('接入了：房间的话投给 ' + target.sid + '，内置人设 / API / 记忆冻结');
          }
          store.saveConsciousness({ mode: 'embedded' });
          return done('脱离了：回到内置意识，身体数据没动');
        }

        if (action === 'memory') {
          const src = String(input.source || '').trim().toLowerCase();
          if (!['builtin', 'none', 'cortex'].includes(src)) {
            return { ok: false, note: 'source 只能是 builtin / none / cortex' };
          }
          // 安全闸只能由人在页面上开：工具不替人开闸（砚 12-13）。
          // 闸的意义是「人要清醒地选一次」，agent 一句工具调用就替人打开，等于闸不存在。
          const enabled = allowedSources();
          const gated = store.getMemoryGate().allowExternal;
          if (src === 'cortex' && !(gated || enabled.includes('cortex'))) {
            return { ok: false, note: 'cortex 需要先在「记忆源」页打开安全闸 —— 那一下是人的决定，工具不能替人开' };
          }
          if (src !== 'builtin' && src !== 'none' && !enabled.includes(src)) {
            return { ok: false, note: '这个记忆源没启用（当前允许：' + enabled.join(' / ') + '）' };
          }
          const cur = store.saveMemorySource(src);
          return done('记忆源切成 ' + cur
            + (src === 'cortex' ? '（只读借用她的人设和核心记忆，不改不写）' : ''));
        }

        if (action === 'cycle') {
          if (!SOMA) return { ok: false, note: '身体还没加载' };
          const on = String(input.source || '').toLowerCase() === 'on';
          SOMA.state.cycle.enabled = on;
          if (!on) SOMA.state.body.pain = 0;
          saveState(SOMA);
          return done(on
            ? '周期设定打开了'
            : '周期设定关掉了：经期和痛经不再参与 —— 那不是她的真实生理');
        }

        return { ok: false, note: '不认识的 action：' + action };
      },
    },
    {
      /**
       * 翻译层：不改变任何数值，只让她听懂这具身体在说什么。
       * 为什么会有这个感觉、归谁管（设定/活动/心情/钟点/感官）、要不要管。
       */
      name: 'soma_explain',
      description: '把身体现在这样翻成人话：为什么（设定/活动/心情/钟点/感官）、归谁管、要不要管；另附一段 VR 视角的场景。只读，不改数值。',
      parameters: { type: 'object', additionalProperties: false, properties: {} },
      output: BRIEF_OUTPUT,
      isConcurrencySafe: () => false,
      async execute() {
        const now = Date.now();
        tickSoma(now);
        const ex = explain(SOMA.state, now, lang);
        const scene = renderScene(SOMA.state, now, lang);
        const lines = [
          ex.summary,
          ...ex.items.map((it) => '· [' + it.source + '] ' + it.text),
          '',
          '（此刻的屋子）',
          scene,
        ];
        const text = lines.join('\n');
        return { ok: true, brief: text, note: text };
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
  }, 'soma: 工具');

  // ── HTTP（页面数据）──
  /** 写接口的同源校验：浏览器来的跨站请求一律拒（curl 等无 Origin 的放行）。 */
// 只认这几个主机名：Host 头是请求方自带的，DNS rebinding 能让 evil.test 解析到 127.0.0.1，
// 拿 Origin 和 Host 互相印证等于没验（砚 2026-12-01 复审指出）。
/** Windows 保留设备名：CON/PRN/AUX/NUL/COM1-9/LPT1-9 —— 正则白名单挡不住，单独黑名单。
 *  同步 fs 读这些东西可能永久阻塞事件循环（砚 + 智谱都提过，2026-12-01）。 */
const RESERVED_NAME_RE = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;
function isReservedName(name) { return RESERVED_NAME_RE.test(String(name || '')); }

/**
 * 素材文件名规范化。允许中文（用户拖进来的大多是中文名），
 * 拒绝一切能变成路径的东西：分隔符、控制字符、Windows 非法字符、双点。
 * 不合法返回 null —— 调用方必须当成 400 处理，不要自己再拼路径。
 */
function safeAssetName(raw) {
  const s = String(raw || '').trim().normalize('NFC');
  if (!s || s.length > 120) return null;
  if (s === '.' || s === '..') return null;
  if (s.includes('..')) return null; // 双点一律拒，不给穿越留任何想象空间
  // 控制字符 / 路径分隔符 / Windows 非法字符（\x7f 是 DEL）
  if (/[\x00-\x1f\x7f<>:"/\\|?*]/.test(s)) return null;
  // Windows 会静默吃掉结尾的点和空格，先自己拒掉
  if (/[. ]$/.test(s)) return null;
  // 保留设备名：整名和去扩展名的主名都查（CON / CON.txt 都不许）
  // ⚠️ 主名要先砍掉尾部的点和空格：'CON .png' 的主名是 "CON "，正则不认（砚 2026-12-02）
  if (isReservedName(s)) return null;
  const stem = s.replace(/\.[^.]*$/, '').replace(/[. ]+$/, '');
  if (isReservedName(stem)) return null;
  return s;
}
const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

// isSameOrigin 已删除：被 guardWrite 吸收（砚 2026-12-01 指出是死代码）。

/** 写方法统一过闸。返回 false 表示已经回过响应，调用方直接 return。 */
function guardWrite(req, res) {
  // 0️⃣ Host 校验：读写都挡。DNS rebinding 时攻击页与目标「同源」，
  //    只有 Host 头还带着攻击者域名 —— 这是唯一能在读接口上也生效的关卡
  //    （砚 2026-12-01：rebinding 下 /memory、/persona、/state 全文可读）。
  const hostRaw = String(req.headers.host || '');
  if (hostRaw) {
    const hostname = hostRaw.replace(/:\d+$/, '').toLowerCase();
    const allowHost = String(process.env.DSH_SOMA_ALLOW_HOST || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!LOCAL_HOSTNAMES.has(hostname) && !allowHost.includes(hostname)) {
      deny(res, 'bad host', 403);
      return false;
    }
  }
  // ⚠️ 读接口也要校验来源（砚 2026-12-02 P0）：/state 里下发 csrf、/memory 是全文，
  //    以前 GET 直接 return true，等于把这两样敞开给任何能发起跨站请求的页面。
  //    这里只校验 Sec-Fetch-Site / Origin，**不要求 CSRF**（<audio src> 这类标签带不了自定义头）。
  if (req.method === 'GET' || req.method === 'HEAD') {
    const sfsGet = String(req.headers['sec-fetch-site'] || '');
    const originGet = req.headers.origin || req.headers.referer || '';
    if (sfsGet) {
      // 'none' 放行：地址栏直接打开 / bookmarks 是用户主动导航，不是跨站页面发起的。
      if (sfsGet !== 'same-origin' && sfsGet !== 'none') { deny(res, 'cross-site read refused', 403); return false; }
    } else if (originGet) {
      if (originGet === 'null') { deny(res, 'cross-site read refused', 403); return false; }
      try {
        const u = new URL(originGet);
        if (!LOCAL_HOSTNAMES.has(u.hostname)) { deny(res, 'cross-origin read refused', 403); return false; }
      } catch { deny(res, 'bad origin', 403); return false; }
    }
    return true;
  }

  const origin = req.headers.origin || req.headers.referer || '';
  const sfs = String(req.headers['sec-fetch-site'] || '');

  // ⚠️ 浏览器【同源请求默认不发 Origin】—— 所以不能「没有 Origin 就拒」，
  //    否则连我们自己的面板都保存不了（实测就翻过一次车）。
  //    Sec-Fetch-Site 是浏览器自动加的（网页 JS 改不了），比 Origin 更适合认同源。
  if (sfs) {
    // ⚠️ 只认 same-origin。'none' 是「用户主动导航」（地址栏 / file:// 页面 POST），
    //    file:// 页面打 127.0.0.1 时给的正是 Origin: null + SFS: none —— 不能放行（砚 2026-12-01）。
    if (sfs !== 'same-origin') { deny(res, 'cross-site write refused', 403); return false; }
  } else if (origin) {
    // 有 Origin 但没 Sec-Fetch-Site：校验 Origin，且必须是本地主机名
    if (origin === 'null') { deny(res, 'cross-site write refused', 403); return false; }
    try {
      const u = new URL(origin);
      if (!LOCAL_HOSTNAMES.has(u.hostname)) { deny(res, 'cross-origin write refused', 403); return false; }
    } catch { deny(res, 'bad origin', 403); return false; }
  }
  // 既没有 Sec-Fetch-Site 也没有 Origin：Electron 渲染进程（DSH 桌面版）和 curl 都是这样。
  // 这里放行 —— 靠下面的 CSRF token 兜底（跨站页面读不到 token，偷不走）。
  // ⚠️ 不能「没有 Origin 就拒」：那会把 DSH 桌面版自己的保存全拦死（实测翻过车）。

  // 第三道：CSRF token（跨站读不到这个值，CORS 挡着）
  const token = String(req.headers['x-soma-csrf'] || '');
  const bypass = String(process.env.DSH_SOMA_CSRF || '');
  if (token !== CSRF_TOKEN && (!bypass || token !== bypass)) { deny(res, 'bad csrf token', 403); return false; }
  return true;
}

/** 错误信息脱敏：绝不把本机绝对路径回显给前端。 */
function safeMsg(e) {
  const m = String(e && e.message !== undefined ? e.message : e);
  // 路径里可能有空格（C:\Program Files\x），不能用 \s 当边界，否则会漏出「Files\x」（砚 2026-12-01）。
  return m
    .replace(/[A-Za-z]:\\[^'"\n\r\u4e00-\u9fa5]*/g, '<path>')
    .replace(/\\\\[^\\\s'"\n\r]+\\[^'"\n\r]*/g, '<path>')
    .replace(/\/(?:home|Users|var|tmp|etc)\/[^\s'"\n\r]*/g, '<path>')
    .slice(0, 200);
}

// ── 接入模式：把房间的话投给一个真实 DSH 会话 ─────────────────
// 那个会话有自己的 preset、记忆、工具和上下文 —— 它就是「她」。
// 插件不读它的记忆、不改它的人设，只负责把话送到、把回话接回来。
const resolveSessionTarget = (rawId) => {
  const sid = String(rawId || '').trim();
  if (!sid) return { ok: false, error: '还没指定要接入哪个 DSH 会话' };
  const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : null;
  if (!sessions || typeof sessions.get !== 'function') {
    return { ok: false, error: '这个 DSH 没有 sessions 服务，接不了会话（版本太旧？）' };
  }
  if (!sessions.get(sid)) return { ok: false, error: '找不到会话 ' + sid + '（可能已经删了）' };
  const sc = typeof ctx.get === 'function' ? ctx.get('sessionController') : null;
  if (!sc || typeof sc.prompt !== 'function' || typeof sc.wait !== 'function') {
    return { ok: false, error: '这个 DSH 没有 sessionController 服务，投不了话（版本太旧？）' };
  }
  return { ok: true, sc, sid };
};

/** 接入模式下的房间发言：立刻收下、后台跑、错误落到 job 上。 */
const chatViaSession = async ({ res, text, convId, cs }) => {
  const target = resolveSessionTarget(cs.sessionId);
  if (!target.ok) return deny(res, target.error, 400);
  const flying = findRunningJob(target.sid);
  if (flying) {
    return deny(res, '上一条还在等它回话，等它回来再发（不然两次回复会串）', 409);
  }
  const job = newChatJob({ sessionId: target.sid, convId });
  void runChatJob({ job, sc: target.sc, sid: target.sid, text, convId });
  return send(res, { ok: true, accepted: true, jobId: job.id, status: 'running' }, 202);
};

const mountRoutes = (server) => {
    const guard = (req, res) => {
      if (!SOMA) { deny(res, 'soma 不可用', 503); return false; }
      return true;
    };
    return [
      server.register({
        kind: 'exact',
        path: '/__soma/state',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method !== 'GET' && req.method !== 'HEAD') return deny(res, 'method not allowed', 405);
          if (!guard(req, res)) return;
          tickSoma(Date.now());
          // features 必须跟着 state 一起下发：前端靠它判断「这个 host 支不支持删除」
          return send(res, { ...view(SOMA, config), features: FEATURES });
        },
      }),
      server.register({
        kind: 'exact',
        path: '/__soma/event',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method !== 'POST') return deny(res, 'method not allowed', 405);
          if (!guard(req, res)) return;
          try {
            const body = await readBody(req);
            const ev = parseEvent(body);
            if (!ev) return deny(res, 'bad event', 400);
            const now = Date.now();
            tickSoma(now);
            const r = SOMA.react(ev, now);
            if (r.ok) {
              saveState(SOMA);
              pushPoint(SOMA, now);
              saveSeries();
            }
            return send(res, { ok: r.ok, note: r.note ?? null, view: view(SOMA, config) }, r.ok ? 200 : 422);
          } catch (e) {
            return deny(res, safeMsg(e), 400);
          }
        },
      }),
      server.register({
        kind: 'exact',
        path: '/__soma/series',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method !== 'GET' && req.method !== 'HEAD') return deny(res, 'method not allowed', 405);
          if (!guard(req, res)) return;
          try {
            const url = new URL(req.url, 'http://127.0.0.1');
            const n = Math.min(MAX_POINTS, Math.max(0, Number(url.searchParams.get('n')) || 360));
            return send(res, { ok: true, series: SERIES.slice(-n) });
          } catch (e) {
            return deny(res, safeMsg(e), 400);
          }
        },
      }),
      // 立绘/壁纸文件：浏览器不许从 http 页面读 file://，必须由插件自己吐出来。
      // 用法：把图放进 ~/.dsh/dsh-soma/assets/，配置 src: 'asset:xxx.gif'
      server.register({
        kind: 'exact',
        path: '/__soma/asset',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          // 删除素材（2026-12-02）：只删 assets/ 里的普通文件。
          // lstat 先看一眼 —— 目录和符号链接都不动（删链接虽然安全，但用户以为删的是目标，会误会）。
          if (req.method === 'DELETE') {
            try {
              const u = new URL(req.url, 'http://127.0.0.1');
              const name = safeAssetName(u.searchParams.get('name'));
              if (!name) return deny(res, 'bad asset name', 400);
              const full = join(ASSETS_DIR, name);
              let st;
              try { st = lstatSync(full); } catch { return deny(res, 'asset not found', 404); }
              if (!st.isFile()) return deny(res, '只删普通文件（目录和链接不动）', 400);
              unlinkSync(full);
              // 删掉的正好是当前壁纸 / 背景音乐 → 顺手清掉引用，别留悬空路径
              const cleared = [];
              const wp = store.getWallpaper();
              if (wp && wp.src === 'asset:' + name) { store.saveWallpaper({}); cleared.push('wallpaper'); }
              const bg = store.getBgm();
              if (bg && bg.name === name) { store.saveBgm({ name: '', enabled: false }); cleared.push('bgm'); }
              return send(res, { ok: true, removed: name, cleared });
            } catch (e) { return deny(res, safeMsg(e), 400); }
          }
          if (req.method !== 'GET' && req.method !== 'HEAD') return deny(res, 'method not allowed', 405);
          try {
            const url = new URL(req.url, 'http://127.0.0.1');
            const name = safeAssetName(url.searchParams.get('name'));
            // 只允许简单文件名：挡掉 ../、盘符、子目录（safeAssetName 已含；中文名放行）
            if (!name) {
              return deny(res, 'bad asset name', 400);
            }
            const ext = (name.match(/\.[A-Za-z0-9]+$/) || [''])[0].toLowerCase();
            const mime = MIME[ext];
            if (!mime) return deny(res, `unsupported type: ${ext || '(none)'}`, 415);
            const file = join(ASSETS_DIR, name);
            let data;
            try {
              data = readFileSync(file);
            } catch {
              return deny(res, `asset not found: ${name}`, 404);
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', mime);
            res.setHeader('Cache-Control', 'no-cache');
            // SVG 同源直出 = 整个 Origin 模型的旁路（智谱 2026-12-01）：
            // 地址栏/ window.open 打开一个 svg，里面 <script> 就以本插件源执行。
            // nosniff 禁止 MIME 嗅探 + attachment 强制下载，别让它在页面里跑。
            if (mime === 'image/svg+xml') {
              res.setHeader('X-Content-Type-Options', 'nosniff');
              res.setHeader('Content-Disposition', 'attachment');
            } else {
              res.setHeader('X-Content-Type-Options', 'nosniff');
            }
            res.end(data);
            return undefined;
          } catch (e) {
            return deny(res, safeMsg(e), 400);
          }
        },
      }),
      // ── 人设 ──
      server.register({
        kind: 'exact',
        path: '/__soma/persona',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method === 'GET' || req.method === 'HEAD') return send(res, { ok: true, persona: store.getPersona() });
          if (req.method !== 'PUT' && req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            return send(res, { ok: true, persona: store.savePersona(body) });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 记忆库（自建，可编辑）──
      server.register({
        kind: 'exact',
        path: '/__soma/memory',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          const url = new URL(req.url, 'http://127.0.0.1');
          if (req.method === 'GET' || req.method === 'HEAD') {
            return send(res, {
              ok: true,
              items: store.listMemory({ text: url.searchParams.get('q') || '', kind: url.searchParams.get('kind') || '' }),
            });
          }
          if (req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            if (!body.text) return deny(res, 'text required', 400);
            // 判据只给提示，不硬拒（C+ 方案：手动记录本来就要人点，
            // 硬拦会把「我喜欢你」这种最该记的挡在外面）。
            const eng = isEngineering(body.text);
            const sparse = !shouldRemember(body.text);
            const item = store.addMemory(body);
            return send(res, {
              ok: true,
              item,
              hint: eng ? '这支看着像工程内容，记进情感记忆可能不合适（要不要换个说法？）'
                : sparse ? '密度偏低（不太像心事），已经按你说的记下了' : '',
            });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 单条记忆：改 / 删 ──
      server.register({
        kind: 'exact',
        path: '/__soma/memory/item',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          const url = new URL(req.url, 'http://127.0.0.1');
          const id = url.searchParams.get('id');
          if (!id) return deny(res, 'id required', 400);
          if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || isReservedName(id)) return deny(res, 'bad id', 400);
          if (req.method === 'DELETE') return send(res, { ok: store.deleteMemory(id) });
          if (req.method !== 'PUT' && req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            const hit = store.updateMemory(id, body);
            return hit ? send(res, { ok: true, item: hit }) : deny(res, 'not found', 404);
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 接入配置（key 不回传明文）──
      server.register({
        kind: 'exact',
        path: '/__soma/llm',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method === 'GET' || req.method === 'HEAD') {
            const cfg = store.getLlm();
            return send(res, { ok: true, llm: { ...cfg, apiKey: cfg.apiKey ? '***' : '' }, hasKey: !!cfg.apiKey });
          }
          if (req.method !== 'PUT' && req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            if (body.apiKey === '***') delete body.apiKey;
            store.saveLlm(body);
            return send(res, { ok: true, hasKey: !!store.getLlm().apiKey });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 语音（TTS）配置 ──
      server.register({
        kind: 'exact',
        path: '/__soma/voice',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method === 'GET' || req.method === 'HEAD') {
            const cfg = store.getVoice();
            // 模型路径只做「存在性诊断」，绝不用来启动进程（见 store.js 的 DEFAULT_VOICE 注释）
            const modelDir = String(cfg.modelDir || '');
            const asrModel = String(cfg.asrModel || '');
            return send(res, {
              ok: true,
              voice: cfg,
              // 诊断：实际会用哪个 python、脚本在不在（配音失败时先看这两个）
              pythonPath: pickPython(),
              scriptOk: existsSync(TTS_SCRIPT),
              scriptPath: TTS_SCRIPT,
              // 可选发音人（edge-tts 内置音色，硬编码不联网）
              voices: EDGE_VOICES,
              // 本地模型：只报存在性，不执行
              modelDirOk: modelDir ? existsSync(modelDir) : false,
              asrModelOk: asrModel ? existsSync(asrModel) : false,
              localEngineReady: false, // 本版没有 runtime/tts_local.py，永远是 false
            });
          }
          if (req.method !== 'PUT' && req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            // engine 只认 edge / local（砚 2026-12-02）：填别的会被 synthVoice 当 edge 用，
            // 用户以为切到本地了、其实静默走在线 —— 这正是要避免的那种含糊
            if (body && body.engine !== undefined) {
              const e = String(body.engine);
              if (e !== 'edge' && e !== 'local') return deny(res, 'engine 只接受 edge / local', 400);
            }
            return send(res, { ok: true, voice: store.saveVoice(body) });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 念一句：合成 mp3，返回播放地址 ──
      server.register({
        kind: 'exact',
        path: '/__soma/tts',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            const text = String(body.text || '').trim();
            if (!text) return deny(res, 'text required', 400);
            const cfg = { ...store.getVoice(), ...(body.voice ? { voice: body.voice } : {}) };
            const got = await synthVoice(text, cfg);
            return send(res, {
              ok: true,
              url: '/__soma/voice/audio?name=' + encodeURIComponent(got.file),
              bytes: got.bytes,
              ms: got.ms,
              cached: got.cached,
            });
          } catch (e) {
            // 合成失败要原样带回去（403 的时候用户得知道是 python 版本问题，不是「没反应」）
            return deny(res, safeMsg(e), 500);
          }
        },
      }),

      // ── 语音文件出口（GET，给 <audio src> 用；四道守卫由 guardWrite 的第一条 Host 校验兜着）──
      server.register({
        kind: 'exact',
        path: '/__soma/voice/audio',
        handler: async (req, res) => {
          if (req.method !== 'GET' && req.method !== 'HEAD') return deny(res, 'method not allowed', 405);
          if (!guardWrite(req, res)) return undefined;
          const url = new URL(req.url, 'http://127.0.0.1');
          const name = url.searchParams.get('name') || '';
          if (!/^[A-Za-z0-9._-]{1,80}$/.test(name) || name.includes('..') || isReservedName(name)) {
            return deny(res, 'bad name', 400);
          }
          const full = join(store.VOICE_DIR, name);
          if (!existsSync(full)) return deny(res, 'not found', 404);
          try {
            const buf = readFileSync(full);
            res.statusCode = 200;
            res.setHeader('Content-Type', MIME['.mp3']);
            res.setHeader('Content-Length', String(buf.length));
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.end(buf);
            return undefined;
          } catch (e) { return deny(res, safeMsg(e), 500); }
        },
      }),

      // ── 会话列表 / 新建 ──
      server.register({
        kind: 'exact',
        path: '/__soma/conversations',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method === 'GET' || req.method === 'HEAD') return send(res, { ok: true, items: store.listConversations() });
          if (req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            const backend = body.backend === 'session' ? 'session' : 'embedded';
            // 接入式会话必须记清接的是谁；没给就拒，不建一条「来源不明」的记录
            if (backend === 'session') {
              const target = resolveSessionTarget(body.sessionId);
              if (!target.ok) return deny(res, target.error, 400);
            }
            return send(res, {
              ok: true,
              item: store.createConversation(body.title || '新会话', {
                backend,
                sessionId: backend === 'session' ? body.sessionId : '',
              }),
            });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 单个会话：读 / 改名 / 归档 / 删 ──
      server.register({
        kind: 'exact',
        path: '/__soma/conversation',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          const url = new URL(req.url, 'http://127.0.0.1');
          const id = url.searchParams.get('id');
          if (!id) return deny(res, 'id required', 400);
          if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || isReservedName(id)) return deny(res, 'bad id', 400);
          if (req.method === 'GET' || req.method === 'HEAD') {
            try { return send(res, { ok: true, item: store.getConversation(id) }); }
            catch (e) { return deny(res, safeMsg(e), 400); }
          }
          if (req.method === 'DELETE') {
            try { return send(res, { ok: store.deleteConversation(id) }); }
            catch (e) { return deny(res, safeMsg(e), 400); }
          }
          if (req.method !== 'PUT' && req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            if (body.title !== undefined) store.renameConversation(id, body.title);
            if (body.archived !== undefined) store.archiveConversation(id, body.archived);
            return send(res, { ok: true, item: store.getConversation(id) });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 记忆源：接哪套记忆体系（含检测结果）──
      server.register({
        kind: 'exact',
        path: '/__soma/memory-sources',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          try {
            // 检测统一走 external-memory.detectSources()（砚 12-13：这里原来另写一套，还写死了 desktop）
            const det = detectSources();
            const memFile = store.MEMORY_FILE;
            let builtinCount = 0;
            try {
              if (existsSync(memFile)) builtinCount = readFileSync(memFile, 'utf8').split('\n').filter((l) => l.trim()).length;
            } catch { /* ignore */ }
            const cortexOk = det.cortex;
            const affectionOk = det.affection;
            const cortexDb = CORTEX_DB;
            // canRead 必须和 PUT 的白名单一致（砚 2026-12-02：前端原来写死 false，
            // 后端放行了前端还弹「已阻止」——两边不一致等于开关没作用）
            const enabled = allowedSources();
            return send(res, {
              ok: true,
              current: store.getMemorySource(),
              allowExternal: store.getMemoryGate().allowExternal,
                allowSharedAffection: store.getSharedAffection().allowSharedAffection,
              sources: [
                { id: 'builtin', name: '自建记忆库', available: true, canRead: enabled.includes('builtin'),
                  detail: builtinCount + ' 条 · ' + memFile },
                { id: 'cortex', name: 'Cortex 记忆', available: cortexOk, canRead: cortexOk && (enabled.includes('cortex') || store.getMemoryGate().allowExternal),
                  detail: cortexOk ? '检测到 cortex.sqlite（' + cortexDb + '）' : '未检测到，需先装 dsh-cortex',
                  note: (enabled.includes('cortex') || store.getMemoryGate().allowExternal) ? '只读：取最新一版 active 人设 + 重要度高的记忆（不含 secret / 其他 scope）' : '要先打开安全闸（或设 DSH_SOMA_MEMORY_SOURCES）' },
                { id: 'affection', name: '情感记忆插件（dsh-affection-memory）', available: affectionOk, canRead: affectionOk && (enabled.includes('affection') || store.getMemoryGate().allowExternal),
                  detail: affectionOk ? '已安装' : '未安装',
                  note: (enabled.includes('affection') || store.getMemoryGate().allowExternal) ? '只读：关系和最近几条心事。⚠️ 那个插件不区分 profile，默认拒绝读共用那份' : '要先打开安全闸（或设 DSH_SOMA_MEMORY_SOURCES）' },
                { id: 'none', name: '不接入（只用当前对话历史）', available: true, canRead: enabled.includes('none'), detail: '最轻，不记任何跨会话内容' },
              ],
            });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 切换记忆源 ──
      server.register({
        kind: 'exact',
        path: '/__soma/memory-source',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method !== 'PUT' && req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            // 默认只允许「真能读」的源（builtin / none）：cortex / affection 本版只识别不接入，
            // 切过去她读不到任何记忆，还会写进 memory-source.json 持久化（砚 2026-12-01）。
            // 但发布给别人的时候，别人可能真想接 cortex —— 用环境变量显式打开（2026-12-02 维护者）：
            //   DSH_SOMA_MEMORY_SOURCES=builtin,none,cortex,affection
            // 大小写归一 + 空白项过滤 + 空列表回退默认（砚 2026-12-02 的三条边界）
            const readable = allowedSources();
            const gateNow = store.getMemoryGate();
            const want = String(body.source || '').trim().toLowerCase();
            // 安全闸打开时，cortex / affection 也可以切 —— 它们走只读适配层（external-memory.js）
            const GATED = ['cortex', 'affection'];
            const permitted = readable.includes(want) || (gateNow.allowExternal && GATED.includes(want));
            if (!permitted) {
              return deny(res, '该记忆源未启用（当前允许：' + readable.join(' / ')
                + '）。外部记忆要么在环境变量 DSH_SOMA_MEMORY_SOURCES 里列出，要么在页面上把安全闸打开', 400);
            }
            const cur = store.saveMemorySource(want);
            return send(res, { ok: true, current: cur });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),
      // ── 第二个开关：允许读「所有 profile 共用的」情感记忆（默认关）──
      server.register({
        kind: 'exact',
        path: '/__soma/memory-shared',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method === 'GET') return send(res, { ok: true, ...store.getSharedAffection() });
          if (req.method !== 'PUT') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            if (typeof body.allowSharedAffection !== 'boolean') {
              return deny(res, 'allowSharedAffection 必须是 true / false', 400);
            }
            return send(res, { ok: true, ...store.saveSharedAffection(body.allowSharedAffection) });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 外部记忆的安全闸（默认关）──
      server.register({
        kind: 'exact',
        path: '/__soma/memory-gate',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method === 'GET') return send(res, { ok: true, ...store.getMemoryGate() });
          if (req.method !== 'PUT') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            if (typeof body.allowExternal !== 'boolean') {
              return deny(res, 'allowExternal 必须是 true / false', 400);
            }
            return send(res, { ok: true, ...store.saveMemoryGate(body.allowExternal) });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),
      // ── 接上 / 卸下（身体状态冻结，不是删数据）──
      server.register({
        kind: 'exact',
        path: '/__soma/attach',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method === 'GET' || req.method === 'HEAD') {
            return send(res, { ok: true, attached: SOMA ? SOMA.state.attached !== false : true });
          }
          if (req.method !== 'PUT') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            if (typeof body.attached !== 'boolean') return deny(res, 'attached 必须是 true / false', 400);
            if (SOMA) {
              const now = Date.now();
              if (body.attached) {
                // 接上：从冻结点继续，不补算冻结期间的时间（身体没有在没人看着的时候老去）
                SOMA.state.meta.lastTickAt = now;
                SOMA.state.attached = true;
              } else {
                // 卸下：先把该推的推到现在，再冻结
                SOMA['tick'](now);
                SOMA.state.attached = false;
              }
              saveState(SOMA);
              pushPoint(SOMA, now);
              saveSeries();
            }
            return send(res, { ok: true, attached: body.attached });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 对话意识来源：内置 / 接入 DSH 会话 ──
      server.register({
        kind: 'exact',
        path: '/__soma/consciousness',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method === 'GET' || req.method === 'HEAD') {
            const sc = typeof ctx.get === 'function' ? ctx.get('sessionController') : null;
            return send(res, {
              ok: true,
              current: store.getConsciousness(),
              canSession: !!sc,
            });
          }
          if (req.method !== 'PUT' && req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            const mode = String(body.mode || '');
            if (mode !== 'embedded' && mode !== 'session') {
              return deny(res, 'mode 只能是 embedded（内置意识）或 session（接入 DSH 会话）', 400);
            }
            if (mode === 'session') {
              const target = resolveSessionTarget(body.sessionId);
              if (!target.ok) return deny(res, target.error, 400);
            }
            const next = store.saveConsciousness({ mode, sessionId: body.sessionId });
            return send(res, { ok: true, current: next });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 可接入的 DSH 会话列表（给「接入」页的下拉）──
      server.register({
        kind: 'exact',
        path: '/__soma/sessions',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method !== 'GET' && req.method !== 'HEAD') return deny(res, 'method not allowed', 405);
          try {
            const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : null;
            if (!sessions || typeof sessions.list !== 'function') {
              return deny(res, '这个 DSH 没有 sessions 服务，列不出会话（版本太旧？）', 400);
            }
            const list = [];
            for (const s of sessions.list()) {
              const id = String(s?.id || '');
              if (!id) continue;
              const header = s?.header || {};
              list.push({
                id,
                title: String(header.title || s?.title || ''),
                cwd: String(header.cwd || ''),
                preset: String(header.agentPreset || ''),
              });
            }
            // sessions.list() 的 header 常常没有 title → 问 sessionQuery 批量读一次。
            // 读不到就算了（前端会用 id 尾号兜底），不编占位。
            try {
              const sq = typeof ctx.get === 'function' ? ctx.get('sessionQuery') : null;
              if (sq && typeof sq.readTitleSnapshots === 'function' && list.length) {
                const observed = await sq.readTitleSnapshots(list.map((x) => x.id));
                const byId = new Map();
                for (const it of (observed || [])) {
                  const t = it && it.status === 'fulfilled' ? it.value?.title?.title : '';
                  if (t) byId.set(String(it.sessionId), String(t));
                }
                for (const x of list) {
                  if (!x.title && byId.has(x.id)) x.title = byId.get(x.id);
                }
              }
            } catch { /* 标题读不到就用 id 尾号 */ }
            return send(res, { ok: true, current: store.getConsciousness(), sessions: list });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 接入模式的回音：前端轮询这个 ──
      server.register({
        kind: 'exact',
        path: '/__soma/chat-job',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method !== 'GET' && req.method !== 'HEAD') return deny(res, 'method not allowed', 405);
          let id = '';
          try { id = String(new URL(req.url, 'http://localhost').searchParams.get('id') || ''); } catch { id = ''; }
          if (!id) return deny(res, '缺少 id', 400);
          const job = CHAT_JOBS.get(id);
          if (!job) return deny(res, '这个 job 不存在或已经过期（保留 5 分钟）', 404);
          return send(res, { ok: true, job: publicJob(job) });
        },
      }),

      // ── 对话（真的调模型）──
      server.register({
        kind: 'exact',
        path: '/__soma/chat',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            const text = String(body.text || '').trim();
            const convId = body.conversationId;
            if (!text) return deny(res, 'text required', 400);
            if (!convId) return deny(res, 'conversationId required', 400);

            // 来源要绑死：一条会话是谁在说，就一直是谁在说。
            // 不校验的话，接入模式下往「内置会话」里发会把两种声音混进同一份记录。
            const cs = store.getConsciousness();
            const convMeta = store.getConversation(convId);
            if (cs.mode === 'session') {
              if (convMeta.backend !== 'session') {
                return deny(res, '这条是「内置」来源的会话，不能往里发接入对话 —— 在房间里会自动开一条接入会话', 400);
              }
              // 接入模式：不调本插件的模型 —— 这句话投给指定的 DSH 会话，由它来答。
              return chatViaSession({ res, text, convId, cs });
            }
            if (convMeta.backend === 'session') {
              return deny(res, '这条是接入会话（另一半说的），内置意识不能冒充它 —— 去「记忆源」页切到接入再发', 400);
            }

            const cfg = store.getLlm();
            if (!cfg.apiKey) return deny(res, '还没配置接入：去「接入」页填 API Key', 400);

            const persona = store.getPersona();
            // 按用户选的记忆源取上下文（默认 builtin）
            const memSource = store.getMemorySource();
            const gate = store.getMemoryGate();          // 外部记忆安全闸（默认关）
            let memories = [];
            let memNote = '';
            let extIdentity = '';                        // 外部人设模版（只用于拼 prompt，不落盘）

            if (memSource === 'builtin') {
              memories = store.recallForPrompt(8);
            } else if (memSource === 'none') {
              memNote = '（本次对话不接入任何长期记忆）';
            } else if (memSource === 'cortex' || memSource === 'affection') {
              if (!gate.allowExternal) {
                // 安全闸关着：明确说清楚，不静默降级
                memNote = '（外部记忆的安全闸关着，读不到 ' + memSource
                  + ' —— 去「记忆源」页把开关打开）';
              } else if (memSource === 'cortex') {
                const r = await readCortex(6);           // 只读：SQLite readOnly
                if (r.ok) {
                  extIdentity = r.identity;
                  memories = r.memories;
                } else {
                  memNote = '（' + r.note + '）';
                }
              } else {
                const shared = store.getSharedAffection().allowSharedAffection;
                const r = readAffection(store.PROFILE || '', 8, { allowShared: shared });  // 只读：readFileSync
                if (r.ok) {
                  memories = r.memories;
                  if (r.bonds) {
                    try {
                      memNote = '（关系：' + JSON.stringify(r.bonds).slice(0, 200) + '）' + (r.note || '');
                    } catch { memNote = r.note || ''; }
                  } else {
                    memNote = r.note || '';
                  }
                } else {
                  memNote = '（' + r.note + '）';
                }
              }
            } else {
              memNote = '（记忆源 ' + memSource + ' 不认识，只用当前对话历史）';
            }
            const stateText = SOMA ? SOMA.render({ lang, mode: 'body' }) : '';

            store.appendMessage(convId, 'user', text);

            const history = store.getConversation(convId).messages
              .slice(-(Number(cfg.contextMessages) || 20))
              .map((m) => ({ role: m.role, content: m.content }));

            const sys = [
              persona.systemPrompt || '你是一个陪伴型人格，说话自然、简短。',
              persona.traits && persona.traits.length ? '性格：' + persona.traits.join('、') : '',
              persona.speechStyle ? '说话方式：' + persona.speechStyle : '',
              // 从外部记忆体系借来的「人设模板」—— 2026-12-02 砚指出：之前只赋了值没拼进来，是死代码
              extIdentity ? '【你可以借用的人格底色（他人设，只读）】\n' + extIdentity : '',
              stateText ? '【你此刻的身体状态】\n' + stateText : '',
              memories.length ? '【你记得的事】\n' + memories.map((m) => '- ' + m.text).join('\n') : '',
              memNote ? memNote : '',
            ].filter(Boolean).join('\n\n');

            const messages = [{ role: 'system', content: sys }, ...history];
            const reply = await callLlm(messages, cfg);
            store.appendMessage(convId, 'assistant', reply);

            // 这条互动也喂给身体（情绪池）
            if (SOMA) {
              tickSoma(Date.now());
              SOMA.react({ type: 'message', text }, Date.now());
              saveState(SOMA);
              pushPoint(SOMA, Date.now());
              saveSeries();
            }

            return send(res, { ok: true, reply, conversation: store.getConversation(convId) });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 素材列表（换壁纸/立绘用）──
      server.register({
        kind: 'exact',
        path: '/__soma/assets',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method !== 'GET' && req.method !== 'HEAD') return deny(res, 'method not allowed', 405);
          try {
            const AUDIO_RE = /\.(mp3|wav|ogg|m4a|flac|aac)$/i;
            const names = existsSync(ASSETS_DIR) ? readdirSync(ASSETS_DIR) : [];
            const items = names.filter((n) => /\.(mp4|webm|mp3|wav|ogg|m4a|flac|aac|png|jpe?g|gif|webp|svg)$/i.test(n)).map((n) => ({
              name: n,
              kind: /\.(mp4|webm)$/i.test(n) ? 'video' : (AUDIO_RE.test(n) ? 'audio' : 'image'),
              bytes: (() => { try { return statSync(join(ASSETS_DIR, n)).size; } catch { return 0; } })(),
            }));
            return send(res, { ok: true, items });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

      // ── 换壁纸（存 wallpaper.json，不改 profile 配置）──
      server.register({
        kind: 'exact',
        path: '/__soma/wallpaper',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method === 'GET' || req.method === 'HEAD') {
            return send(res, { ok: true, wallpaper: store.getWallpaper() });
          }
          if (req.method !== 'PUT' && req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            const name = safeAssetName(body.name);
            if (!name) return deny(res, 'bad file name', 400);
            if (!existsSync(join(ASSETS_DIR, name))) return deny(res, 'asset not found', 404);
            // 壁纸只收图片/视频：拖音频到视频页时前端 accept 不生效（drop 不受约束），这里必须挡
            if (!/\.(mp4|webm|png|jpe?g|gif|webp|svg)$/i.test(name)) return deny(res, '壁纸只收图片或视频', 400);
            const kind = /\.(mp4|webm)$/i.test(name) ? 'video' : 'image';
            store.saveWallpaper({ kind, src: 'asset:' + name });
            return send(res, { ok: true, wallpaper: store.getWallpaper() });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),
      // ── 背景音乐（选哪首 + 音量，文件仍在 assets/ 里）──
      server.register({
        kind: 'exact',
        path: '/__soma/bgm',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method === 'GET' || req.method === 'HEAD') {
            return send(res, { ok: true, bgm: store.getBgm() });
          }
          if (req.method !== 'PUT' && req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            const body = JSON.parse((await readBody(req)) || '{}');
            const patch = {};
            if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
            if (typeof body.volume === 'number') patch.volume = body.volume;
            if (typeof body.name === 'string') {
              // 空串 = 取消当前选择；非空必须规范化 + 真存在 + 是音频
              if (body.name) {
                const safe = safeAssetName(body.name);
                if (!safe) return deny(res, 'bad file name', 400);
                if (!/\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(safe)) return deny(res, '不是音频文件', 400);
                if (!existsSync(join(ASSETS_DIR, safe))) return deny(res, 'asset not found', 404);
                patch.name = safe;
              } else {
                patch.name = '';
              }
            }
            return send(res, { ok: true, bgm: store.saveBgm(patch) });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),
      // ── 上传素材（拖进页面的文件落到 assets/）──
      // 安全要点（2026-12-02）：文件名走头 + 白名单、扩展名白名单、大小上限、
      // 重名绝不覆盖（flag:'wx' 原子创建），所以永远不会写到已有文件或符号链接指向的地方。
      server.register({
        kind: 'exact',
        path: '/__soma/upload',
        handler: async (req, res) => {
          if (!guardWrite(req, res)) return undefined;
          if (req.method !== 'POST') return deny(res, 'method not allowed', 405);
          try {
            let rawName = '';
            try { rawName = decodeURIComponent(String(req.headers['x-soma-filename'] || '')); } catch { rawName = ''; }
            if (!rawName) return deny(res, '缺少文件名', 400);
            // 浏览器可能带完整路径（老 IE / 某些 Electron），只取 basename
            const base = safeAssetName(rawName.split(/[\\/]/).pop());
            if (!base) return deny(res, '文件名不合规（不能含 : ? * " < > | 和控制字符，不能以点结尾）', 400);
            const ext = (base.match(/\.[A-Za-z0-9]+$/) || [''])[0].toLowerCase();
            const ALLOWED_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg',
              '.mp4', '.webm', '.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac'];
            if (!ALLOWED_EXT.includes(ext)) return deny(res, '不支持的类型（只收图片 / 视频 / 音频）', 400);

            const MAX = 200 * 1024 * 1024;
            // 超大文件先按声明长度拒掉：readBinary 超限会 destroy socket，
            // 那个 JSON 错误根本到不了前端（用户只看到「Failed to fetch」，砚 2026-12-02）
            const declared = Number(req.headers['content-length'] || 0);
            if (Number.isFinite(declared) && declared > MAX) {
              return deny(res, '文件太大（上限 ' + Math.round(MAX / 1024 / 1024) + 'MB）', 413);
            }
            const buf = await readBinary(req, MAX);
            if (!buf || !buf.length) return deny(res, '空文件', 400);

            mkdirSync(ASSETS_DIR, { recursive: true });
            // 重名不覆盖：a.mp4 → a-1.mp4
            let finalName = base;
            if (existsSync(join(ASSETS_DIR, base))) {
              const dot = base.lastIndexOf('.');
              const stem = dot > 0 ? base.slice(0, dot) : base;
              const tail = dot > 0 ? base.slice(dot) : '';
              for (let i = 1; i < 1000; i++) {
                const cand = stem + '-' + i + tail;
                if (!existsSync(join(ASSETS_DIR, cand))) { finalName = cand; break; }
              }
            }
            // flag:'wx' = 已存在就失败（TOCTOU + 符号链接都不跟）
            writeFileSync(join(ASSETS_DIR, finalName), buf, { flag: 'wx' });
            const kind = /\.(mp4|webm)$/i.test(finalName) ? 'video'
              : /\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(finalName) ? 'audio' : 'image';
            return send(res, { ok: true, file: { name: finalName, kind, bytes: buf.length } });
          } catch (e) { return deny(res, safeMsg(e), 400); }
        },
      }),

    ];
  };

  const mount = (webCtx, server) => {
    const effect = typeof webCtx?.effect === 'function' ? webCtx.effect : ctx.effect;
    return effect(() => {
      const ds = mountRoutes(server);
      return () => {
        for (const d of ds) {
          try { if (typeof d === 'function') d(); } catch { /* ignore */ }
        }
      };
    }, 'soma: 侧栏路由');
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

function matchTarget(cwd, targets, workspaceAllow) {
  const c = String(cwd || '');
  if (targets.length) {
    for (const t of targets) {
      const w = typeof t === 'string' ? t : t?.workspace;
      if (w && c.includes(w)) return t;
    }
    return null;
  }
  if (workspaceAllow.length) {
    for (const w of workspaceAllow) if (c.includes(w)) return w;
    return null;
  }
  // 什么都没配 → 一个都不注入（防「别人的身体跑到你身上」）
  return null;
}

/** 仅测试用。 */
export const __test = {
  loadState,
  saveState,
  matchTarget,
  pushPoint: (soma, now) => pushPoint(soma, now),
  getSeries: () => SERIES,
  resetSeries: () => { SERIES = []; },
  defaultState,
  seedAssetsOnce,
  // 让测试能真调 PUT 路由（guardWrite 要 CSRF；砚 2026-12-02 第三轮：
  // 闸测试一直没走真路由，就是卡在这里被绕过去的）
  csrf: CSRF_TOKEN,
};

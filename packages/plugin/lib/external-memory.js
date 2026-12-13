/**
 * 外部记忆的**只读**适配层（2026-12-02 加）
 *
 * 读两个来源：
 *   · cortex       —— DSH 的主流记忆体系（SQLite）：人设 + 核心记忆
 *   · affection    —— dsh-affection-memory（JSONL/JSON）：关系 + 心事
 *
 * 三条硬线，写在代码里而不是文档里：
 *   1. **只读**：SQLite 用 `readOnly: true` 打开（写会被数据库直接拒），
 *      文件只用 readFileSync。这个文件里没有任何 write / append / unlink。
 *   2. **读不到就说清原因**，不静默返回空数组（否则用户只会看到「怎么没反应」）。
 *   3. **只取人设和核心记忆**，不把整库搬进上下文（cortex 有 3800+ 条痕迹）。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const HOME = homedir();
// 路径可覆盖：别人的 cortex 不一定装在 ~/.dsh 下（发布版兼容，2026-12-13）
export const CORTEX_DB = process.env.DSH_SOMA_CORTEX_DB
  || join(HOME, '.dsh', 'cortex-memory', 'cortex.sqlite');
export const AFFECTION_DIR = process.env.DSH_SOMA_AFFECTION_DIR
  || join(HOME, '.dsh', 'dsh-affection-memory');

/** 每条记忆截断到这么长，防止一条长文把上下文吃光。 */
const MAX_ITEM = 220;

function clip(s, n = MAX_ITEM) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

/**
 * 读 cortex：最新一版 active 人设 + 该 scope 下 importance 最高的若干条痕迹。
 *
 * 2026-12-02 砚复核后加的三道过滤（不加就会读串）：
 *   · scope_id   —— cortex 里有 global / agency / minecraft / personal 四个 scope，
 *                   不加就是跨 scope 混读，可能把别的人格的人设当自己的
 *   · status     —— identity_versions 有 active / superseded，不加可能取到已废弃的版本
 *   · sensitivity —— traces 里有 secret，不加会把它读进 prompt
 *
 * 返回 { ok, identity, memories, note, scope }
 */
export async function readCortex(limit = 6, opts = {}) {
  const scope = String((opts && opts.scope) || 'global');
  const dbPath = (opts && opts.dbPath) || CORTEX_DB;   // 注入只给测试用
  if (!existsSync(dbPath)) {
    return { ok: false, identity: '', memories: [], note: '没找到 cortex 数据库（' + dbPath + '）', scope };
  }
  let DatabaseSync;
  try {
    // node:sqlite：v22.5 加入，22.5–22.12 仍需 --experimental-sqlite，22.13 起免 flag
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch (e) {
    return {
      ok: false, identity: '', memories: [], scope,
      note: '当前 Node 不支持 node:sqlite（需要 22.13+；22.5–22.12 要加 --experimental-sqlite），读不了 cortex：' + (e && e.message ? e.message : e),
    };
  }

  // 缺 -shm 时只读打开会**新建** -shm（砚实测），那就算往 cortex 目录里写文件了 —— 宁可不读
  try {
    if (existsSync(dbPath + '-wal') && !existsSync(dbPath + '-shm')) {
      return {
        ok: false, identity: '', memories: [], scope,
        note: 'cortex 有 -wal 但没有 -shm（DSH 可能没在跑）。只读打开会新建 -shm 文件 —— 为了不往那个目录写任何东西，这次不读',
      };
    }
  } catch { /* ignore */ }

  let db;
  try {
    // ⚠️ readOnly —— 这是「只读」的主要保证；注意它挡不住「缺 shm 时创建 shm」，上面已提前拦
    db = new DatabaseSync(dbPath, { readOnly: true });

    let identity = '';
    let identityErr = '';
    try {
      const row = db.prepare(
        'SELECT version, content FROM identity_versions ' +
        "WHERE scope_id = ? AND status = 'active' ORDER BY version DESC LIMIT 1"
      ).get(scope);
      if (row && row.content) {
        // content 存的是 JSON（narrative / values / boundaries / traits），不是纯文本
        let raw = row.content;
        try {
          const o = JSON.parse(raw);
          const parts = [];
          if (o.narrative) parts.push(String(o.narrative));
          if (Array.isArray(o.traits) && o.traits.length) parts.push('性格：' + o.traits.join('、'));
          if (Array.isArray(o.values) && o.values.length) parts.push('价值：' + o.values.join('、'));
          if (Array.isArray(o.boundaries) && o.boundaries.length) parts.push('边界：' + o.boundaries.join('、'));
          if (parts.length) { raw = parts.join('\n'); }
        } catch { /* 不是 JSON 就当纯文本用 */ }
        identity = clip(raw, 900);
      }
    } catch (e) {
      // 表结构不认识/字段改名 → 记下来，别静默当成「没有内容」（砚 12-13）
      identityErr = (e && e.message ? e.message : String(e)).slice(0, 160);
    }

    const memories = [];
    let memErr = '';
    try {
      const rows = db.prepare(
        'SELECT title, summary, content, importance FROM traces ' +
        'WHERE scope_id = ? ' +
        "  AND (sensitivity IS NULL OR sensitivity != 'secret') " +
        "  AND (state IS NULL OR state != 'archived') " +
        'ORDER BY importance DESC, created_at DESC LIMIT ?'
      ).all(scope, Number(limit) || 6);
      for (const r of rows) {
        const body = r.summary || r.content || '';
        if (!body) continue;
        // title 常常就是 summary 的开头，直接拼会出现「XX：XX…」重复一道
        const head = String(r.title || '').trim();
        const dup = head && String(body).trim().startsWith(head);
        memories.push({
          text: clip(dup || !head ? body : head + '：' + body),
          importance: r.importance,
        });
      }
    } catch (e) {
      memErr = (e && e.message ? e.message : String(e)).slice(0, 160);
    }

    db.close();
    const why = [identityErr, memErr].filter(Boolean).join('；');
    if (!identity && memories.length === 0) {
      return {
        ok: false, identity: '', memories: [], scope,
        note: why ? '读 cortex 出错：' + why : 'scope「' + scope + '」下没读到人设或记忆',
      };
    }
    // 部分读到也把错误带出去：别让「一半成功」被当成全好
    return { ok: true, identity, memories, note: why ? '（部分读取有问题：' + why + '）' : '', scope };
  } catch (e) {
    try { if (db) db.close(); } catch { /* ignore */ }
    return { ok: false, identity: '', memories: [], scope, note: '读 cortex 失败：' + (e && e.message ? e.message : e) };
  }
}

/**
 * 读 affection：关系（bonds.json）+ 最近若干条心事（timeline.jsonl）。
 *
 * ⚠️ 这个插件**不分 profile**（它把数据写在 ~/.dsh/dsh-affection-memory/ 根下）。
 * 如果它以后改成按 profile 分子目录，这里会自动优先读子目录；
 * 现在还读根目录，并在 note 里说明「这是所有 profile 共用的一份」——
 * 免得用户以为某个人格的心事是私有的。
 */
export function readAffection(profile, limit = 8, opts = {}) {
  if (!existsSync(AFFECTION_DIR)) {
    return { ok: false, bonds: null, memories: [], note: '没找到情感记忆目录（还没启用这个插件？）' };
  }

  let dir = AFFECTION_DIR;
  let shared = true;
  if (profile) {
    // 净化 profile 名再拼路径（虽然它来自目录名、风险极低）
    const safeProfile = String(profile).replace(/[^A-Za-z0-9._-]/g, '');
    const sub = safeProfile ? join(AFFECTION_DIR, safeProfile) : '';
    if (sub && existsSync(sub)) { dir = sub; shared = false; }
  }
  // ⚠️ 那个插件把数据写在根下，所有 profile 共用一份。
  //    对多人格实验来说，这可能等于「病娇能读到抑郁的心事」——
  //    默认拒绝，除非显式 opt-in。砚 2026-12-02：note 只是告知，数据照样进了 prompt。
  if (shared && !(opts && opts.allowShared)) {
    return {
      ok: false, bonds: null, memories: [], shared: true,
      note: '检测到的是所有 profile 共用的一份情感记忆。为避免人格之间互相看见，默认不读；'
        + '要读请把那个插件改成按 profile 存储，或显式允许共用',
    };
  }

  let bonds = null;
  try {
    const bf = join(dir, 'bonds.json');
    if (existsSync(bf)) bonds = JSON.parse(readFileSync(bf, 'utf8'));
  } catch { /* 坏文件就当没有 */ }

  const memories = [];
  try {
    const tf = join(dir, 'timeline.jsonl');
    if (existsSync(tf)) {
      const lines = readFileSync(tf, 'utf8').split('\n').filter(Boolean);
      for (const line of lines.slice(-(Number(limit) || 8))) {
        try {
          const o = JSON.parse(line);
          const text = o.text || o.content || o.what || o.note || '';
          if (text) memories.push({ text: clip(text), at: o.at || o.at_ms || '' });
        } catch { /* 半截行跳过 */ }
      }
    }
  } catch { /* ignore */ }

  if (!bonds && memories.length === 0) {
    return { ok: false, bonds: null, memories: [], note: '情感记忆目录在，但里面还没有内容' };
  }
  return {
    ok: true, bonds, memories,
    note: shared ? '（该插件不区分 profile，这一份是所有 profile 共用的）' : '',
  };
}

/** 列出 cortex 之外还检测到哪些记忆体系（给界面用，只判断存在性）。 */
export function detectSources() {
  return {
    cortex: existsSync(CORTEX_DB),
    affection: existsSync(AFFECTION_DIR),
  };
}

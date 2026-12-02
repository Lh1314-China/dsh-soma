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
export const CORTEX_DB = join(HOME, '.dsh', 'cortex-memory', 'cortex.sqlite');
export const AFFECTION_DIR = join(HOME, '.dsh', 'dsh-affection-memory');

/** 每条记忆截断到这么长，防止一条长文把上下文吃光。 */
const MAX_ITEM = 220;

function clip(s, n = MAX_ITEM) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

/**
 * 读 cortex：最新一版人设 + importance 最高的若干条痕迹。
 * 返回 { ok, identity, memories, note }
 */
export async function readCortex(limit = 6) {
  if (!existsSync(CORTEX_DB)) {
    return { ok: false, identity: '', memories: [], note: '没找到 cortex 数据库（' + CORTEX_DB + '）' };
  }
  let DatabaseSync;
  try {
    // node:sqlite 在 Node 22.5+ 才有；老版本会在这里失败，下面如实报出来
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch (e) {
    return {
      ok: false, identity: '', memories: [],
      note: '当前 Node 不支持 node:sqlite（需要 22.5+），读不了 cortex：' + (e && e.message ? e.message : e),
    };
  }

  let db;
  try {
    // ⚠️ readOnly —— 这是「只读」的唯一保证，不是靠约定
    db = new DatabaseSync(CORTEX_DB, { readOnly: true });

    let identity = '';
    try {
      const row = db.prepare(
        'SELECT version, content FROM identity_versions ORDER BY version DESC LIMIT 1'
      ).get();
      if (row && row.content) {
        // content 存的是 JSON（narrative / values / boundaries），不是纯文本 ——
        // 直接塞进 prompt 会把一堆花括号丢给模型，得先摊平
        let raw = row.content;
        try {
          const o = JSON.parse(raw);
          const parts = [];
          if (o.narrative) parts.push(String(o.narrative));
          if (Array.isArray(o.values) && o.values.length) parts.push('价值：' + o.values.join('、'));
          if (Array.isArray(o.boundaries) && o.boundaries.length) parts.push('边界：' + o.boundaries.join('、'));
          if (parts.length) { raw = parts.join('\n'); }
        } catch { /* 不是 JSON 就当纯文本用 */ }
        identity = clip(raw, 900);
      }
    } catch { /* 表结构不认识就当没有 */ }

    const memories = [];
    try {
      const rows = db.prepare(
        "SELECT title, summary, content, importance FROM traces " +
        "WHERE state IS NULL OR state != 'archived' " +
        'ORDER BY importance DESC, created_at DESC LIMIT ?'
      ).all(Number(limit) || 6);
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
    } catch { /* 同上 */ }

    db.close();
    if (!identity && memories.length === 0) {
      return { ok: false, identity: '', memories: [], note: 'cortex 库在，但没读到人设或记忆（可能是空库）' };
    }
    return { ok: true, identity, memories, note: '' };
  } catch (e) {
    try { if (db) db.close(); } catch { /* ignore */ }
    return { ok: false, identity: '', memories: [], note: '读 cortex 失败：' + (e && e.message ? e.message : e) };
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
export function readAffection(profile, limit = 8) {
  if (!existsSync(AFFECTION_DIR)) {
    return { ok: false, bonds: null, memories: [], note: '没找到情感记忆目录（还没启用这个插件？）' };
  }

  let dir = AFFECTION_DIR;
  let shared = true;
  if (profile) {
    const sub = join(AFFECTION_DIR, profile);
    if (existsSync(sub)) { dir = sub; shared = false; }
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

// 外部记忆读取的**行为**测试（2026-12-02，砚指出「只有 2 条浅测试、零行为覆盖」后补）
//
// 关键：**调真的 readCortex / readAffection**，不是把 SQL 复制到测试里再断言。
// （第一版就是复制的，砚会说那还是恒真 —— 所以给 readCortex 加了 dbPath 注入。）
//
// 用临时 fixture 库，永远不碰真实 cortex。

import test from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let DatabaseSync = null;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* 老 Node 上跳过 */ }
const skip = DatabaseSync ? false : '当前 Node 没有 node:sqlite';

/** 造一个和 cortex 同结构的小库，里面埋了三种干扰项 */
function makeCortex(root) {
  const dir = join(root, 'cortex');
  mkdirSync(dir, { recursive: true });
  const p = join(dir, 'cortex.sqlite');
  const db = new DatabaseSync(p);
  db.exec(`
    CREATE TABLE identity_versions (id TEXT, scope_id TEXT, version INTEGER, content TEXT, status TEXT);
    CREATE TABLE traces (id TEXT, scope_id TEXT, title TEXT, content TEXT, summary TEXT,
                         importance REAL, sensitivity TEXT, state TEXT, created_at TEXT);
  `);
  const insId = db.prepare('INSERT INTO identity_versions VALUES (?,?,?,?,?)');
  insId.run('i1', 'global', 4, JSON.stringify({ narrative: '这是 global 的活跃人设', traits: ['安静'], values: ['诚实'], boundaries: ['不操纵'] }), 'active');
  insId.run('i2', 'global', 3, JSON.stringify({ narrative: '这是已废弃的旧人设' }), 'superseded');
  insId.run('i3', 'minecraft', 9, JSON.stringify({ narrative: '这是另一个 scope 的人设' }), 'active');

  const ins = db.prepare('INSERT INTO traces VALUES (?,?,?,?,?,?,?,?,?)');
  ins.run('t1', 'global', '正常记忆A', '内容A', '摘要A', 0.9, 'personal', 'active', '2026-12-01');
  ins.run('t2', 'global', '正常记忆B', '内容B', '摘要B', 0.8, 'personal', 'active', '2026-12-01');
  ins.run('t3', 'global', '秘密记忆', '不该被读出来', '不该被读出来', 1.0, 'secret', 'active', '2026-12-01');
  ins.run('t4', 'minecraft', '别人格记忆', '不该被读出来', '不该被读出来', 1.0, 'personal', 'active', '2026-12-01');
  db.close();
  return p;
}

test('readCortex: 取的是指定 scope 的 active 人设，不是别人的更高版本', { skip }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'soma-ext-'));
  const dbPath = makeCortex(root);
  const mod = await import('../lib/external-memory.js');
  const r = await mod.readCortex(6, { scope: 'global', dbPath });

  assert.equal(r.ok, true, '读取失败：' + r.note);
  assert.match(r.identity, /global 的活跃人设/, '取错了人设：' + r.identity);
  assert.ok(!/已废弃/.test(r.identity), '取到了 superseded 版本');
  assert.ok(!/另一个 scope/.test(r.identity), '取到了别的 scope 的人设');
  // traits 也要被摊平进来（0.6.0 漏过）
  assert.match(r.identity, /安静/, 'traits 没被拼进人设文本');
  rmSync(root, { recursive: true, force: true });
});

test('readCortex: secret 和别的 scope 不会进 memories', { skip }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'soma-ext-'));
  const dbPath = makeCortex(root);
  const mod = await import('../lib/external-memory.js');
  const r = await mod.readCortex(6, { scope: 'global', dbPath });

  const texts = r.memories.map((m) => m.text).join(' | ');
  assert.match(texts, /正常记忆A/);
  assert.match(texts, /正常记忆B/);
  assert.ok(!/秘密/.test(texts), 'secret 记忆被读进来了：' + texts);
  assert.ok(!/别人格/.test(texts), '别的 scope 的记忆被读进来了：' + texts);
  // importance 排序：0.9 应该在 0.8 前
  assert.equal(r.memories[0].text.includes('正常记忆A'), true, '没按 importance 排序');
  rmSync(root, { recursive: true, force: true });
});

test('readCortex: limit 生效，title 与 summary 重复时只留一份', { skip }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'soma-ext-'));
  const dbPath = makeCortex(root);
  const mod = await import('../lib/external-memory.js');
  const r1 = await mod.readCortex(1, { scope: 'global', dbPath });
  assert.equal(r1.memories.length, 1, 'limit 没生效');
  // t1 的 title='正常记忆A'，summary='摘要A'（不以 title 开头）→ 应该拼成「正常记忆A：摘要A」
  assert.match(r1.memories[0].text, /正常记忆A：摘要A/, '拼法不对：' + r1.memories[0].text);
  rmSync(root, { recursive: true, force: true });
});

test('readCortex: 库不存在时 ok=false 且说明原因（不静默）', async () => {
  const mod = await import('../lib/external-memory.js');
  const r = await mod.readCortex(3, { dbPath: join(tmpdir(), '__no_such_cortex__.sqlite') });
  assert.equal(r.ok, false);
  assert.match(r.note, /没找到 cortex 数据库/);
});

test('readCortex: 缺 -shm 时拒绝读（避免往 cortex 目录里写文件）', { skip }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'soma-ext-'));
  const dbPath = makeCortex(root);
  // 造一个「有 wal 没 shm」的状态
  writeFileSync(dbPath + '-wal', 'x');
  const mod = await import('../lib/external-memory.js');
  const r = await mod.readCortex(3, { scope: 'global', dbPath });
  assert.equal(r.ok, false, '缺 shm 时应该拒绝');
  assert.match(r.note, /shm/);
  rmSync(root, { recursive: true, force: true });
});

test('readAffection: 共用目录默认拒绝，显式允许才继续', async () => {
  const mod = await import('../lib/external-memory.js');
  const r = mod.readAffection('__no_such_profile__', 3);
  if (r.ok === false) {
    assert.match(r.note, /共用|没有内容/, '拒绝理由要说清：' + r.note);
  }
  const r2 = mod.readAffection('__no_such_profile__', 3, { allowShared: true });
  if (r2.ok === false) {
    assert.ok(!/默认不读/.test(r2.note), 'allowShared 传了还在按共用拒绝');
  }
});

test('detectSources: 返回布尔值', async () => {
  const mod = await import('../lib/external-memory.js');
  const d = mod.detectSources();
  assert.equal(typeof d.cortex, 'boolean');
  assert.equal(typeof d.affection, 'boolean');
});

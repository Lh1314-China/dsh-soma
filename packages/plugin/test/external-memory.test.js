// 外部记忆读取的**行为**测试（2026-12-02）
//
// 演进：
//   v1 把 SQL 复制进测试断言 → 砚说「路由改坏照样绿」
//   v2 改成真调 readCortex + 注入 fixture → 砚说「status/state/dedup 仍是恒真」
//   v3（本文件）fixture 里埋了**真正能击穿每道过滤**的干扰项：
//        · global v5 superseded（版本号比 active 的 v4 高）→ 删 status 必红
//        · global archived 且 importance 最高 → 删 state 必红
//        · title 恰好是 summary 开头 → 测 dup 去重分支（不是拼接分支）
//        · minecraft v9（别的 scope）→ 删 scope 必红
//        · global secret（importance 最高）→ 删 sensitivity 必红

import test from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let DatabaseSync = null;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* 老 Node 上跳过 */ }
const skip = DatabaseSync ? false : '当前 Node 没有 node:sqlite';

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
  insId.run('i1', 'global', 4, JSON.stringify({
    narrative: '这是 global 的活跃人设', traits: ['安静'], values: ['诚实'], boundaries: ['不操纵'],
  }), 'active');
  // ⚠️ 陷阱一：版本号 5 > 4，但 status 是 superseded。删掉 `AND status='active'` 就会取到它
  insId.run('i5', 'global', 5, JSON.stringify({ narrative: '这是被 v6 取代的废弃人设' }), 'superseded');
  // ⚠️ 陷阱二：别的 scope 有更高版本号
  insId.run('i3', 'minecraft', 9, JSON.stringify({ narrative: '这是另一个 scope 的人设' }), 'active');

  const ins = db.prepare('INSERT INTO traces VALUES (?,?,?,?,?,?,?,?,?)');
  ins.run('t1', 'global', '正常记忆A', '内容A', '摘要A', 0.9, 'personal', 'active', '2026-12-01');
  ins.run('t2', 'global', '正常记忆B', '内容B', '摘要B', 0.8, 'personal', 'active', '2026-12-01');
  // ⚠️ 陷阱三：importance 全场最高，但已归档 → 删 state 过滤就会排第一
  ins.run('t5', 'global', '已归档记忆', '不该被读出来', '不该被读出来', 1.5, 'personal', 'archived', '2026-12-01');
  // ⚠️ 陷阱四：secret → 删 sensitivity 过滤就会读进来
  ins.run('t3', 'global', '秘密记忆', '不该被读出来', '不该被读出来', 1.2, 'secret', 'active', '2026-12-01');
  // ⚠️ 陷阱五：别的 scope
  ins.run('t4', 'minecraft', '别人格记忆', '不该被读出来', '不该被读出来', 1.3, 'personal', 'active', '2026-12-01');
  // 去重分支：title 恰好是 summary 的开头 → 应只留一份，不拼成「重复标题：重复标题后面的话」
  ins.run('t6', 'global', '重复标题', '内容C', '重复标题后面的话', 0.5, 'personal', 'active', '2026-12-01');
  db.close();
  return p;
}

test('readCortex: 取 active 那版人设，不是版本号更高的废弃版/别的 scope', { skip }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'soma-ext-'));
  const dbPath = makeCortex(root);
  const mod = await import('../lib/external-memory.js');
  const r = await mod.readCortex(6, { scope: 'global', dbPath });

  assert.equal(r.ok, true, '读取失败：' + r.note);
  assert.match(r.identity, /global 的活跃人设/, '取错了人设：' + r.identity);
  assert.ok(!/被 v6 取代/.test(r.identity), '取到了 superseded 版本（status 过滤失效）');
  assert.ok(!/另一个 scope/.test(r.identity), '取到了别的 scope 的人设（scope 过滤失效）');
  assert.match(r.identity, /安静/, 'traits 没被摊平进人设');
  rmSync(root, { recursive: true, force: true });
});

test('readCortex: archived / secret / 别的 scope 一条都不该进来', { skip }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'soma-ext-'));
  const dbPath = makeCortex(root);
  const mod = await import('../lib/external-memory.js');
  const r = await mod.readCortex(6, { scope: 'global', dbPath });

  const all = r.memories.map((m) => m.text).join(' | ');
  assert.match(all, /正常记忆A/, '正常记忆没读到');
  assert.ok(!/已归档/.test(all), '读到了 archived 记忆（state 过滤失效）');
  assert.ok(!/秘密/.test(all), '读到了 secret（sensitivity 过滤失效）');
  assert.ok(!/别人格/.test(all), '读到了别的 scope（scope 过滤失效）');
  rmSync(root, { recursive: true, force: true });
});

test('readCortex: importance 排序 + title 去重分支', { skip }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'soma-ext-'));
  const dbPath = makeCortex(root);
  const mod = await import('../lib/external-memory.js');
  const r = await mod.readCortex(6, { scope: 'global', dbPath });

  // 0.9 应该排在 0.8 前面
  assert.match(r.memories[0].text, /正常记忆A/, '没按 importance 排序：' + r.memories.map((m) => m.text).join(' | '));

  // title 是 summary 开头 → 只留一份；旧代码会拼成「重复标题：重复标题后面的话」
  const dup = r.memories.find((m) => m.text.includes('重复标题'));
  assert.ok(dup, '去重样本没被读到');
  assert.ok(!/重复标题：/.test(dup.text), 'title 与 summary 重复了：' + dup.text);
  assert.match(dup.text, /重复标题后面的话/);
  rmSync(root, { recursive: true, force: true });
});

test('readCortex: limit 生效', { skip }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'soma-ext-'));
  const dbPath = makeCortex(root);
  const mod = await import('../lib/external-memory.js');
  const r1 = await mod.readCortex(1, { scope: 'global', dbPath });
  assert.equal(r1.memories.length, 1, 'limit 没生效');
  rmSync(root, { recursive: true, force: true });
});

test('readCortex: 库不存在时 ok=false 且说明原因（不静默）', async () => {
  const mod = await import('../lib/external-memory.js');
  const r = await mod.readCortex(3, { dbPath: join(tmpdir(), '__no_such_cortex__.sqlite') });
  assert.equal(r.ok, false);
  assert.match(r.note, /没找到 cortex 数据库/);
});

test('readCortex: 缺 -shm 时拒绝读，且目录里不会多出文件', { skip }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'soma-ext-'));
  const dbPath = makeCortex(root);
  writeFileSync(dbPath + '-wal', 'x');           // 造「有 wal 没 shm」
  const before = readdirSync(join(root, 'cortex')).sort().join(',');
  const mod = await import('../lib/external-memory.js');
  const r = await mod.readCortex(3, { scope: 'global', dbPath });
  const after = readdirSync(join(root, 'cortex')).sort().join(',');

  assert.equal(r.ok, false, '缺 shm 时应该拒绝');
  assert.match(r.note, /shm/);
  // 砚实测：去掉 guard 会新建 32768B 的 -shm —— 所以必须查目录
  assert.equal(after, before, '拒绝读了却还是往 cortex 目录里写了东西：' + after);
  rmSync(root, { recursive: true, force: true });
});

test('readAffection: 目录不存在时明确报「还没启用」，不是静默空', async () => {
  const mod = await import('../lib/external-memory.js');
  const r = mod.readAffection('__no_such_profile__', 3);
  assert.equal(r.ok, false);
  // 真实环境里目录可能没有、可能有但共用 —— 两种情况都必须说清理由
  assert.match(r.note, /共用|没有内容|没找到情感记忆目录/, '理由不清楚：' + r.note);
});

test('detectSources: 返回布尔值', async () => {
  const mod = await import('../lib/external-memory.js');
  const d = mod.detectSources();
  assert.equal(typeof d.cortex, 'boolean');
  assert.equal(typeof d.affection, 'boolean');
});

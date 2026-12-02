import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TMP = mkdtempSync(join(tmpdir(), 'dsh-affection-test-'));
process.env.DSH_AFFECTION_DIR = TMP;

const { __test, apply } = await import('../index.js');
const { record, search, stats, reset, setEnabled } = __test;

function makeCtx() {
  const seen = { tools: [], routes: [] };
  return {
    seen,
    ctx: {
      effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {}; },
      tools: { register(t) { seen.tools.push(t); return () => {}; } },
      get(key) {
        if (key === 'webServer') {
          return { register({ path, handler }) { seen.routes.push({ path, handler }); return () => {}; } };
        }
        return undefined;
      },
      inject() {},
    },
  };
}

test('情感内容会被记录', () => {
  reset();
  const r = record('今天好想你，抱着的时候心是软的');
  assert.equal(r.ok, true);
  assert.ok(r.entry.id);
  assert.equal(stats().total, 1);
});

test('工程内容被拒绝', () => {
  reset();
  const r = record('修复 packages/core/src/index.ts 的 EPERM');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'engineering');
  assert.equal(stats().total, 0);
});

test('密度太低的闲聊不记', () => {
  reset();
  const r = record('嗯');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'density-too-low');
});

test('关闭后不再记录', () => {
  reset();
  record('我喜欢你，晚安');
  const before = stats().total;
  setEnabled(false);
  const r = record('我喜欢你，晚安');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'disabled');
  assert.equal(stats().total, before);
  setEnabled(true);
});

test('搜索按文本与类型过滤', () => {
  reset();
  record('第一次说喜欢你的那天', 'anniversary');
  record('吵架了，后来和好了', 'reconcile');
  record('想你，想你，想你');
  assert.equal(search({ text: '喜欢你' }).length, 1);
  assert.equal(search({ kind: 'reconcile' }).length, 1);
  assert.equal(search({ text: '想你' }).length, 1);
});

test('落盘：timeline.jsonl 有行', () => {
  reset();
  record('抱着你的时候不太想说话');
  const f = join(TMP, 'timeline.jsonl');
  assert.equal(existsSync(f), true);
  const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean);
  assert.ok(lines.length >= 1);
  const last = JSON.parse(lines[lines.length - 1]);
  assert.ok(last.text.includes('抱着'));
});

test('apply 注册工具与路由', () => {
  const { ctx, seen } = makeCtx();
  apply(ctx, { enabled: true });
  assert.equal(seen.tools.length, 6);
  const names = seen.tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    'memory_anniversary',
    'memory_bond',
    'memory_recent',
    'memory_remember',
    'memory_search',
    'memory_switch',
  ]);
  // 2026-12-01 砚的审计：/__affection/stats 和 /__affection/recent 零守卫，
  // ?n=50 能把心事原文吐出去，已整条删除。这里断言「一条路由都不注册」。
  assert.equal(seen.routes.length, 0, '不应再注册任何 HTTP 路由（零守卫的已删）');
});


test('24 小时内重复不再记录', () => {
  reset();
  const a = record('今天好想你，抱着的时候心是软的');
  const b = record('今天好想你，抱着的时候心是软的');
  assert.equal(a.ok, true);
  assert.equal(b.ok, false);
  assert.equal(b.reason, 'duplicate');
});

test('近似但不完全相同的也去重', () => {
  reset();
  record('今天好想你，抱着的时候心是软的');
  const r = record('今天好想你，抱着的时候心是软的。');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'duplicate');
});
test.after(() => {
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
});

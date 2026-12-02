// 记忆源白名单的回归测试（砚 2026-12-02：57 条里 0 条碰 memory-source）
// 真调 handler，不写恒真断言。
import test from 'node:test';
import assert from 'node:assert';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TMP = mkdtempSync(join(tmpdir(), 'soma-memsrc-'));
process.env.DSH_SOMA_DIR = TMP;
process.env.DSH_SOMA_ALLOW_ROOT = TMP;
delete process.env.DSH_SOMA_MEMORY_SOURCES;

const { apply, __test } = await import('../index.js');

function makeCtx() {
  const seen = { tools: [], sections: [], routes: [] };
  const ctx = {
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {}; },
    tools: { register(t) { seen.tools.push(t); return () => {}; } },
    systemPrompt: { section(s) { seen.sections.push(s); return () => {}; } },
    get(key) {
      if (key === 'webServer') {
        return { register({ kind, path, handler }) { seen.routes.push({ kind, path, handler }); return () => {}; } };
      }
      return undefined;
    },
    inject() {},
  };
  return { ctx, seen };
}

function call(handler, req) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { res.headers[k.toLowerCase()] = v; },
      end(body) {
        let payload = null;
        try { payload = JSON.parse(String(body || '')); } catch { payload = String(body || ''); }
        resolve({ status: res.statusCode, payload });
      },
    };
    const csrf = __test && __test.csrf ? __test.csrf : '';
    handler({
      method: 'GET', url: req.url || '/__soma/memory-sources',
      headers: { host: '127.0.0.1:1', 'x-soma-csrf': csrf, ...(req.headers || {}) },
    }, res);
  });
}

function readBody(req, body) {
  // index.js 的 readBody 是内部函数，这里用最小替身：塞一个可读流
  const { Readable } = require('node:stream');
  return Readable.from([Buffer.from(body, 'utf8')]);
}

test('记忆源：默认（无 env）cortex 的 canRead 是 false', async () => {
  delete process.env.DSH_SOMA_MEMORY_SOURCES;
  const { ctx, seen } = makeCtx();
  apply(ctx, {});
  const route = seen.routes.find((r) => r.path === '/__soma/memory-sources');
  assert.ok(route, 'memory-sources 路由必须存在');
  const out = await call(route.handler, {});
  assert.equal(out.status, 200, 'GET 应 200，实际 ' + out.status);
  const cortex = (out.payload.sources || []).find((s) => s.id === 'cortex');
  assert.ok(cortex, 'cortex 卡片必须存在');
  assert.equal(cortex.canRead, false, '默认模式下 cortex 不可读');
});

test('记忆源：设了 env 后 cortex 的 canRead 变 true', async () => {
  process.env.DSH_SOMA_MEMORY_SOURCES = 'builtin,none,CORTEX'; // 故意大写
  const { ctx, seen } = makeCtx();
  apply(ctx, {});
  const route = seen.routes.find((r) => r.path === '/__soma/memory-sources');
  const out = await call(route.handler, {});
  const cortex = (out.payload.sources || []).find((s) => s.id === 'cortex');
  assert.ok(cortex, 'cortex 卡片必须存在');
  assert.equal(cortex.canRead, true, '设了 env（大写 CORTEX）后应可读');
  delete process.env.DSH_SOMA_MEMORY_SOURCES;
});

test('记忆源：空 env 值回退默认（不会把功能锁死）', async () => {
  process.env.DSH_SOMA_MEMORY_SOURCES = ''; // 空串
  const { ctx, seen } = makeCtx();
  apply(ctx, {});
  const route = seen.routes.find((r) => r.path === '/__soma/memory-sources');
  const out = await call(route.handler, {});
  const builtin = (out.payload.sources || []).find((s) => s.id === 'builtin');
  assert.equal(builtin.canRead, true, '空 env 值应回退默认，builtin 仍可读');
  delete process.env.DSH_SOMA_MEMORY_SOURCES;
});

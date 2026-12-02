// 安全闸 / 共用开关的真路由测试（2026-12-02，砚第三轮指出：
// 之前的闸测试是把 index.js 的判断复制到测试里，路由改坏照样绿）
//
// 这里**真调 server 注册的 handler**，走 guardWrite + readBody 全链路。

import test from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const TMP = mkdtempSync(join(tmpdir(), 'soma-gate-'));
process.env.DSH_SOMA_DIR = TMP;
process.env.DSH_SOMA_ALLOW_ROOT = TMP;
delete process.env.DSH_SOMA_MEMORY_SOURCES;

const { apply, __test } = await import('../index.js');

function boot() {
  const seen = { routes: [] };
  const ctx = {
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {}; },
    tools: { register() { return () => {}; } },
    systemPrompt: { section() { return () => {}; } },
    get(k) {
      if (k === 'webServer') {
        return { register({ path, handler }) { seen.routes.push({ path, handler }); return () => {}; } };
      }
      return undefined;
    },
    inject() {},
  };
  apply(ctx);
  const byPath = (p) => seen.routes.find((r) => r.path === p).handler;
  return { byPath };
}

/** 真调 handler，可带 method + body */
function invoke(handler, { method = 'GET', url = '/', body = null } = {}) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { res.headers[k.toLowerCase()] = v; },
      end(chunk) {
        let payload = null;
        try { payload = JSON.parse(String(chunk || '')); } catch { payload = String(chunk || ''); }
        resolve({ status: res.statusCode, payload });
      },
    };
    const csrf = __test && __test.csrf ? __test.csrf : '';
    // ⚠️ req 必须是**流**（readBody 调 req.on），所以直接拿 Readable 当 req 再挂属性；
    //    用 Object.assign(普通对象, 流) 是拿不到 .on 的（踩过一次）。
    const req = Readable.from(body === null ? [] : [Buffer.from(JSON.stringify(body), 'utf8')]);
    req.method = method;
    req.url = url;
    req.headers = { host: '127.0.0.1:1', 'x-soma-csrf': csrf };
    handler(req, res);
  });
}

test('闸：默认关；PUT 打开后 memory-sources 里 allowExternal 变 true（真路由）', async () => {
  const { byPath } = boot();
  const src = byPath('/__soma/memory-sources');
  const gate = byPath('/__soma/memory-gate');

  const before = await invoke(src);
  assert.equal(before.payload.allowExternal, false, '默认必须是关的（否则谁都能读别人记忆）');

  const put = await invoke(gate, { method: 'PUT', body: { allowExternal: true } });
  assert.equal(put.status, 200, 'PUT 闸失败：' + JSON.stringify(put.payload));
  assert.equal(put.payload.allowExternal, true);

  const after = await invoke(src);
  assert.equal(after.payload.allowExternal, true, '闸开了但 GET 还是 false —— 两个 handler 读的不是同一份状态');

  // 关回去，别影响后面的用例
  await invoke(gate, { method: 'PUT', body: { allowExternal: false } });
});

test('闸：非 boolean 拒绝', async () => {
  const { byPath } = boot();
  const gate = byPath('/__soma/memory-gate');
  const r = await invoke(gate, { method: 'PUT', body: { allowExternal: 'yes' } });
  assert.equal(r.status, 400, '字符串 "yes" 不该被当成 true');
});

test('记忆源：闸关时切 cortex 被拒（400），闸开时放行', async () => {
  const { byPath } = boot();
  const src = byPath('/__soma/memory-source');
  const gate = byPath('/__soma/memory-gate');

  await invoke(gate, { method: 'PUT', body: { allowExternal: false } });
  const closed = await invoke(src, { method: 'PUT', body: { source: 'cortex' } });
  assert.equal(closed.status, 400, '闸关着还能切 cortex —— 安全闸没起作用');

  await invoke(gate, { method: 'PUT', body: { allowExternal: true } });
  const open = await invoke(src, { method: 'PUT', body: { source: 'cortex' } });
  assert.equal(open.status, 200, '闸开着却切不过去：' + JSON.stringify(open.payload));

  await invoke(src, { method: 'PUT', body: { source: 'builtin' } });
  await invoke(gate, { method: 'PUT', body: { allowExternal: false } });
});

test('共用开关：PUT 生效，且改记忆源不会把它抹掉', async () => {
  const { byPath } = boot();
  const shared = byPath('/__soma/memory-shared');
  const src = byPath('/__soma/memory-source');
  const srcList = byPath('/__soma/memory-sources');

  const put = await invoke(shared, { method: 'PUT', body: { allowSharedAffection: true } });
  assert.equal(put.status, 200, 'PUT 共用开关失败');
  assert.equal(put.payload.allowSharedAffection, true);

  // 这是 0.6.0 踩过的同类错：saveMemorySource 只带一个字段，把别的悄悄重置
  await invoke(src, { method: 'PUT', body: { source: 'builtin' } });
  const after = await invoke(srcList);
  assert.equal(after.payload.allowSharedAffection, true, 'saveMemorySource 把共用开关重置了');

  await invoke(shared, { method: 'PUT', body: { allowSharedAffection: false } });
});

test('状态文件里三个字段互不覆盖', async () => {
  const { byPath } = boot();
  await invoke(byPath('/__soma/memory-gate'), { method: 'PUT', body: { allowExternal: true } });
  await invoke(byPath('/__soma/memory-shared'), { method: 'PUT', body: { allowSharedAffection: true } });
  await invoke(byPath('/__soma/memory-source'), { method: 'PUT', body: { source: 'none' } });

  const f = join(TMP, 'memory-source.json');
  assert.equal(existsSync(f), true, '状态文件没写出来');
  const o = JSON.parse(readFileSync(f, 'utf8'));
  assert.equal(o.source, 'none');
  assert.equal(o.allowExternal, true, 'source 写入把 allowExternal 覆盖了');
  assert.equal(o.allowSharedAffection, true, 'source 写入把 allowSharedAffection 覆盖了');

  // 复位
  await invoke(byPath('/__soma/memory-gate'), { method: 'PUT', body: { allowExternal: false } });
  await invoke(byPath('/__soma/memory-shared'), { method: 'PUT', body: { allowSharedAffection: false } });
  await invoke(byPath('/__soma/memory-source'), { method: 'PUT', body: { source: 'builtin' } });
});

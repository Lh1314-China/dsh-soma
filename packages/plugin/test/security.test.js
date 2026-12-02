/**
 * 安全回归测试 —— 真调 handler(req, res)，不是数注册数。
 *
 * 砚 2026-12-01 指出：原来的 plugin.test.js 只有 7 条用例，全是注册数 / 注入 / matchTarget，
 * 没有一条真的调用 handler，所以「32 项全绿」和三条致命修复没有关系。
 *
 * v0.2.0 又加了三道：Origin 必填、Sec-Fetch-Site、CSRF token —— 这里全部覆盖。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// ⚠️ 必须在 import 业务模块之前设定数据目录，否则会写到真实的 ~/.dsh/dsh-soma
process.env.DSH_SOMA_DIR = mkdtempSync(join(tmpdir(), 'soma-sec-'));
// 隔离闸要求目录在 BASE_DIR 之下；测试用临时根，显式开逃生口（生产不会设这个）
process.env.DSH_SOMA_ALLOW_ROOT = tmpdir();

const { apply } = await import('../index.js');

function makeCtx() {
  const seen = { tools: [], sections: [], routes: [] };
  const slots = { inject: () => {}, register: () => () => {} };
  const ctx = {
    skills: { register: () => () => {} },
    tools: { register: (t) => { seen.tools.push(t); return () => {}; } },
    systemPrompt: { section: (s) => { seen.sections.push(s); return () => {}; } },
  };
  Object.defineProperty(ctx, 'slots', { value: slots });
  const webServer = { register: (r) => { seen.routes.push(r); return () => {}; } };
  ctx.get = (name) => (name === 'webServer' ? webServer : name === 'slots' ? slots : undefined);
  ctx.effect = (fn) => { const d = fn(); return () => { if (typeof d === 'function') d(); }; };
  ctx.on = () => {};
  return { ctx, seen };
}

function call(route, { method = 'GET', url = '/', body = '', headers = {} } = {}) {
  return new Promise((resolve) => {
    const hr = { status: 0, payload: '' };
    const req = {
      method, url, headers,
      on(ev, fn) {
        if (ev === 'data' && body) fn(Buffer.from(body));
        else if (ev === 'end') fn();
      },
    };
    const res = {
      setHeader() {},
      set statusCode(v) { hr.status = v; },
      get statusCode() { return hr.status; },
      end(s) { hr.payload = s; resolve(hr); },
    };
    try {
      const out = route.handler(req, res);
      if (out && typeof out.then === 'function') {
        out.then((v) => { if (v === undefined && !hr.payload) resolve(hr); })
          .catch((e) => resolve({ status: -1, payload: 'THROW: ' + e.message }));
      }
    } catch (e) {
      resolve({ status: -1, payload: 'THROW: ' + (e?.message ?? e) });
    }
  });
}

const { ctx, seen } = makeCtx();
apply(ctx, { lang: 'zh', targets: [] });

const route = (path) => seen.routes.find((r) => r.path === path);

/** 从 /__soma/state 拿到下发的 CSRF token。 */
let CSRF = '';
async function csrf() {
  if (CSRF) return CSRF;
  const out = await call(route('/__soma/state'), { method: 'GET' });
  try { CSRF = JSON.parse(out.payload).config.csrf; } catch { CSRF = ''; }
  return CSRF;
}

const LOCAL = 'http://127.0.0.1:12345';

test('路由表齐了（21 个）', () => {
  assert.equal(seen.routes.length, 21);
  for (const p of ['/__soma/state', '/__soma/persona', '/__soma/memory', '/__soma/conversation', '/__soma/chat', '/__soma/assets', '/__soma/wallpaper', '/__soma/bgm', '/__soma/upload', '/__soma/voice']) {
    assert.ok(route(p), '缺少路由 ' + p);
  }
});

test('/__soma/state 下发 csrf token', async () => {
  const out = await call(route('/__soma/state'), { method: 'GET' });
  const json = JSON.parse(out.payload);
  assert.ok(json.config && json.config.csrf, 'config.csrf 应该存在');
  assert.ok(json.config.csrf.length >= 16, 'token 不该太短');
});

test('★ 路径穿越：conversation 的 id 被路由层挡住', async () => {
  const r = route('/__soma/conversation');
  for (const bad of ['..%5Cmemory', '../../memory', '..~memory', '..%2Fmemory', 'CON', 'a'.repeat(65)]) {
    const out = await call(r, { method: 'GET', url: '/__soma/conversation?id=' + bad });
    assert.equal(out.status, 400, `id=${bad} 应该被拒，实际 ${out.status}`);
  }
});

test('★ 路径穿越：DELETE 同一批 id 也被挡', async () => {
  const token = await csrf();
  const r = route('/__soma/conversation');
  for (const bad of ['..%5Cmemory', '../../memory']) {
    const out = await call(r, { method: 'DELETE', url: '/__soma/conversation?id=' + bad, headers: { origin: LOCAL, 'x-soma-csrf': token } });
    assert.equal(out.status, 400);
  }
});

test('★★ 没 Origin、没 SFS、也没 csrf → 403（csrf 兜底）', async () => {
  const out = await call(route('/__soma/llm'), { method: 'PUT', url: '/__soma/llm', body: '{"baseUrl":"http://evil.test/v1"}' });
  assert.equal(out.status, 403, '三者都没有必须拒，实际 ' + out.status);
  assert.ok(out.payload.includes('csrf'), '应该落在 csrf 这道：' + out.payload);
});

test('★★ Electron 场景：没 Origin 没 SFS，但有正确 csrf → 放行', async () => {
  // DSH 桌面版（Electron）的 fetch 不带 Origin 也不带 Sec-Fetch-Site。
  // 之前写成「没有 Origin 就拒」→ 把桌面版自己的保存全拦死了（实测翻车）。
  const token = await csrf();
  const out = await call(route('/__soma/llm'), {
    method: 'PUT', url: '/__soma/llm', body: '{"model":"x"}',
    headers: { 'x-soma-csrf': token },
  });
  assert.ok(out.status === 200 || out.status === 400, 'Electron 同源写不该 403，实际 ' + out.status);
});

test('★★ Origin: null → 403', async () => {
  const out = await call(route('/__soma/llm'), { method: 'PUT', url: '/__soma/llm', body: '{}', headers: { origin: 'null' } });
  assert.equal(out.status, 403);
});

test('★★ 跨站 Origin → 403', async () => {
  const out = await call(route('/__soma/llm'), { method: 'PUT', url: '/__soma/llm', body: '{}', headers: { origin: 'http://evil.test' } });
  assert.equal(out.status, 403);
});

test('★★ DNS rebinding：Host 头伪造也不放行', async () => {
  const out = await call(route('/__soma/llm'), { method: 'PUT', url: '/__soma/llm', body: '{}', headers: { origin: 'http://evil.test:40952', host: 'evil.test:40952' } });
  assert.equal(out.status, 403);
});

test('★★ 合法 Origin 但缺 CSRF token → 403', async () => {
  const out = await call(route('/__soma/llm'), { method: 'PUT', url: '/__soma/llm', body: '{"model":"x"}', headers: { origin: LOCAL } });
  assert.equal(out.status, 403, '缺 csrf 应被拒，实际 ' + out.status);
  assert.ok(out.payload.includes('csrf'), '错误信息应提到 csrf：' + out.payload);
});

test('★★ 错 CSRF token → 403', async () => {
  await csrf();
  const out = await call(route('/__soma/llm'), { method: 'PUT', url: '/__soma/llm', body: '{"model":"x"}', headers: { origin: LOCAL, 'x-soma-csrf': 'wrong-token-1234567890' } });
  assert.equal(out.status, 403);
});

test('★ 合法 Origin + 正确 CSRF → 放行', async () => {
  const token = await csrf();
  const out = await call(route('/__soma/llm'), { method: 'PUT', url: '/__soma/llm', body: '{"model":"x"}', headers: { origin: LOCAL, 'x-soma-csrf': token } });
  assert.ok(out.status === 200 || out.status === 400, '合法写不该 403，实际 ' + out.status);
});

test('★★ Sec-Fetch-Site: cross-site → 403（即使 Origin 合法 + token 对）', async () => {
  const token = await csrf();
  const out = await call(route('/__soma/llm'), { method: 'PUT', url: '/__soma/llm', body: '{}', headers: { origin: LOCAL, 'x-soma-csrf': token, 'sec-fetch-site': 'cross-site' } });
  assert.equal(out.status, 403, 'Sec-Fetch-Site cross-site 应被拒，实际 ' + out.status);
});

test('GET 不需要 Origin / CSRF（读接口保持可用）', async () => {
  const out = await call(route('/__soma/persona'), { method: 'GET' });
  assert.equal(out.status, 200);
});

test('★ 所有写路由都有 guard（防止漏网裸 CSRF 入口）', async () => {
  const writeable = new Set(['/__soma/event', '/__soma/persona', '/__soma/memory', '/__soma/memory/item',
    '/__soma/llm', '/__soma/conversations', '/__soma/conversation', '/__soma/chat', '/__soma/wallpaper']);
  for (const r of seen.routes) {
    if (!writeable.has(r.path)) continue;
    const out = await call(r, { method: 'PUT', url: r.path, body: '{}' });
    assert.equal(out.status, 403, `${r.path} 无 Origin 的写应 403，实际 ${out.status}`);
  }
});

test('★ wallpaper 的 name 拒绝 .. / 分隔符 / 保留名', async () => {
  const token = await csrf();
  const r = route('/__soma/wallpaper');
  for (const bad of ['..\\memory.jsonl', '../x.png', 'a/b.png', 'CON.png']) {
    const out = await call(r, { method: 'PUT', url: '/__soma/wallpaper', body: JSON.stringify({ name: bad }), headers: { origin: LOCAL, 'x-soma-csrf': token } });
    assert.equal(out.status, 400, `name=${bad} 应 400，实际 ${out.status}`);
  }
});

test('★ memory append-only：增 / 改 / 删 都真生效', async () => {
  const token = await csrf();
  const h = { origin: LOCAL, 'x-soma-csrf': token };
  const add = await call(route('/__soma/memory'), { method: 'POST', url: '/__soma/memory', body: JSON.stringify({ text: '测试记忆一' }), headers: h });
  assert.equal(add.status, 200);
  const item = JSON.parse(add.payload).item;
  assert.ok(item && item.id, '应该返回新建的记忆 id');

  const list1 = await call(route('/__soma/memory'), { method: 'GET', url: '/__soma/memory' });
  assert.ok(JSON.parse(list1.payload).items.some((x) => x.id === item.id), '新记忆应出现在列表');

  const upd = await call(route('/__soma/memory/item'), { method: 'PUT', url: '/__soma/memory/item?id=' + item.id, body: JSON.stringify({ text: '改过的文字' }), headers: h });
  assert.equal(upd.status, 200);
  assert.equal(JSON.parse(upd.payload).item.text, '改过的文字');

  const del = await call(route('/__soma/memory/item'), { method: 'DELETE', url: '/__soma/memory/item?id=' + item.id, headers: h });
  assert.equal(del.status, 200);

  const list2 = await call(route('/__soma/memory'), { method: 'GET', url: '/__soma/memory' });
  assert.ok(!JSON.parse(list2.payload).items.some((x) => x.id === item.id), '删掉的记忆不该还在');
});

test('★★ DNS rebinding 读攻击：Host 是 evil.test 时 GET 也 403', async () => {
  const out = await call(route('/__soma/persona'), { method: 'GET', headers: { host: 'evil.test' } });
  assert.equal(out.status, 403, 'Host=evil.test 的读应被拒，实际 ' + out.status);
});

test('Host 为 127.0.0.1 时 GET 正常', async () => {
  const out = await call(route('/__soma/persona'), { method: 'GET', headers: { host: '127.0.0.1:40952' } });
  assert.equal(out.status, 200);
});

test('★★ compact 时序：连写 2100 条后，最后几条必须还在文件里', async () => {
  const token = await csrf();
  const h = { origin: LOCAL, 'x-soma-csrf': token };
  const N = 2100; // 超过 COMPACT_MIN_LINES(2000)，必然触发 compact
  for (let i = 0; i < N; i++) {
    const r = await call(route('/__soma/memory'), {
      method: 'POST', url: '/__soma/memory',
      body: JSON.stringify({ text: '批量' + i }), headers: h,
    });
    assert.equal(r.status, 200, `第 ${i} 条写入失败`);
  }
  // 等 setImmediate 里的 compact 落地
  await new Promise((r) => setTimeout(r, 500));
  // ⚠️ 必须读【磁盘】，不能读内存接口：
  //    compact 吃自己的写是「内存有、磁盘没有」，读内存永远测不出来（砚 2026-12-01）
  const disk = readFileSync(join(process.env.DSH_SOMA_DIR, 'memory.jsonl'), 'utf8');
  assert.ok(disk.includes('批量' + (N - 1)), '磁盘上必须还有最后一条（compact 不能吃自己的写）');
  assert.ok(disk.includes('批量0'), '磁盘上第一条也必须还在');
  assert.ok(disk.length > 1000, '文件不该是空的');
});

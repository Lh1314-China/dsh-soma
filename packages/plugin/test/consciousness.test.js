/**
 * 对话意识来源：内置（插件自己说）/ 接入（投给指定 DSH 会话）。
 *
 * 这里测的是「换了一个意识来源」以后最容易坏的五件事：
 *   1. 默认还是内置 —— 老用户什么都不动，行为不变
 *   2. 选了一个不存在的会话 → 明确报错，绝不静默降级成「内置」
 *   3. 接入模式下不走插件自己的 LLM —— 没填 API Key 也能说话
 *   4. 同一条会话不能同时等两个回复 —— 否则两次回复会串
 *   5. 旧会话 meta 没有 backend 字段 → 按 embedded 算，历史不冒充别人
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// ⚠️ 必须在 import 业务模块之前设数据目录
process.env.DSH_SOMA_DIR = mkdtempSync(join(tmpdir(), 'soma-cons-'));
process.env.DSH_SOMA_ALLOW_ROOT = tmpdir();

const { apply } = await import('../index.js');
const store = await import('../lib/store.js');

const SID = 'session-test-1';
const captured = { prompts: [], waits: [] };
let releaseWait = null;

const fakeSc = {
  async state() { return { cursor: 10, running: false }; },
  async prompt(opts) { captured.prompts.push(opts); },
  async wait(opts) {
    captured.waits.push(opts);
    // 挂住，让第二条请求有机会撞上「上一条还在等」
    return new Promise((resolve) => {
      releaseWait = () => resolve({
        reason: 'idle',
        output: {
          records: [
            {
              event: {
                seq: 11,
                type: 'assistant/message',
                data: { message: { content: [{ type: 'text', text: '我在，慢慢说。' }] } },
              },
            },
          ],
        },
      });
    });
  },
};

function makeCtx() {
  const seen = { tools: [], sections: [], routes: [] };
  const sessions = {
    get: (id) => (id === SID ? { id: SID, header: { title: '测试会话', cwd: '/ws' } } : undefined),
    list: () => [{ id: SID, header: { title: '测试会话', cwd: '/ws' } }],
  };
  const slots = { inject: () => {}, register: () => () => {} };
  const ctx = {
    tools: { register: (t) => { seen.tools.push(t); return () => {}; } },
    systemPrompt: { section: (s) => { seen.sections.push(s); return () => {}; } },
  };
  Object.defineProperty(ctx, 'slots', { value: slots });
  const webServer = { register: (r) => { seen.routes.push(r); return () => {}; } };
  ctx.get = (name) => {
    if (name === 'webServer') return webServer;
    if (name === 'slots') return slots;
    if (name === 'sessions') return sessions;
    if (name === 'sessionController') return fakeSc;
    return undefined;
  };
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

let CSRF = '';
async function csrf() {
  if (CSRF) return CSRF;
  const out = await call(route('/__soma/state'), { method: 'GET' });
  try { CSRF = JSON.parse(out.payload).config.csrf; } catch { CSRF = ''; }
  return CSRF;
}

const json = (r) => { try { return JSON.parse(r.payload); } catch { return {}; } };

test('默认是内置意识（老用户行为不变）', async () => {
  const out = await call(route('/__soma/consciousness'), { method: 'GET' });
  assert.equal(out.status, 200);
  assert.equal(json(out).current.mode, 'embedded');
  assert.equal(store.getConsciousness().mode, 'embedded');
});

test('切到接入：不存在的会话明确拒绝，不静默降级', async () => {
  const token = await csrf();
  const out = await call(route('/__soma/consciousness'), {
    method: 'PUT',
    body: JSON.stringify({ mode: 'session', sessionId: 'no-such-session' }),
    headers: { 'x-soma-csrf': token, 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(out.status, 400);
  assert.match(json(out).error, /找不到会话/);
  // 没有偷偷改掉配置
  assert.equal(store.getConsciousness().mode, 'embedded');
});

test('mode 只认 embedded / session', async () => {
  const token = await csrf();
  const out = await call(route('/__soma/consciousness'), {
    method: 'PUT',
    body: JSON.stringify({ mode: 'cortex' }),
    headers: { 'x-soma-csrf': token, 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(out.status, 400);
  assert.match(json(out).error, /mode/);
});

test('接入模式：没配插件 API Key 也能说，回复从会话摘回来', async () => {
  const token = await csrf();
  const put = await call(route('/__soma/consciousness'), {
    method: 'PUT',
    body: JSON.stringify({ mode: 'session', sessionId: SID }),
    headers: { 'x-soma-csrf': token, 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(put.status, 200);
  assert.equal(json(put).current.mode, 'session');

  // 确认插件自己的 LLM 根本没配：如果它偷偷走 embedded，这里会 400
  assert.equal(store.getLlm().apiKey, '');

  const conv = store.createConversation('接入测试', { backend: 'session', sessionId: SID });
  const sent = await call(route('/__soma/chat'), {
    method: 'POST',
    body: JSON.stringify({ conversationId: conv.id, text: '听得见吗' }),
    headers: { 'x-soma-csrf': token, 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(sent.status, 202, '接入模式应该立刻收下（异步），而不是挂着等');
  const jobId = json(sent).jobId;
  assert.ok(jobId, '应该返回 jobId');

  // 单飞：同一会话的第二条会被挡住
  const second = await call(route('/__soma/chat'), {
    method: 'POST',
    body: JSON.stringify({ conversationId: conv.id, text: '再问一句' }),
    headers: { 'x-soma-csrf': token, 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(second.status, 409, '上一条还没回来时不该再投');

  // 投递参数：游标 10、排队模式、正文原样
  assert.equal(captured.prompts.length, 1);
  assert.equal(captured.prompts[0].sessionId, SID);
  assert.equal(captured.prompts[0].mode, 'queue');
  assert.equal(captured.prompts[0].content[0].text, '听得见吗');
  assert.equal(captured.waits[0].afterSeq, 10, '必须从投递前的游标之后等，才不会把旧话当新回复');

  // 放行 → job 完成 → 回复有字
  assert.equal(typeof releaseWait, 'function');
  releaseWait();
  await new Promise((r) => setTimeout(r, 30));

  const poll = await call(route('/__soma/chat-job'), {
    method: 'GET', url: '/__soma/chat-job?id=' + encodeURIComponent(jobId),
  });
  assert.equal(poll.status, 200);
  assert.equal(json(poll).job.status, 'done');
  assert.equal(json(poll).job.reply, '我在，慢慢说。');

  // 房间会话里两条都落了（用户 + 回答），且 meta 记着来源
  const saved = store.getConversation(conv.id);
  assert.deepEqual(saved.messages.map((m) => m.role), ['user', 'assistant']);
  assert.equal(saved.backend, 'session');
});

test('接入模式下身体只注入那一个会话（同 workspace 的别的会话不串）', () => {
  const section = seen.sections[0];
  assert.ok(section, '应该有 soma/body 注入');
  // 前面的用例已经切到 session 模式（SID）
  const hit = section.text({ agent: { session: { header: { id: SID, cwd: '/somewhere-else' } } } });
  assert.equal(typeof hit, 'string');
  assert.ok(hit.length > 0, '目标会话应该收到这具身体的状态');

  const miss = section.text({ agent: { session: { header: { id: 'session-another', cwd: '/same-ws' } } } });
  assert.equal(miss, '', '同一个 workspace 的别的会话不该收到（身体只跟着接入的那个）');
});

test('接上/卸下：卸下的身体不再注入，接上恢复（冻结不是删除）', async () => {
  const token = await csrf();
  const section = seen.sections[0];
  const probe = { agent: { session: { header: { id: SID, cwd: '/x' } } } };

  // 前面已经切到 session 模式（SID）：接上时目标会话能读到身体
  assert.ok(section.text(probe).length > 0, '接上时应该有身体描述');

  const off = await call(route('/__soma/attach'), {
    method: 'PUT',
    body: JSON.stringify({ attached: false }),
    headers: { 'x-soma-csrf': token, 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(off.status, 200);
  assert.equal(json(off).attached, false);
  assert.equal(section.text(probe), '', '卸下后不该再往提示词里说话');

  const bad = await call(route('/__soma/attach'), {
    method: 'PUT',
    body: JSON.stringify({ attached: 'yes' }),
    headers: { 'x-soma-csrf': token, 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(bad.status, 400);

  const back = await call(route('/__soma/attach'), {
    method: 'PUT',
    body: JSON.stringify({ attached: true }),
    headers: { 'x-soma-csrf': token, 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(back.status, 200);
  assert.ok(section.text(probe).length > 0, '接上后应该恢复');
});

test('soma_control：agent 能自己卸下、再接上（选择权在她手里）', async () => {
  const tool = seen.tools.find((t) => t.name === 'soma_control');
  assert.ok(tool, '应该有 soma_control');

  const st = await tool.execute({ action: 'status' });
  assert.equal(st.ok, true);
  assert.match(st.brief, /身体/);

  const off = await tool.execute({ action: 'detach' });
  assert.equal(off.ok, true);
  const st2 = await tool.execute({ action: 'status' });
  assert.match(st2.brief, /卸下/);

  const on = await tool.execute({ action: 'attach' });
  assert.equal(on.ok, true);
  const st3 = await tool.execute({ action: 'status' });
  assert.match(st3.brief, /接上/);
});

test('soma_control：连接不存在的会话不静默成功', async () => {
  const tool = seen.tools.find((t) => t.name === 'soma_control');
  const r = await tool.execute({ action: 'connect', sessionId: 'no-such-session' });
  assert.equal(r.ok, false);
  assert.match(r.note, /找不到会话/);
});

test('旧会话 meta 没有 backend → 按 embedded 算（历史不冒充接入）', () => {
  const meta = store.createConversation('旧会话');
  // 模拟 0.6.x 之前写下的 meta：没有 backend / sessionId（直接覆盖成旧格式）
  const { backend, sessionId, ...legacy } = meta;
  writeFileSync(join(store.CONV_DIR, meta.id + '.meta.json'), JSON.stringify(legacy), 'utf8');
  const back = store.listConversations().find((c) => c.id === meta.id);
  assert.ok(back, '应该还能列出来');
  assert.equal(back.backend, 'embedded');
  assert.equal(back.sessionId, '');
});

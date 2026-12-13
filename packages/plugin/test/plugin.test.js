import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TMP = mkdtempSync(join(tmpdir(), 'dsh-soma-test-'));
process.env.DSH_SOMA_DIR = TMP;
// 隔离闸要求目录在 BASE_DIR 之下；测试用临时根，显式开逃生口（生产不会设这个）
process.env.DSH_SOMA_ALLOW_ROOT = TMP;

const mod = await import('../index.js');
const { apply, __test } = mod;

function makeCtx() {
  const seen = { tools: [], sections: [], routes: [] };
  const ctx = {
    effect(fn) {
      const d = fn();
      return typeof d === 'function' ? d : () => {};
    },
    tools: {
      register(t) {
        seen.tools.push(t);
        return () => {};
      },
    },
    systemPrompt: {
      section(s) {
        seen.sections.push(s);
        return () => {};
      },
    },
    get(key) {
      if (key === 'slots') return undefined;
      if (key === 'webServer') {
        return {
          register({ kind, path, handler }) {
            seen.routes.push({ kind, path, handler });
            return () => {};
          },
        };
      }
      return undefined;
    },
    inject() {},
  };
  return { ctx, seen };
}

test('apply 注册工具、注入、路由', () => {
  const { ctx, seen } = makeCtx();
  apply(ctx, { lang: 'zh' });
  assert.equal(seen.tools.length, 5, 'should register 5 tools');
  const names = seen.tools.map((t) => t.name).sort();
  assert.deepEqual(names, ['soma_control', 'soma_event', 'soma_explain', 'soma_render', 'soma_state']);
  assert.equal(seen.sections.length, 1, 'should register one prompt section');
  assert.equal(seen.sections[0].name, 'soma/body');
  assert.equal(seen.routes.length, 26, 'should mount 26 routes (25 + attach)');
  assert.ok(seen.routes.some((r) => r.path === '/__soma/state'));
  assert.ok(seen.routes.some((r) => r.path === '/__soma/event'));
  assert.ok(seen.routes.some((r) => r.path === '/__soma/asset'));
  assert.ok(seen.routes.some((r) => r.path === '/__soma/persona'), 'persona route');
  assert.ok(seen.routes.some((r) => r.path === '/__soma/memory'), 'memory route');
  assert.ok(seen.routes.some((r) => r.path === '/__soma/conversations'), 'conversations route');
  assert.ok(seen.routes.some((r) => r.path === '/__soma/chat'), 'chat route');
  assert.ok(seen.routes.some((r) => r.path === '/__soma/consciousness'), 'consciousness route');
  assert.ok(seen.routes.some((r) => r.path === '/__soma/sessions'), 'DSH sessions route');
  assert.ok(seen.routes.some((r) => r.path === '/__soma/chat-job'), 'chat job route');
  assert.ok(seen.routes.some((r) => r.path === '/__soma/attach'), 'attach/detach route');
  assert.ok(seen.routes.some((r) => r.path === '/__soma/assets'), 'assets route');
  assert.ok(seen.routes.some((r) => r.path === '/__soma/wallpaper'), 'wallpaper route');
});

test('注入：没配 targets 时返回空串（防串身体）', () => {
  const { ctx, seen } = makeCtx();
  apply(ctx, { lang: 'zh', targets: [] });
  const section = seen.sections[0];
  const out = section.text({ agent: { session: { header: { cwd: 'C:\\anywhere' } } } });
  assert.equal(out, '');
});

test('注入：配了 targets 且命中时返回身体文字', () => {
  const { ctx, seen } = makeCtx();
  apply(ctx, { lang: 'zh', targets: [{ workspace: 'my-ws' }] });
  const section = seen.sections[0];
  const hit = section.text({ agent: { session: { header: { cwd: 'D:\\x\\my-ws' } } } });
  assert.equal(typeof hit, 'string');
  const miss = section.text({ agent: { session: { header: { cwd: 'D:\\other' } } } });
  assert.equal(miss, '');
});

test('工具 soma_state 返回 brief 与数值', async () => {
  const { ctx, seen } = makeCtx();
  apply(ctx, { lang: 'zh' });
  const tool = seen.tools.find((t) => t.name === 'soma_state');
  const r = await tool.execute({});
  assert.equal(r.ok, true);
  assert.equal(typeof r.brief, 'string');
  assert.ok(r.state.hormones);
});

test('工具 soma_event 结算 hug 会让 heat 上涨', async () => {
  const { ctx, seen } = makeCtx();
  apply(ctx, { lang: 'zh' });
  const tool = seen.tools.find((t) => t.name === 'soma_event');
  const before = await (seen.tools.find((t) => t.name === 'soma_state').execute({}));
  const r = await tool.execute({ type: 'hug', intensity: 1 });
  assert.equal(r.ok, true);
  const after = await (seen.tools.find((t) => t.name === 'soma_state').execute({}));
  assert.ok(after.state.desire.heat >= before.state.desire.heat, 'heat should not drop after hug');
});

test('状态落盘后可重新加载', () => {
  const state = __test.loadState();
  assert.ok(state.state.meta.schemaVersion >= 1);
});

test('matchTarget：空配置不命中', () => {
  assert.equal(__test.matchTarget('C:\\a', [], []), null);
  assert.equal(__test.matchTarget('C:\\a\\ws', [{ workspace: 'ws' }], []).workspace, 'ws');
});

test.after(() => {
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
});

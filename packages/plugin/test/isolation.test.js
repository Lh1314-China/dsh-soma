// 隔离闸的回归测试（砚 2026-12-02：52 条里 0 条覆盖它，谁删掉都没人发现）
// 每个用例都真的改 DSH_SOMA_DIR 再 import，不是读常量猜行为。
import test from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const STORE = pathToFileURL(join(import.meta.dirname, '..', 'lib', 'store.js')).href;

// 每次都要绕过 ESM 模块缓存：加不同的 query 强制重新求值
let seq = 0;
async function loadWith(dir) {
  const prev = process.env.DSH_SOMA_DIR;
  process.env.DSH_SOMA_DIR = dir;
  try {
    seq += 1;
    return await import(STORE + '?iso=' + seq);
  } finally {
    if (prev === undefined) delete process.env.DSH_SOMA_DIR;
    else process.env.DSH_SOMA_DIR = prev;
  }
}

test('隔离闸：BASE_DIR 之下的目录能加载（不误伤）', async () => {
  // 真实场景就是 ~/.dsh/dsh-soma/<profile>，必须在 BASE_DIR 之下才放行
  const { homedir } = await import('node:os');
  const ok = join(homedir(), '.dsh', 'dsh-soma', '.iso-test-' + process.pid);
  const mod = await loadWith(ok);
  assert.ok(mod.DIR, 'BASE_DIR 之下的目录应该能加载');
  assert.equal(mod.DIR, ok);
});

test('隔离闸：指向 cortex-memory 必须拒绝', async () => {
  // 用临时目录造一个 cortex-memory，别碰真库
  const base = mkdtempSync(join(tmpdir(), 'soma-iso-'));
  const target = join(base, 'cortex-memory', 'soma');
  mkdirSync(join(base, 'cortex-memory'), { recursive: true });
  try {
    await assert.rejects(loadWith(target), /拒绝启动/, '指向 cortex-memory 必须抛错');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('隔离闸：8.3 短名（CORTEX~2）必须拒绝', async () => {
  // 这是砚实测能绕过的形态：字面串不含 'cortex-memory'。
  // 用临时目录造那个名字——不依赖本机真有 8.3 短名。
  const base = mkdtempSync(join(tmpdir(), 'soma-iso83-'));
  const shortName = join(base, 'CORTEX~2', 'soma');
  mkdirSync(join(base, 'CORTEX~2'), { recursive: true });
  try {
    // 注意：临时目录里的 CORTEX~2 不是 8.3 别名，但它能验证「不在 BASE_DIR 之下就拒」这条主规则
    await assert.rejects(loadWith(shortName), /拒绝启动/, 'CORTEX~2 形态必须抛错');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('隔离闸：任意 BASE_DIR 之外的目录必须拒绝（白名单规则）', async () => {
  const base = mkdtempSync(join(tmpdir(), 'soma-isoout-'));
  try {
    await assert.rejects(loadWith(join(base, 'anywhere')), /拒绝启动/,
      'BASE_DIR 之外的任何目录都必须拒——这是白名单，不是黑名单');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('隔离闸：显式 DSH_SOMA_ALLOW_ROOT 可以放行（逃生口）', async () => {
  const base = mkdtempSync(join(tmpdir(), 'soma-isoallow-'));
  const prev = process.env.DSH_SOMA_ALLOW_ROOT;
  process.env.DSH_SOMA_ALLOW_ROOT = base;
  try {
    const mod = await loadWith(join(base, 'soma'));
    assert.ok(mod.DIR, '逃生口放行后应该能加载');
  } finally {
    if (prev === undefined) delete process.env.DSH_SOMA_ALLOW_ROOT;
    else process.env.DSH_SOMA_ALLOW_ROOT = prev;
    rmSync(base, { recursive: true, force: true });
  }
});

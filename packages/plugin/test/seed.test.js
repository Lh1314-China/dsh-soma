// 示例素材「补铺」的边界测试（2026-12-02，砚复核 B2 之后加）
//
// 这段出过 bug：旧版用 `.seeded` 一个布尔标记，铺过就永不再铺，
// 结果 0.5.0 把素材从 4 件加到 12 件，老用户还是 4 件。
//
// 四条边界，一条都不能错。每条都构造对应场景真跑一遍，不看返回值猜。
import test from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// ⚠️ 必须在 import 任何 lib 之前把目录指到临时区。
//    2026-12-02 砚复核实测：这个文件原来没设，跑一次 npm test 就会把真实的
//    ~/.dsh/dsh-soma/memory-source.json 写成 {source:'builtin',allowExternal:false}
//    —— 测试污染用户数据，还会静默重置用户选好的记忆源。
//
//    注意：**不能用静态 import**。ESM 的 import 会被提升到文件顶部、先于下面两行执行，
//    那样 DIR 早就被算成真实目录了（我第一次就是这么改的，等于没修）。
//    必须用动态 import 把「设环境变量」排在「加载模块」之前。
const SAFE = mkdtempSync(join(tmpdir(), 'soma-sandbox-'));
process.env.DSH_SOMA_DIR = SAFE;
process.env.DSH_SOMA_ALLOW_ROOT = SAFE;

const { __test } = await import('../index.js');
const st = await import('../lib/store.js');
assert.equal(
  st.DIR.toLowerCase().startsWith(SAFE.toLowerCase()),
  true,
  'DIR 没有落在临时目录里（测试会污染真实用户数据）：' + st.DIR,
);

const SEED_NAMES = ['a.mp3', 'b.mp3', 'loop-01.mp4', 'art-01.jpg'];

/** 造沙箱：临时 profile 目录 + 临时「包内 assets」 */
function sandbox({ oldMark = false, newMarkFiles = null, existing = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'soma-seed-'));
  const dir = join(root, 'profile');
  const seed = join(root, 'seed-assets');
  mkdirSync(dir, { recursive: true });
  mkdirSync(seed, { recursive: true });
  for (const n of SEED_NAMES) writeFileSync(join(seed, n), 'seed:' + n);
  mkdirSync(join(dir, 'assets'), { recursive: true });
  for (const n of existing) writeFileSync(join(dir, 'assets', n), 'user:' + n);
  if (oldMark) writeFileSync(join(dir, '.seeded'), String(Date.now()));
  if (newMarkFiles) {
    writeFileSync(join(dir, '.seeded.json'), JSON.stringify({ files: newMarkFiles }));
  }
  return { root, dir, seed };
}

const listAssets = (dir) => existsSync(join(dir, 'assets')) ? readdirSync(join(dir, 'assets')).sort() : [];

test('seed: 全新用户 → 包里素材全部铺出来', () => {
  const { root, dir, seed } = sandbox();
  const r = __test.seedAssetsOnce({ dir, seed });
  assert.deepStrictEqual(r.added.sort(), [...SEED_NAMES].sort(), '应该铺满 4 件');
  for (const n of SEED_NAMES) {
    assert.ok(existsSync(join(dir, 'assets', n)), '缺文件: ' + n);
  }
  // 内容确实来自 seed
  assert.equal(readFileSync(join(dir, 'assets', 'a.mp3'), 'utf8'), 'seed:a.mp3');
  // 写了新标记
  const mark = JSON.parse(readFileSync(join(dir, '.seeded.json'), 'utf8'));
  assert.equal(mark.files.length, SEED_NAMES.length);
  rmSync(root, { recursive: true, force: true });
});

test('seed: 老用户（只有 .seeded，已有 2 件）→ 补齐缺的，不动已有的', () => {
  const { root, dir, seed } = sandbox({ oldMark: true, existing: ['a.mp3', 'b.mp3'] });
  // 先把已有两件写成「用户自己的内容」，用来验证没被覆盖
  writeFileSync(join(dir, 'assets', 'a.mp3'), 'user:a.mp3');
  const r = __test.seedAssetsOnce({ dir, seed });
  assert.deepStrictEqual(r.added.sort(), ['art-01.jpg', 'loop-01.mp4'], '只该补新加的两件');
  assert.equal(readFileSync(join(dir, 'assets', 'a.mp3'), 'utf8'), 'user:a.mp3', '已有文件被覆盖了');
  rmSync(root, { recursive: true, force: true });
});

test('seed: 用户删掉的（在清单里）→ 不补回来', () => {
  const { root, dir, seed } = sandbox({
    newMarkFiles: ['a.mp3', 'b.mp3', 'loop-01.mp4', 'art-01.jpg'],
  });
  // 用户把 4 件全删了，只留空目录
  const r = __test.seedAssetsOnce({ dir, seed });
  assert.deepStrictEqual(r.added, [], '删掉的不该被塞回来（这是对用户的承诺）');
  rmSync(root, { recursive: true, force: true });
});

test('seed: 连跑两次 → 第二次一件都不加', () => {
  const { root, dir, seed } = sandbox();
  const first = __test.seedAssetsOnce({ dir, seed });
  const second = __test.seedAssetsOnce({ dir, seed });
  assert.equal(first.added.length, SEED_NAMES.length);
  assert.deepStrictEqual(second.added, [], '第二次不该再铺');
  rmSync(root, { recursive: true, force: true });
});

test('seed: 用户自己放了同名文件 → 不覆盖，但记进清单', () => {
  const { root, dir, seed } = sandbox({ existing: ['a.mp3'] });
  writeFileSync(join(dir, 'assets', 'a.mp3'), 'user-own');
  const r = __test.seedAssetsOnce({ dir, seed });
  assert.equal(readFileSync(join(dir, 'assets', 'a.mp3'), 'utf8'), 'user-own', '用户文件被覆盖了');
  assert.ok(!r.added.includes('a.mp3'), '同名文件不该算「新铺」');
  const mark = JSON.parse(readFileSync(join(dir, '.seeded.json'), 'utf8'));
  assert.ok(mark.files.includes('a.mp3'), '同名文件要记进清单，否则每次启动都会重试');
  rmSync(root, { recursive: true, force: true });
});

test('seed: .seeded.json 读坏 → 一张都不补（不猜、不复活）', () => {
  // 关键场景：用户**确实删过**一件（loop-01.mp4 不在目录里），然后清单坏了。
  // 这时任何「按现有文件推断」的方案都会把 loop-01.mp4 补回来 —— 那是错的。
  const root = mkdtempSync(join(tmpdir(), 'soma-seed-'));
  const dir = join(root, 'profile');
  const seed = join(root, 'seed-assets');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  mkdirSync(seed, { recursive: true });
  for (const n of SEED_NAMES) writeFileSync(join(seed, n), 'seed:' + n);
  // 用户只剩 2 件（另 2 件被删了），清单写坏
  writeFileSync(join(dir, 'assets', 'a.mp3'), 'user:a');
  writeFileSync(join(dir, 'assets', 'b.mp3'), 'user:b');
  writeFileSync(join(dir, '.seeded.json'), '{ 这不是 json');

  const r = __test.seedAssetsOnce({ dir, seed });

  const files = readdirSync(join(dir, 'assets')).sort();
  assert.deepStrictEqual(files, ['a.mp3', 'b.mp3'],
    '读坏的清单导致了补铺 —— 用户删掉的文件复活了：' + JSON.stringify(files));
  assert.deepStrictEqual(r.added, [], '读坏时不该补任何东西');
  assert.equal(r.corrupt, true, '要显式告诉调用方清单坏了');
  rmSync(root, { recursive: true, force: true });
});

test('seed: 老用户的 star-maid.jpg → art-04.jpg 改名，不补成两份', () => {
  const root = mkdtempSync(join(tmpdir(), 'soma-seed-'));
  const dir = join(root, 'profile');
  const seed = join(root, 'seed-assets');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  mkdirSync(seed, { recursive: true });
  // 包内：art-04.jpg（新名）
  writeFileSync(join(seed, 'art-04.jpg'), 'x'.repeat(405001));
  // 用户：有旧名 star-maid.jpg，同大小
  writeFileSync(join(dir, 'assets', 'star-maid.jpg'), 'x'.repeat(405001));
  writeFileSync(join(dir, '.seeded'), '1');
  const r = __test.seedAssetsOnce({ dir, seed });
  const files = readdirSync(join(dir, 'assets'));
  assert.ok(!files.includes('star-maid.jpg'), '旧名应该被改名（不是保留两份）');
  assert.ok(files.includes('art-04.jpg'), '应该变成新名');
  assert.deepStrictEqual(r.added, [], '改名不算「新铺」，不该再复制一份');
  rmSync(root, { recursive: true, force: true });
});

test('seed: assets 里的非媒体文件（.md 等）不会被铺进用户目录', () => {
  const root = mkdtempSync(join(tmpdir(), 'soma-seed-'));
  const dir = join(root, 'profile');
  const seed = join(root, 'seed-assets');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  mkdirSync(seed, { recursive: true });
  writeFileSync(join(seed, 'a.mp3'), 'x');
  writeFileSync(join(seed, 'CREDITS.md'), 'license text');   // 曾被当成素材铺出去
  const r = __test.seedAssetsOnce({ dir, seed });
  const files = readdirSync(join(dir, 'assets'));
  assert.deepStrictEqual(files, ['a.mp3'], 'non-media 文件被铺进用户目录了');
  assert.deepStrictEqual(r.added, ['a.mp3']);
  const mark = JSON.parse(readFileSync(join(dir, '.seeded.json'), 'utf8'));
  assert.ok(!mark.files.includes('CREDITS.md'), '合规文档被写进清单了，以后更新不到');
  rmSync(root, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// 外部记忆：安全闸默认关 / 只读（2026-12-02）
//
// 三条必须成立：
//   1. 默认 allowExternal=false（谁都不该在没同意的情况下读别人的记忆）
//   2. 闸关着时，切到 cortex/affection 要被拒
//   3. 闸开了，切得进去
// ---------------------------------------------------------------------------
test('外部记忆：安全闸默认关，关着时切不过去', async () => {
  // 干净状态
  st.saveMemoryGate(false);
  assert.equal(st.getMemoryGate().allowExternal, false, '默认必须是关的');

  // 模拟 PUT 的判断（和 index.js 里一致）
  const GATED = ['cortex', 'affection'];
  const allowed = (want, gate) => ['builtin', 'none'].includes(want) || (gate && GATED.includes(want));
  assert.equal(allowed('cortex', st.getMemoryGate().allowExternal), false, '闸关时 cortex 不该放行');
  assert.equal(allowed('affection', st.getMemoryGate().allowExternal), false, '闸关时 affection 不该放行');
  assert.equal(allowed('builtin', false), true, 'builtin 不受闸影响');

  // 打开后放行
  st.saveMemoryGate(true);
  assert.equal(st.getMemoryGate().allowExternal, true);
  assert.equal(allowed('cortex', st.getMemoryGate().allowExternal), true);
  assert.equal(allowed('affection', st.getMemoryGate().allowExternal), true);

  // 改记忆源不能把闸偷偷重置
  st.saveMemorySource('builtin');
  assert.equal(st.getMemoryGate().allowExternal, true, 'saveMemorySource 把闸重置了');

  st.saveMemoryGate(false);
});

test('外部记忆：只读适配层里没有任何写操作', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../lib/external-memory.js', import.meta.url), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const bad of ['writeFileSync', 'appendFileSync', 'unlinkSync', 'renameSync', 'createWriteStream']) {
    assert.ok(!code.includes(bad), '只读适配层里出现了写操作: ' + bad);
  }
  assert.match(code, /readOnly: true/, 'SQLite 必须用 readOnly 打开');
});

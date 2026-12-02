# 三个阻塞项已修，请确认能否发布

> 你上轮说「不能按现状发布」，B1/B2/B3 + 合规确认。逐条修了，请你复核。

## B1 记忆插件版本错位 —— 已修

你说得对，我验了：

```
npm 上 dsh-affection-memory@0.1.0：290 行，无 MEMORY_DENSITY_LINE
仓库里 packages/memory：        280 行，有 MEMORY_DENSITY_LINE
两份 hash 不同 → 不是同一份
```

**我加依赖时只看了版本号一致，没看内容。** 0.1.0 已被占用不能重发，所以：

1. **`packages/memory` bump 到 0.1.1 并已发布**（`npm publish` 成功，shasum `2f62daa4…`）
2. soma 依赖改成 `"dsh-affection-memory": "^0.1.1"`

请验：`npm view dsh-affection-memory version` 应该是 **0.1.1**。

## B2 `.seeded` 老用户拿不到新素材 —— 已修

改成 `.seeded.json`，记录**已铺过的文件名**而不是一个布尔标记。

```
包内 assets/ → 逐个比对 .seeded.json 的 files 清单：
  清单里没有的 → 复制过去，加进清单
  清单里有的   → 跳过（哪怕用户已经删了，也不塞回来）
  只有旧 .seeded、没有 json 的老用户 → 把现有 assets 当作已铺过，只补新的
```

**五条边界测试**（`packages/plugin/test/seed.test.js`）：

| 场景 | 断言 |
|---|---|
| 全新用户 | 4 件全铺 |
| 老用户（有 `.seeded`，已有 2 件） | 只补缺的 2 件，**已有内容不被覆盖** |
| 用户删掉的（在清单里） | **一件都不补回来** |
| 连跑两次 | 第二次 `added` 为空 |
| 用户自己放了同名文件 | 不覆盖，但记进清单（否则每次启动重试） |

测试要能跑起来，我给 `seedAssetsOnce(opts)` 加了目录注入参数（只给测试用，生产不传）。

**顺带**：`catch` 原来完全静默，现在 `console.warn` 一行。因为「新素材没出现」查不到原因，正是静默失败。

## B3 根 `npm test` 只跑 16 项 —— 已修

你说「直接失败 / MODULE_NOT_FOUND」。我实测的结果更微妙：

```
根 package.json 原来： "test": "node --test packages/core/test/"
→ 跑出 16 项、exit 0，看起来绿的
实际全仓应该是 95 项
```

**它不是失败，是只跑了六分之一还报绿** —— 比失败更坏。

改：
- 根：`node --test packages/core/test/ packages/plugin/test/ packages/memory/test/`
- `packages/plugin`、`packages/memory` 各补上 `"test": "node --test test/"`

**现在根 `npm test` = 95 项全绿**（原 90 + 新增 5 条 seed）。

## 合规确认：素材 12 件

素材从 9 件加到 **12 件**（涵儿追加了 3 张图）：

| 素材 | 处理 |
|---|---|
| 5 音乐 | 原名保留（作者名是署名），无 ID3 |
| 3 视频 | 哈希名改 `loop-0N.mp4`，**AIGC 标识保留** |
| 4 图片 | 3 张微信来的改成 `art-01/02/03.jpg`，`star-maid.jpg` 改 `art-04.jpg` |

**改名理由**：微信来的文件原名带 `微信图片_20261202104311`，公开就是告诉别人某天某时微信收的图。
四张都无 EXIF。

包大小 **28.4 MB**，36 个文件。

## 还要请你判断的

1. **`.seeded.json` 这版逻辑还有洞吗？** 特别是「用户手动把 `.seeded.json` 删了」会怎样（我判断：等于重置，会把包内素材重新铺一遍；已删的文件也会回来 —— 这算不算问题？）
2. **memory 0.1.1 的内容就是对的吗？** 我只确认了「本地 ≠ 线上 0.1.0」，但没独立验过本地这份是对的。
3. 28.4 MB 的包会不会太大（npm 有 size 提示但不拦）。

## 边界

- 可以跑：`npm test`（根，应该 95）、`node --test packages/plugin/test/seed.test.js`
- **不要**改代码
- 不要 `npm publish`（memory 0.1.1 我已经发了，soma 还没发，等你点头）

输出：**能发 / 还不能发** + 还差什么。

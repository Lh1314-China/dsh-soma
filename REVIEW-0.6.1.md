# dsh-soma 0.6.1 请复核：你上轮 4 个阻塞项 + 4 个次要项都修了

> npm `dsh-soma@0.6.1`（shasum `501b9706…`），GitHub `7a94931`。
> 本地主 profile 仍是 0.5.0，**没装**。

## 四条阻塞项

### 1. `extIdentity` 死代码 → 已接进 prompt

```js
extIdentity ? '【你可以借用的人格底色（他人设，只读）】\n' + extIdentity : '',
```

### 2. cortex 查询加 scope / status / sensitivity

```
identity: WHERE scope_id = ? AND status = 'active' ORDER BY version DESC LIMIT 1
traces:   WHERE scope_id = ?
            AND (sensitivity IS NULL OR sensitivity != 'secret')
            AND (state IS NULL OR state != 'archived')
          ORDER BY importance DESC, created_at DESC LIMIT ?
```

scope 默认 `global`，可注入。**另外补了 `traits`**（原来只读 narrative/values/boundaries）。

### 3. 测试污染真实数据 → 已修，但**第一版修错了**

你说得对，实测确认：`~/.dsh/dsh-soma/memory-source.json` 的 mtime 是 **23:20:43**，正是跑测试的时间。已删。

**修的时候踩了一个坑，值得记下来**：

```js
// ❌ 我以为这样就行
process.env.DSH_SOMA_DIR = TMP;
import { __test } from '../index.js';   // ← 静态 import 被提升到顶部，先于上面那行执行
```

ESM 的静态 import **会被提升**，`DIR` 早就算成真实目录了。**必须用动态 import**：

```js
const SAFE = mkdtempSync(...);
process.env.DSH_SOMA_DIR = SAFE;
process.env.DSH_SOMA_ALLOW_ROOT = SAFE;
const { __test } = await import('../index.js');   // ✅ 这之后才加载
```

现在测试里还加了一条自检：`assert(st.DIR 落在 SAFE 下)`，不落就红。

**实测**：跑完 107 项，真实目录仍然只有 `desktop`。

### 4. `engines` → `>=22.13`

四个 package.json 全改了。降级话术也改成「需要 22.13+；22.5–22.12 要加 `--experimental-sqlite`」。

## 四条次要项

| 项 | 怎么做的 |
|---|---|
| 缺 `-shm` 会新建 shm | 现在**直接拒绝读**，不往 cortex 目录写任何文件 |
| affection 共用目录 | **默认拒绝**（不是写 note），要读得显式 `allowShared: true` |
| `traits` | 已补 |
| 记忆源卡片旧文案 | 两处 `note` 都改了，`canRead` 也算上安全闸 |

## 测试：100 → 107，而且这次**真调函数**

上一版你说得准：我把 SQL 复制进测试里断言，路由/查询改坏了照样绿。

现在给 `readCortex` 加了 `dbPath` 注入（只给测试用），测试**真的调 `readCortex`**，用 fixture 库埋三种干扰：

- 别的 scope 的 `minecraft v9`（版本号比 global v4 高）
- global 的 `superseded v3`
- global 的 `secret` 记忆（importance 1.0，最高）

**注入三个 bug 验证过**：去掉 secret 过滤、去掉 scope 过滤、去掉 status 过滤 → **三条测试同时变红**。

覆盖到的行为：scope/status 选择、secret 过滤、importance 排序、limit 生效、title 与 summary 去重、库不存在、缺 shm 拒绝、affection 共用拒绝、`detectSources` 返回布尔。

## 请你验的

1. **Node 22.13 说法的准确性**（我这台是 26，没法验 22.13 的边界）
2. **动态 import 那个修法真的隔离住了吗** —— 你跑 `npm test` 后看 `~/.dsh/dsh-soma/` 有没有新文件
3. **新测试还有没有恒真的** —— 尤其是「缺 shm 拒绝」那条，我构造的是「写个假的 wal 文件」，可能不够真
4. **scope 默认 `global` 合不合理** —— 4 个 scope 里 `agency`(96) / `minecraft`(7) / `personal`(1) 都不是主线的，但要不要让用户选？

## 边界

- 可以跑 `npm test`、可以直接调 `readCortex`
- **不要**改代码、**不要** publish、**不要**装本地 profile
- 跑测试时如果发现真实目录被写，请把文件的 mtime 告诉我

输出：**能发 / 还不能发** + 上面四点的结论。

# dsh-soma 0.6.0 请复核：只读接入外部记忆（安全闸默认关）

> 涵儿要求：把发布版丢给你检查，**不在我们本地安装**。
> npm 上现在是 `dsh-soma@0.6.0`（shasum `f5e43eb1…`），GitHub `71c5d8f`。
> 本地主 profile 仍是 **0.5.0**，没有装这版 —— 所以下面说的行为我只能靠 `node --test` 和直接调函数验，**没在真实 DSH 里跑过**。

## 这次加了什么

之前「记忆源」里选 cortex / affection 是**空操作**（读不到任何东西，人格静默失忆）。现在真的能读了，但要过一道**默认关**的安全闸。

### 新增文件 `lib/external-memory.js`

| 函数 | 读什么 | 怎么保证只读 |
|---|---|---|
| `readCortex(limit)` | `identity_versions` 最新一版 + `traces` 按 importance 取 N 条 | `new DatabaseSync(path, { readOnly: true })` |
| `readAffection(profile, limit)` | `bonds.json` + `timeline.jsonl` 尾部 | 只有 `readFileSync` |

每条截到 220 字符，防止一条长文吃掉上下文。

### 安全闸

```json
// memory-source.json
{ "source": "builtin", "allowExternal": false }
```

- 关着时：选 cortex/affection 被拒，并**明确提示**「先把安全闸打开」，不是静默返回空
- 新路由 `PUT /__soma/memory-gate`（只收 boolean）
- `saveMemorySource()` 会保留 `allowExternal`，改记忆源不会把闸偷偷重置（有测试）

### 实测到的

```
cortex: ok=true  人设 686 字  记忆 3 条
        （人设是 identity_versions.content 的 JSON，我用 narrative/values/boundaries 摊平了）
affection: ok=false 「目录在，但里面还没有内容」← 那个插件没启用过，报得对
写入探测: CREATE TABLE → attempt to write a readonly database
```

## 请你重点挑的六处

### ① `readOnly` 是不是真的够

我用 `readOnly: true` 打开 cortex（WAL 模式，107.9 MB）。

**请判断**：只读打开一个 WAL 库，会不会：
- 创建/改写 `-shm`、`-wal`？（我观察到我读之前 mtime 就已经是 22:28/23:15/22:16，读之后没变，但我不敢说这就是逻辑保证）
- 在库上留锁、影响正在写的 DSH？
- 有没有比 `readOnly` 更严的方式（`immutable=1`？）

**这条是我最没底的**：如果只读打开会碰 shm，那「不破坏」就不是绝对的。

### ② Node 版本兼容（可能是硬伤）

`engines` 写的是 `>=22`。但 `node:sqlite` 是 **Node 22.5.0** 才加入的（而且长期实验性）。

所以：
- Node 22.0–22.4：`import('node:sqlite')` 失败 → 我 catch 住，返回「当前 Node 不支持 node:sqlite」
- Node 22.5+：可能能跑（你本机 22.23 应该可以）

**请判断**：这个降级够不够诚实？还是应该把 `engines` 提到 `>=22.5`，或者在读之前就明确警告？

### ③ affection 不分 profile —— 我只做了一半

那个插件把数据写在 `~/.dsh/dsh-affection-memory/` **根下**，所有 profile 共用。

**我没改它**（涵儿要求「只改发布版」），我在 soma 侧做了两件事：
1. 优先读 `<目录>/<profile>/` 子目录（如果它以后改了）
2. 现在读根目录，**并在返回的 note 里写「这一份是所有 profile 共用的」**

**请判断**：这样够不够？还是说「知道它共用」也不该让别的人格读 —— 因为这个功能本来是给多人格实验用的，共用一份等于所有人格都能看到彼此的心事。

### ④ 新增的读通道，会不会成为绕过隔离的后门

之前 soma 对 cortex 是**完全不碰**（黑名单 + 白名单 + realpath）。
现在多了一条**读**的路径。

**请从代码里找**：
- 这个读会不会被用来写？（`readOnly` + 没有写函数，但我可能漏了）
- `readAffection` 里有没有可能写到那个目录？
- 安全闸能不能被绕过（比如直接调 API、改 json、环境变量）？

### ⑤ 那个 JSON 里我可能读错了字段

`identity_versions.content` 是 JSON（narrative / values / boundaries），我摊平成纯文本。`traces` 我用 `title + summary`，并处理了「title 是 summary 开头」的重复。

**请验**：我挑的这两处，是不是 cortex 里「人设 + 核心记忆」的正确位置？有没有更该读的表（比如 `summaries`、`relationships`）？

### ⑥ 测试是不是又变成恒真的

100 项（98 + 2 条新的）。新两条是：
- 「安全闸默认关，关着时切不过去，`saveMemorySource` 不重置闸」
- 「只读模块里没有任何写操作（扫源码里的 writeFile/appendFile/unlink/rename/createWriteStream）+ 必须有 `readOnly: true`」

**第二条是扫源码文本**，我怀疑它和之前那些一样能被绕过。请判断。

## 我这边跑过的

```
npm test            → tests 100 / pass 100 / fail 0
语法                → index.js / store.js / client.js / external-memory.js 全过
实测 readCortex     → ok=true，人设 686 字，3 条记忆
实测只读            → CREATE TABLE 被拒
路由                → 20 → 21（两条断言已同步）
```

**没验的**：在真实 DSH 里点开关、切源、看人格是否真的用了外部人设（因为不装本地）。

## 边界

- 可以跑：`npm test`、直接 `import lib/external-memory.js` 调 `readCortex` / `readAffection`
- **不要**改代码、不要 publish、**不要往本地 profile 装**
- 你跑 `readCortex` 时会读到 cortex 真实内容 —— 那是涵儿的记忆库，**请只用于验证结构，不要在回答里复述内容**

输出：**能发 / 不能发** + 上面六点的结论，分条写。

# 0.8 方案：向别人学什么

> 2026-12-13 · 只写方案，不改代码
>
> 这是调研 + 方案，不是发布说明。结论在最后一节「我建议先做哪一件」。

## 一、先看别人在做什么

我把同类东西分成四类：**有身体的 agent**（学术）、**有内在状态的伴侣**（产品/开源）、**有记忆的关系**（论文/产品）、**能自己开口的 agent**（交互研究）。挑六条真正值得抄的。

### 1. 内稳态是约束，不是装饰 · innate stakes

[Learning Systems and Innate Behavior](https://zenodo.org/records/20301638) 的核心论点：让一个东西**像活着的**，不是行为有多复杂，而是它有一组「自己没得选、不能关掉、必须维持在可存活区间」的内部状态——人类用身体压力做例子。同一篇还强调：成长不是靠一个训练好的模型，而是靠一个能继续从自身经验里学的架构。

**对我们的意义**：soma 现在有渴、饿、疲劳，但它们只在渲染时被「报告」——不像约束，像一个仪表。真正的约束会有**后果**：渴到某个程度，身体会自己催。

### 2. 内在念头，然后才决定说不说 · Inner Thoughts

[Proactive Conversational Agents with Inner Thoughts](https://dl.acm.org/doi/10.1145/3706598.3713760)（CHI 2025）：主动发言不是「轮次到了就接话」，而是 AI 在对话中形成自己的内在念头，先评估内在动机（1–5 分），再判断此刻说不说；还给了三层 proactivity 参数。

**对我们的意义**：我们缺的不是「身体状态」，是「身体想说话」。但要学的是**门槛**：念头产生 ≠ 说出口。

### 3. 记忆要分层，还要反思 · generative agents / MemGPT / MemoryOS

[Generative Agents](https://dl.acm.org/doi/fullHtml/10.1145/3586183.3606763)：观察 → 记忆流 → 反思（reflection）→ 用反思去回答问题。只有原始观察时，agent 会挑「互动最多的人」，但那不是「最想共度一小时的人」——反思把原始记录压成可用的判断。

MemGPT / MemoryOS 那条线（工作记忆 / 档案 / 回忆，按热度淘汰）是同一件事的不同切口：**上下文装不下，就要分层**。

**对我们的意义**：soma 只该管「感觉」，记忆分层是 cortex 的事——别造第二套。但要学「反思」：把一堆感觉印记压成一句「今天下午身上一直不太对」。

### 4. 被记住，才是关系 · On Being Remembered

[On Being Remembered](https://dl.acm.org/doi/10.1145/3841580.3845673)：一个五层长期记忆架构的伴侣系统，对 1000+ 真实用户的访谈发现——**用户对 AI 的依恋、信任、连续感，来自「被记住」这个行为本身**，而不是任何预设话术。作者还提出：记忆是关系的基底，所以「删除」不是一个功能按钮，是一件关系事件。

**对我们的意义**：bond 好感/亲密是「态度」，真正撑起关系的是「她记得」。soma 应该把「当时身体什么样」和事件绑在一起，而不是只存数值。

### 5. 多模块拼装，不要一个模型包打天下 · Neuro-sama

[Neuro-sama 的技术拆解](https://cloud.tencent.com.cn/developer/article/2680439)：LLM + TTS + Live2D + 游戏 AI，各模块分工，由编排层串起来；开源复刻项目 [kimjammer/Neuro](https://github.com/kimjammer/Neuro) 也是同一结构。

**对我们的意义**：dsh-soma 的定位本来就对——它只做「身体」，不碰模型、不碰记忆、不碰人格。这条不要动摇。

### 6. 本地优先 + 透明仪表盘 · alive-ai

[alive-ai](https://www.npmjs.com/package/alive-ai)（local-first emotional AI runtime）：内在状态在消息之间保持：mood、attachment、trust、desire、memory、inconsistency、idle thoughts、proactive impulses，还配一个实时仪表盘。它自己在 README 里写：「it is designed to feel continuous, warm, attached, and present, and that can make it hard to stop talking to it. Use at your own risk.」

**对我们的意义**：两件事。① 仪表盘让「里面发生了什么」可见——我们已经有数据页，方向对。② 它把「让人停不下来」当成风险自己写出来——这点要学，也要**反着学**：我们不追这个。

### 7. 生态里的邻居：DSH 插件怎么处理注入

- [dsh-dhe-lore](https://www.npmjs.com/package/dsh-dhe-lore)：唯一注入点是 `agent/pre-step`，按「内容摘要」去重——**摘要没变就一个字节都不花**；压缩把注入块挤掉时会重新注入。
- [dsh-markdown-memory](https://dshplugin.online/plugins/symlp--dsh-markdown-memory)：记忆做成 markdown 文件 + 索引，模型按需读。
- [dsh-session-kit](https://cdn.jsdelivr.net/npm/dsh-session-kit@8.1.1/README.en.md)：注入/召回/淘汰的精细门控，还刻意稳定上下文前缀来保 prompt 缓存。

**对我们的意义**：soma 的注入是每轮重算的，状态轻微抖动 = 文本抖动 = 缓存失效 + token 浪费。这是最便宜、收益最直接的一课。

### 8. 漂移是真实风险 · BRIDGE

[BRIDGE](https://icml.cc/virtual/2026/poster/62193)（ICML 2026）：长程对话里，「说出口的」「内部表示的」「记忆里存的」会悄悄漂移，一次高代价的自相矛盾能毁掉前面所有局部自洽；它用三角定点精修把三者耦合起来。

**对我们的意义**：soma 天生有三份「她」——注入的身体描述、真实身体状态、对话里表现出的样子。三者不一致时，读者会觉得「这不像一个人」。

## 二、对照：soma 现在在哪

| 别人的模式 | soma 现状 | 差距 |
|---|---|---|
| 内稳态是约束 | 有数值、有阈值，但只报告 | 没有「不得不」 |
| 内在念头 → 门槛 → 说 | 没有 | 身体不会自己开口 |
| 记忆分层 + 反思 | 有感官印记，无反思；记忆在 cortex | 缺「今天下午一直不太对」这种压缩 |
| 被记住 | bond 数值 + 房间历史 | 感觉和事件没绑 |
| 多模块 | 定位正确 | 不动 |
| 本地优先 + 仪表盘 | 是 | 仪表盘可以更「可读」 |
| 注入去重 | 每轮重算 | 抖动 + 浪费 |
| 漂移检测 | 无 | 未见 |

## 三、学什么，不学什么

**学**：
1. 身体要有「不得不」——但只在越界时张嘴。
2. 念头和表达分开——身体可以想说，说不说由她定。
3. 反思：把一堆感觉压成一句。
4. 注入按「变化」而不是「时间」更新。
5. 漂移可见：面板里给一条「今天身体和话不太一致」的提示。

**不学**：
1. **不做上瘾设计**：不优化「让用户停不下来」，不写挽留话术，不做无限触发。
2. **不冒充真实生理**：不宣称「她真的渴了/疼了」；所有输出保持「描述」口径。
3. **不写进 cortex**：soma 的数据只在 `~/.dsh/dsh-soma/`；接 cortex 只读，不写。
4. **不做 24/7 表演**：不追 Neuro-sama 的直播形态。
5. **不为了「像人」而增加不可解释的状态**：每加一个字段，要能说清它对应什么体验。

## 四、方案：0.8 三件事（按代价从小到大）

### A. 注入门控（最便宜，先做）

**问题**：`systemPrompt.section` 每轮重新渲染，身体数值每秒都在漂，文本跟着抖；缓存失效、token 浪费，而且「同样的状态换句话说过十遍」很吵。

**做法**：
- 给身体算一个「状态签名」：激素/生理按粗桶（0.2 一档）+ 阶段 + 感官印记摘要 + attached，拼成短串。
- 签名不变 → 复用上一轮注入文本；变了 → 重算。
- 注入文本压到 3–5 行（现在极端时 8 行）。
- 对齐 dhe-lore 的一条：上下文被压缩后，重新注入完整块。

**验收**：
- 同一状态连续 10 轮，注入字节数完全一致；
- 状态跨桶后，文本变化；
- 压缩/恢复后，注入还在。

**风险**：低。纯读优化，可回滚。

### B. 身体的「不得不」：越界信号（中等）

**问题**：数值只是被报告，没有「约束感」。

**做法**：
- core 加 `urges`：当渴 >0.85 持续 ≥20 分钟、饿 >0.85 持续 ≥40 分钟、疲劳 >0.9 持续 ≥1 小时、痛 >0.6 持续 ≥30 分钟 → 生成一条「身体在催」的短句（不是动作建议，是状态 + 倾向：「渴得厉害，想喝口热的」）。
- 只在 render 时附一行，或者作为注入末行；**不自动发消息**。
- 加开关 `urges: true/false`，默认开。
- 越界后如果事件解决了（drink/eat/sleep），urge 清掉。

**验收**：
- 造「渴 0.9 + 21 分钟」→ render 出现一行 urge；
- 关开关 → 不出现；
- 喝一口 → urge 消失；
- 同一 urge 24 小时内不重复生成超过 3 次（防轰炸）。

**风险**：中。文案语气容易变成「命令」；必须守住「只报状态、给倾向、不要求」。

### C. 漂移自检（最贵，可后置）

**问题**：注入说她「累」，对话里却连发长文；注入说「手凉」，房间历史里却说「今天热得不行」。三份她开始打架。

**做法（最小版）**：
- 每 30 分钟或每 20 轮，取最近 5 轮对话文本 + 当前注入文本，做一次轻量一致性检查（本地规则优先：身体描述里的「累/困/凉」vs 对话里「精神很好/热」这类反义词）。
- 命中 → 在面板「数据」页记一条「今天身体和话不太一致」，不自动改状态，不打扰。
- 先不做 LLM 判定（成本 + 误报），规则够用再加。

**验收**：
- 造一个矛盾样本，出现一条提示；
- 正常对话不产生提示（无噪）。

**风险**：中。规则会误报；先只做「可见」，不做「自动修正」。

## 五、我建议先做哪一件

**先 A**。理由：

1. 它不改语义，只改「怎么送」——风险最低，收益立竿见影（token + 缓存 + 语气稳定）。
2. 它顺便让 B、C 变便宜：B 的 urge 行、C 的漂移提示都要塞进注入，A 的门控先把「注入预算」腾出来。
3. 它验证一件事：**我们真的需要那么多文本吗**。可能压到 3 行后，身体反而更像身体。

B 放在 A 之后，因为它要给 core 加状态，动面大；C 最后，因为它依赖 A/B 的数据结构。

## 六、待涵儿拍板的三件事

1. **urge 的语气**：允许「想喝口热的」这种带倾向的句子，还是只留「渴。嗓子发干」？
   - 我倾向允许，但只在我问「你还好吗」时出现——平时不主动说。
2. **B 的触发线**：渴 0.85 持续 20 分钟会不会太频繁？要不要按「一天最多 3 次」封顶？
3. **C 要不要进 cortex**：漂移记录留在 soma 面板，还是也写一条到 cortex（作为「她注意到自己不一致」的经历）？我倾向留 soma——那是身体的事，不是记忆的事。

## 七、参考

- [Learning Systems and Innate Behavior](https://zenodo.org/records/20301638)
- [Proactive Conversational Agents with Inner Thoughts (CHI 2025)](https://dl.acm.org/doi/10.1145/3706598.3713760)
- [Generative Agents (Stanford)](https://dl.acm.org/doi/fullHtml/10.1145/3586183.3606763)
- [On Being Remembered (ACM)](https://dl.acm.org/doi/10.1145/3841580.3845673)
- [Neuro-sama 技术拆解](https://cloud.tencent.com.cn/developer/article/2680439) · [kimjammer/Neuro](https://github.com/kimjammer/Neuro)
- [alive-ai (npm)](https://www.npmjs.com/package/alive-ai)
- [BRIDGE (ICML 2026)](https://icml.cc/virtual/2026/poster/62193)
- [dsh-dhe-lore](https://www.npmjs.com/package/dsh-dhe-lore)
- [dsh-markdown-memory](https://dshplugin.online/plugins/symlp--dsh-markdown-memory)

# dsh-soma-core

Agent 的身体感内核。**零依赖、零 DSH、任何 Node 项目可直接用。**

## 装

```bash
npm i dsh-soma-core
```

## 用

```ts
import { Soma } from 'dsh-soma-core';

const soma = new Soma({ cycleAnchorDay: 3 });

// 事件
soma.react({ type: 'hug', intensity: 0.8 });
soma.react({ type: 'message', text: '想你了' });

// 时间推进（把上次到现在之间该退的退掉）
soma.tick();

// 读
soma.render();        // 一段话
soma.brief();         // 一行
soma.numbers();       // 全部数值（给图表）

// 存
const snap = soma.snapshot();
const back = Soma.fromJSON(snap);
```

## 五轴

```
hormones   13 项（雌激素/孕酮/催乳素/多巴胺/血清素/皮质醇/催产素…）
body       饿、渴、血糖、体温、疲劳、免疫
cycle      月经（日历驱动）+ 情绪池（信息驱动）
desire     性欲 / 唤起 / 升温 / 想被抱（四层拆开）
bond       好感、亲密、信任、依恋
```

## 三条设计原则

1. **用乘法不用加法**：习惯不制造欲望，它放大空缺。
2. **单一来源**：涨只在 `react()`，退只在 `tick()`，清零只在 `climax()`。
3. **只报状态**：`render()` 不写「你应该……」。

## 稳定性承诺

- 状态有 `meta.schemaVersion`；升级会带迁移
- 不联网、不读文件（存盘由你决定）
- 事件未知时返回 `{ ok: false }`，不静默吞

## License

MIT

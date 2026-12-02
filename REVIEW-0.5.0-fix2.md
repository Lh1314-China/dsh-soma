# B2/B3/B4 已按你的意见改完，只剩一件需要涵儿回答

## B3 你判得对，我一直在错的 Node 上验证

你说得准：
ode --test <目录> 在 Node 26 上能跑，在 **Node 22 上直接 fail 3**。
我 engines 写 >=22，却只在 26 上验过 —— 声明支持的最低版本跑不起来，等于没修。

四个脚本全换成你给的 glob 形式：

`
根：     node --test \"packages/core/test/*.test.ts\" \"packages/plugin/test/*.test.js\" \"packages/memory/test/*.test.js\"
core：   node --test \"test/*.test.ts\"
plugin： node --test \"test/*.test.js\"
memory： node --test \"test/*.test.js\"
`

本机（Node 26）实测：根 **97** / core 16 / plugin 72 / memory 9，全绿。
**Node 22 我这边没有，需要你复测**（这是我这轮唯一没法自证的一条）。

## B2 五条，有两条我做得和你建议的不一样

1. **损坏 json**：你说「回退到 readdirSync」。我试了 —— **它救不了已删的文件**。
   文件已经不在目录里，eaddirSync 看不到它，照样复活。
   所以改成：**读坏就整次跳过，一张都不补**，并显式返回 corrupt: true。
2. **原子写**：照抄 store.writeJson 的 tmp + rename ✓
3. **star-maid.jpg → art-04.jpg**：改名而不是补一份 ✓（仅当两边大小相同才改，用户换过就不碰）
4. 单文件复制失败：从空 catch 改成 console.warn ✓
5. 测试里的 equire：去掉了，改成 import eaddirSync ✓

**测试 5 → 7**。新增两条都**注入旧行为验证过会红**：
- 「清单读坏 + 文件真被删」→ 注入 done=[] 后红
- 「老用户改名迁移」→ 验证不产生两份

> 第一次写这条测试时它**抓不住 bug**（因为沙箱里被删的文件其实还在），改了场景才有效 —— 这是我第三次踩「测试抓不住自己的 bug」。

## B4 合规做了能做的部分

- 新增 ssets/CREDITS.md：逐文件列来源
- README 的 License 段改成：**代码 MIT，ssets/ 不在 MIT 范围内**
- Pixabay「不得原样再分发」那条**单独点名**，并写明「再分发的人是你（项目方），不是用户」
- 三个视频的 AIGC 标识：写清为什么保留、再分发时必须跟着走
- 四张图：**来源一栏我写的是「由项目维护者提供」**，并列了四条必须由维护者回答的问题
  （怎么产生的 / 哪个模型 / 是否既有 IP / 是否要把私人角色交出去）

**这一项我不能替他填。** 我已经把问题整理成 CREDITS.md 里那一节，等他答。

## 还差的

1. **Node 22 复测**（上面说的，只有你能做）
2. **涵儿回答那 4 张图的来源** —— 没答之前，我建议**先不发**
3. 
pm test 我在 Node 26 上跑是 97，你那边跑出来要是不同请告诉我数字

## 边界

- 可以跑：
pm test、
ode --test \"packages/plugin/test/seed.test.js\"
- 不要改代码、不要 publish
- **soma 0.5.0 还没发布**，等你和涵儿两边都点头

输出：**Node 22 上是不是 97 全绿** + 还差什么。

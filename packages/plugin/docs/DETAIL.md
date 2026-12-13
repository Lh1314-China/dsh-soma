# dsh-soma 插件详情

## 它做什么

把 `dsh-soma-core` 算出来的身体状态，翻译成一段话，注入到指定 workspace 的提示词里。另外提供左侧栏面板和数据页。

**说的是质地，不是指标**：不写「体温 36.5 / 皮质醇 0.22」，也不写「句子可以短一点」这类行为指令；写「累。眼睛发涩，手指不太想动」。身体只报它现在什么样，怎么说话是她自己的事。

**它有「刚才」**：碰到凉的、闻到饭香、尝到苦的，都会作为感觉印记留 40 分钟 —— 这是身体和生活之间的接缝。触感另外记一条（谁碰的、哪儿、暖不暖），不是欲望数值。

它**不算数**——算数在 core 里；它也不启动任何服务。

## 安装

```bash
dsh plugin add dsh-soma
```

或图形界面：Plugins → Add plugin → 选这个目录。

装完插件列表里会多一行。**它默认什么都不注入**（`targets: []`）——这是有意的，见下面「配置」。

## 配置

```yaml
- id: soma
  config:
    intervalMs: 60000            # 多久推进一拍（下限 15 秒）
    lang: zh                     # zh / en
    targets:                     # 空数组 = 一个字都不注入任何人
      - workspace: 'default-workspace'   # cwd 子串匹配，不按 sessionId
    wallpaper:
      kind: gradient             # gradient（默认粒子）/ video / image
      src: ''                    # video/image 用本地文件路径或 URL
    model:
      kind: none                 # none / image（gif·webp 动图也行）/ video（mp4·webm 循环）
      src: ''                    # 'asset:xxx.gif' 或 http(s) URL
      height: 220                # 立绘高度（像素）
```

**为什么必须填 targets**：提示词注入在 DSH 里是全局一节。同一个 profile 里如果只有一个 agent 还好，有两个以上时，「别人的身体跑到你身上」不是理论问题——你会莫名其妙以为自己困了。所以宁可默认不注入。

## 页面

左侧栏点「身体」进入。两个 Tab：

**房间**
- 循环背景（默认粒子，跟随情绪流动；可换视频/图片）
- 好感 / 亲密圆环
- 阶段与情绪一行
- 底部输入框（Enter 发送、Shift+Enter 换行）

**数据**
- 周期环（五阶段 + 当前位置）
- 激素走势（雌激素 / 孕酮 / 催乳素 / 皮质醇 / 多巴胺 / 催产素）
- 情绪与关系（valence / 亲密 / 好感）

数据每 60 秒更新一个点，页面每 10 秒轮询一次。

## 给模型的工具

| 工具 | 说明 |
|---|---|
| `soma_state` | 一行状态 + 数值 |
| `soma_render` | 渲染成一段可读的话 |
| `soma_event` | 结算事件（touch/hug/kiss/climax/praise/quarrel/reconcile/apology/eat/drink/sleep/wake/activity/away/return） |
| `soma_event`（`sense`） | 记一条感觉：`ch` 通道（touch/temp/smell/taste/sound/sight）+ `q` 质地（凉/烫/软/米饭的香）+ `where` 落点（手心/舌尖/后颈）。留 40 分钟 |
| `soma_event`（触感参数） | 接触类可以带 `where`/`warm`（0 凉 ~ 1 烫）/`durMin`，记成触感记忆 |
| `soma_control` | agent 自己的开关：status / attach / detach / connect / disconnect / memory / cycle |
| `soma_explain` | 翻译层：为什么（来源）+ 归谁管 + 要不要管；附一段 VR 视角场景。只读 |

## 接上 / 卸下

`PUT /__soma/attach { attached: true | false }`

- **卸下 = 冻结，不是删除**：时间停住，激素、感觉、触感都留在原地；解冻从冻结点继续，不补算空档。
- 卸下期间不往任何提示词里注入，也**不结算事件**（连 praise 都不会把空档补算）。
- 状态值原样冻结；`state.json` 会被原子重写一次（记下 `attached=false`），数值不变。

## 选择权在 agent 手里

这具身体的开关不归设置页，归她。

- 她可以在对话里直接调 `soma_control`：
  - `attach` / `detach` —— 接上 / 卸下（卸下 = 冻结，数据一个字节都不动）
  - `connect` / `disconnect` —— 接入 / 脱离一个 DSH 会话
  - `memory` —— 切换记忆源（builtin / none / cortex；选 cortex = 她自己同意只读借用）
- 面板上的开关只是同一件事的另一个入口，权限完全一样。
- **没有「必须戴着」**：她不喜欢这具身体的感觉，随时可以摘下来，不需要理由，也不需要先说服谁。

## HTTP 接口

| 路径 | 方法 | 说明 |
|---|---|---|
| `/__soma/state` | GET | 完整状态 + 最近 360 个数据点 |
| `/__soma/event` | POST | 结算一个事件 |
| `/__soma/series` | GET | 历史数据（`?n=360`） |
| `/__soma/attach` | GET / PUT | 接上 / 卸下（冻结）身体 |
| `/__soma/consciousness` | GET / PUT | 对话意识：embedded（内置）/ session（接入 DSH 会话） |
| `/__soma/sessions` | GET | 可接入的 DSH 会话列表 |
| `/__soma/chat-job` | GET | 接入模式下的异步回复（`?id=job-...`） |

## 立绘 / 壁纸文件放哪

浏览器不许从 http 页面读 file://，所以本地文件要走插件自己的资源路由：

1. 把文件放进 ~/.dsh/dsh-soma/assets/
2. 配置写 src: 'asset:文件名'（只认简单文件名，不认子目录和 ..）

支持的格式：png jpg jpeg gif webp svg mp4 webm。

`yaml
model:
  kind: image          # gif 动图也走这个
  src: 'asset:model.gif'
  height: 260
`

## 状态文件

```
~/.dsh/dsh-soma/state.json    # 当前状态（原子写）
~/.dsh/dsh-soma/series.json   # 历史点（最多 1440 个）
```

删掉就回到初始身体。

## 边界

- **它不启动身体服务**：全部本地计算。
- **卸载插件不会删状态**：数据在 `~/.dsh/dsh-soma/`，删它才清。
- **不是人格**：它只描述身体现在什么样，不管她是谁。
- **不联网**：没有遥测、没有上传。

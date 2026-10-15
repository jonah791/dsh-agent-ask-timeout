# dsh-agent-ask-timeout — 语义文档

## 1. 元信息

| 项 | 值 |
|---|---|
| 插件 | `dsh-agent-ask-timeout` |
| 版本 | v0.1.0 |
| 状态 | 已挂载（web profile）；A1–A4/A6/A7 离线已实测；A5 源码级已证 · 线上待一次真实提问 |
| 建立 | 2026-10-04 |
| 触发 | 主人 2026-10-04 09:23 指令：「以后要加个机制，在 ASK 长时间无回答的情况下，直接进行跳过处理」 |
| 事故来源 | 2026-10-03 23:54 我调宿主 `ask_user_question`（无超时），会话被占 **9.5 小时**。⚠ **归因边界**（主人 2026-10-04 09:36 澄清）：主人说的「插话」失效是他**未开相关设置**、**不是 bug**；本插件解决的是**长阻塞**这一件事，**不声称修复了插话功能** |

## 2. 定位与反定位

**定位**：给宿主的 `user-questions` 能力补「**无回答超时**」——当一次 `ask_user_question` 长时间得不到人类回答时，让它**以错误结束而不是无限等待**，从而把控制权还给 agent（agent 据此继续干活）。

**反定位**（明确不做的事）：
- **不伪造人类答案**。超时**抛错**，绝不构造一个 `selected` 让人以为主人选了。伪造答案会把假的用户意图塞进模型上下文，比阻塞更坏。
- **不改宿主 `packages/` 一个字节**。宿主核心包属「动核心引擎须请示」三类，且宿主升级会覆盖自研改动 ⇒ 只走宿主公开的 `user-questions/request` waterfall 扩展点。
- **不替代 answerer**（不短路答案链）。本插件**必调 `next()`**，人类回答的正常路径零改动。
- **不做 UI 层**（不决定问题卡片怎么显示/消失）。

## 3. 术语

| 词 | 含义 |
|---|---|
| **ask 请求** | `user-questions/request` waterfall 的一次事件，携带 `questions`、可选 `agent`、可选 `signal` |
| **answerer** | 提供人类回答的下游监听器（GUI 侧经 remote 桥接） |
| **超时** | 从本插件看到请求起算，超过 `timeoutMs` 仍无答案 |
| **跳过** | 超时后**以错误结束这次 ask**，让 agent 收到「未获回答」并自行决定下一步——不是「替它回答」 |

## 4. 概念模型与不变量

```
ask 请求 ──► [本插件: race( next(), 超时 ) ] ──► 下游 answerer ──► 人类
                     │
                     ├─ 人类先答 ──► 原答案（零改动）
                     └─ 超时先到 ──► 抛 AskTimeoutError（agent 继续）
```

**不变量**：
- **I1 永不伪造答案**：超时路径只产生错误，不产生 `answers`。
- **I2 必调 `next()`**：本插件是**中间层**，不是 answerer；不短路下游链。
- **I3 人类路径零干预**：人类在超时前回答时，返回的答案与未装本插件时**逐字一致**。
- **I4 可关闭**：`timeoutMs = 0` ⇒ 行为**完全等同**未装本插件（fail-open 到宿主原语义）。
- **I5 不吞下游错误**：下游 answerer 抛出的错误原样向上传播（不被超时逻辑掩盖）。

## 5. 契约

**订阅的事件**：`user-questions/request`（宿主 `@deepseek-ai/dsh-user-questions` 的 waterfall）。

**监听器形态**（依宿主官方测试 `user-questions.spec.ts:78` 的既有用法）：

```
ctx.on('user-questions/request', async (request, next) => { … })
```

**行为**：
1. `timeoutMs <= 0` ⇒ 直接 `return next()`（I4）。
2. 否则 `Promise.race([ next(), 计时器 ])`。
3. 计时器先到 ⇒ 抛 `AskTimeoutError`（消息含配置值与「已跳过」语义，便于 agent 判断）。
4. `next()` 先 settle ⇒ 原样返回/原样抛（I3/I5）。

**配置**：

| 字段 | 类型 | 缺省 | 说明 |
|---|---|---|---|
| `enabled` | boolean | `true` | 总开关 |
| `timeoutMs` | number | `300000`（5 分钟） | `0` = 关闭（I4） |

**调用点清单**（谁会被本插件影响）：
1. `ask_user_question` 工具（宿主 `packages/interaction/tool-ask-user`）——主要目标。
2. 任何直接调 `ctx.userQuestions.ask(...)` 的代码路径（含 plan-mode 的评审提问）。

⚠ 两个调用分支：`ask()` 在**传了 agent** 时用 `scopeTarget(agent, agent)` 包装后再触发 waterfall（`user-questions/src/index.ts:136-142`）⇒ **本插件的监听器必须能收到 scoped 触发**。此点**待挂载实测**（见 §7 验收 A5）。

## 6. 边界与信任

- 本插件**只读** `request` 的一个字段（不修改 request 对象），**不接触**任何凭据、文件、网络。
- **已知限制（如实记录）**：
  1. 超时抛错后，`next()` 返回的那个 promise **仍然悬空**——人类若此后才回答，答案会被丢弃。本插件**无法取消**下游（没有可用的取消接口）。
  2. UI 侧的问题卡片**可能仍显示**（本插件够不到 UI 层）。⇒ 「agent 侧已跳过」与「UI 侧仍挂着」可能不一致。
  3. 超时是**单次请求**级别；本插件不做跨请求的累计或退避。

## 7. 可证伪验收

| # | 判据 | 状态 |
|---|---|---|
| A1 | 金标准：人类在超时前回答 ⇒ 返回答案**逐字一致**，超时构造器零调用 | ✔ 已实测 |
| A2 | 尸体样本：无人回答 ⇒ 到点抛 `AskTimeoutError`，耗时 ≥ 配置值且不远离（实测 61.4ms @ 60ms） | ✔ 已实测 |
| A3 | `timeoutMs ≤ 0` ⇒ **原样返回同一个 promise 对象**（比「行为一致」更强的同一性判据） | ✔ 已实测 |
| A4 | `next()` 被调用（计数=1）——证明不是短路 answerer | ✔ 已实测 |
| A5 | **挂载后**：scoped 场景（ask 带 agent）也能被触发（否则本插件在真实链路上无效） | ⚠ **待线上验收**（源码级已证，**未做线上实测**）：宿主 `packages/core/scope/tests/scope.spec.ts:93` 的用例名即判据——「routes scoped listeners by key while **untagged listeners remain global**」；测试体实测根 ctx 的未标记监听器在 `scopeTarget(ctx, key)` 触发时仍被调用（`:100` 注册 → `:104-108` 断言 `['global:a','A:a','global:b','B:b','global:none']`）。本插件在根 ctx `on()` 注册 ⇒ 属 untagged ⇒ 机制成立。**线上实测未做**（决策见 §9：一次真实 GUI 提问 + 最长 5 分钟会话阻塞，边际信息量小于成本） |
| A6 | 下游 answerer 抛错时错误**原样上抛**（同一对象），不被超时逻辑改写 | ✔ 已实测 |
| A7 | 超时时刻**留一条 warn 日志**供事后取证（机制必须自证） | ✔ 已实测 |

执行方式：`pnpm test`（7/7 通过，2026-10-04）。A5 需真实挂载 + 一次 GUI 提问才能证，**离线不可证**。

## 8. 与实现的关系

- 实现：`src/index.ts`（`name` / `inject` / `Config` / `apply` 函数插件形态）。
- 纯逻辑抽出：超时竞速与错误构造在纯函数里，`apply` 只做事件订阅 ⇒ 可离线单测（不依赖宿主运行）。
- 测试：`tests/apply.test.mjs`（A1–A4、A6 离线可证；A5 需真实挂载）。

## 9. 实践修订记录

- **2026-10-04 · 建立**：因「一次 ask 卡死会话 9.5 小时」而建。**核心判断**：缺的不是「中断能力」（宿主已有 `ASK_ABORTED` 与 abort signal），而是**有人按时间触发它**——所以本插件只补「计时器 + 竞速」，其余一律不动。
- **2026-10-04 · 挂载 + A5 的机制取证**：已挂载 web profile（`plugin_inspect` 报 `mounted`）。A5 此前写「若收不到 scoped 触发则需改为在每 agent scope 上注册」——该分支**已排除**：宿主 `scope.spec.ts:93` 的用例名即判据（untagged listeners remain global），本插件在根 ctx 注册即属 untagged。**线上实测刻意未做**：一次真实 GUI 提问 + 最长 5 分钟会话阻塞，边际信息量小于成本；且「5 分钟会话阻塞」正是本插件要治的形态，**不应在有主人在线时制造**。⇒ 留给下次真需提问时零额外成本顺带验收（届时若抛 `AskTimeoutError` 即 A5 过，留 `warn` 日志可查）。

## 10. 未决问题

1. **scoped 订阅**：本插件在根 ctx 注册监听器，能否收到 `scopeTarget(agent, agent)` 包装后的触发？（A5）若不能，需改为「监听 `agent/created` 后在每个 agent scope 上注册」。
2. 超时后 UI 卡片残留（§6 限制 2）是否需要在 UI 层补一个「已超时」信号？
3. 缺省值 5 分钟是否合适？主人昼夜习惯不同（白天可能希望短、深夜可能希望长）——是否要按时段自适应？**当前不自动，避免引入隐式状态**（§AGENTS 2.4）。

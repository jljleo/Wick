# WALLA 个人助理目标架构设计

> **状态**：已定稿并同步基线（2026-12-13，已按 `codebase-design` 深度模块原则完成优化并沉淀为 [ADR-0005](../adr/0005-personal-companion-cognition-and-proactivity.md)）· **尚未修改业务代码，当前 `src/` 仍运行在 Wave 1–4 基线**。
> **文档范围说明**：本稿保留为详细目标架构参考，不替代仓库 8 份核心文档；核心结论与路线重排已同步至 [ADR-0005](../adr/0005-personal-companion-cognition-and-proactivity.md)、[GLOSSARY.md](../../GLOSSARY.md)、[PRODUCT.md](../../PRODUCT.md)、[需求基线](../requirements.md)、[架构与数据](../architecture.md) 与 [任务状态](../../tasks/todo.md)。
> **研究与实验依据归档**：竞品源码深读（HeyClicky / Littlebird / Ovo / OpenClaw）、学术论文摘录与本地 Pi/SQLite 隔离实验记录保留在 [2026-12-12-personal-companion.md](./2026-12-12-personal-companion.md)。

---

## 1. 问题陈述与架构升级目标

WALLA 已完成 Wave 1–4 底座建设：顶部灵动岛与工作台双窗、零付费本地语音、独立 `Home` 与后台 `Task` 调度、静默按需看屏与混合桌面操控。但现有架构仍是**被动响应型桌面执行器**——用户发一句，WALLA 拆任务、执行、交产物、结束。

日常高频使用中的核心断层在于：**每一次重逢都像第一次合作**。用户必须反复交代背景与偏好，并主动点开任务检查卡点。本次设计先将 WALLA 从「被动桌面执行器」升级为「本地优先个人助理（Personal Companion）」的完整目标架构与深度模块划分定死，再排后续实施波次。

核心衡量标尺：**同一件事，用户第二次可以少解释一点；在真正影响下一步的瞬间，WALLA 给得出可接手的动作，无事则保持安静。**

---

## 2. 已确认的 4 条整体架构基调

| 基调维度 | 已拍板决策 | 核心理由 |
| --- | --- | --- |
| **1. 运行形态** | **严格 Local-First，内核零 Electron 依赖** | 数据、记忆、认证归本地 Mac 主权；平时靠「空闲窗口整理 + 唤醒/解锁瞬间按需拉取」覆盖体验。新增核心模块全部落在 `src/core/`，不依赖窗口或 OS 原语，既保证当下可测，也为未来自托管常驻节点留出复用可能（但今天不建假想 RPC 抽象）。 |
| **2. 认知与反思** | **事实 / 认知 / 授权三权分立；即时 Tool + 空闲整理双轨；推测偏好静默生效且透明可撤** | 明确指令当轮通过宿主受控认知 Tool 立刻生效；空闲整理（Dreamer）负责离线归纳、结合反例收窄范围与清理过期项；任务事实永远回查原 `Task`/`Artifact`；认知永远不能代替宿主授权。 |
| **3. 主动性模型** | **严格三分 `Intervention / Commitment / Offer`；开箱默认档位 A（克制默认）** | 阻塞审批、一次性守约、可忽略请缨绝不混用。开箱默认仅开启内部任务/守约与系统唤醒交接；闲聊提炼请缨候选与外部 MCP 信号源在架构上支持，但默认关闭、按源勾选开启。 |
| **4. 交互重心** | **灵动岛承接 80% 瞬时交互，工作台退位为深度与透明空间** | 问答、审批拍板、请缨接手留在灵动岛/语音闭环；工作台负责长产物预览、证据对照、并发排障，以及统一透明入口 **「WALLA 眼中的我」**。 |

---

## 3. 明确不做（Non-Goals & 工程红线）

- **不做云端常驻托管**：不把用户邮件、日历凭据或聊天记录托管到第三方云端；不唤醒休眠中的 Mac，不用 `powerSaveBlocker` 对抗 MacBook 合盖硬件休眠。
- **不做无边界全量向量库 / 盲目离线预计算**：日常活跃认知靠空闲整理持续压缩在精炼条目内，不预先建设重型向量库；不做《Sleep-time Compute》式的开放域问题盲猜预计算。
- **不做持续后台录屏、全时监听或越权自动执行**：严格延续 [ADR-0003](../adr/0003-auto-context-and-desktop-control-boundary.md) 与 [PRODUCT.md](../../PRODUCT.md) 红线；偏好与请缨绝不绕过宿主 `Approval`，绝不关闭用户日常浏览器或既有标签页。
- **严禁破坏独立用户资产**：所有新增表与迁移完整保留 `data/pi/settings.json`、`data/pi/auth.json`、模型配置及 `usage_records` 用量账本。

---

## 4. 深度模块架构（Codebase Design 优化版）

为防止已经很重的 [Workbench](../../src/core/workbench.ts)（1,524 行）和 [HostApp](../../src/electron/host-app.ts)（1,167 行）继续膨胀为上帝模块，同时避免引入没有实际杠杆的浅层转发层（如提前建通用 `SignalBus` 或单适配器 Repository），新架构在现有底座旁新增 **3 个高深度模块**，使复杂性集中、调用面极小、测试直接压在模块接口上：

```text
Electron 宿主壳（src/electron/）
  ├─ HostApp（薄装配：挂载 IPC、把 OS 适配器注入核心模块、转发投影状态）
  ├─ IslandSurfaceProjector【新·纯函数深化模块】
  │    合并现有 DeliveryObserver + IslandMachine 优先级，纯函数投影唯一灵动岛表面与合并单卡
  └─ ElectronPowerAdapter（OS 适配器，实现 SystemPowerPort 接缝）
           │
           ▼ 依赖单向流入 src/core/（零 Electron / 窗口依赖）
核心域内核（src/core/）
  ├─ Workbench（现有：Home / Task / Run 生命周期 + ExecutionScheduler + InterventionCoordinator + CapabilityHub）
  ├─ CognitionModule【新·深度模块】
  │    4 个高杠杆接口隐藏：三类 SQLite 认知表、CAS 乐观锁、撤回墓碑防复生、
  │    精简条件注入预算、L1 遗忘撤销声明、以及空闲整理引擎（Dreamer）全套闭环
  └─ ProactivityModule【新·深度模块】
       4 个高杠杆接口隐藏：静音规则、去重/新鲜度/失效核验、预算控制、
       一次性 Commitment 跨重启履约、以及 Offer 生命周期（不再拆浅层 SignalBus）
           │
           ▼ 共享本地存储与受控外部接缝
  ├─ Store（SQLite 本地主权；内存库本地可替代，不包假想 Repository 接缝）
  └─ 真实外部接缝（仅在「生产 + 测试」≥2 适配器处设立 Port）
       • ModelInferencePort（PiHost 轻量推理适配器 / 确定性测试桩）
       • SystemPowerPort（Electron powerMonitor 适配器 / 可控测试桩）
       • ClockPort（系统时钟 / 可控测试时钟）
       • ProactiveSourceAdapter（延迟到阶段 C 接外部 MCP 源时才启用）
```

### 4.1 为什么这样切分（深度、局部性与接缝纪律）

1. **删除浅层转发（通过 Deletion Test）**：去掉泛化的独立 `SignalBus` 总线层。在当前阶段，任务事件已在 `Workbench`，电源事件已在 `HostOs`，额外包一层事件信封再拆包只会增加样板代码。把规则过滤、守约与请缨收拢进一个 `ProactivityModule`，删掉它复杂性就会散落到 N 个调用方，因此它真正赚回了存在价值。
2. **不把认知塞进 `CapabilityAdapter`**：[CapabilityAdapter](../../src/core/capability-hub.ts#L37-L63) 拥有 13 个面向外部副作用能力的方法（截图、产物路径、附件暂存、会话清理等）。把认知硬塞进去会制造 10 个空桩方法。`CognitionModule` 作为 `Workbench` 的平级深度模块，只在 `Workbench` 组装当轮 `runtimeContext` 与注册受控认知 Tool 时通过极窄接口协作。
3. **局部性（Locality）保证核心不变量**：
   - 对话内认知 Tool 写入与「WALLA 眼中的我」面板编辑**共用同一入口 `CognitionModule.applyUserAction()`**；版本号冲突检测、写入撤回墓碑、`explicit > inferred` 优先级与防重复提交全锁在一处，“改一次，两处生效”成为结构性保证。
   - 现有 `DeliveryObserver` 与新 `Offer` 卡片不再各自往 `HostApp` 推送状态，统一收口到纯函数 `IslandSurfaceProjector`，同源交付与请缨的单卡合并、过期自动消失、投屏隐身屏蔽都在一处算清。
4. **严格接缝纪律（Seam Discipline）**：
   - **本地可替代依赖**（SQLite `Store`）：测试直接跑内存 SQLite，不设立多余的 `MemoryRepository` 抽象接口。
   - **真正外部 / OS 依赖**（模型推理、macOS 电源状态、系统时钟）：存在生产适配器与确定性测试适配器两套真实实现，设显式 Port 接缝并由调用方注入。
   - **外部信号源适配器**（`ProactiveSourceAdapter`）：在阶段 C 实际接入至少 2 个源（如内部任务源 + MCP 日历/邮件源）时再开放，避免阶段 A/B 出现单适配器假想接缝。

---

## 5. 深度模块 1：`CognitionModule`（认知与空闲反思）

### 5.1 外部接口（Caller 与 Test 共同面对的唯一表面）

`CognitionModule` 对外只暴露 **4 个高杠杆方法**（及明确不变量与错误语义），内部隐藏三张表、水位线与整理状态机：

| 方法 | 输入 → 输出 | 核心不变量与契约 |
| --- | --- | --- |
| **`buildTurnContext(input)`** | `{ sessionId, scopeHint, maxCodePoints }` → `{ runtimeContextText, appliedItemIds }` | **纯读零副作用**。按优先级 `temporary > explicit > inferred`（同层更具体 scope 优先）与字符预算（默认 ≤ 600–800 码点）装配带 `[条件]` 标签的精简活跃认知与活跃关注；若当前会话存在 L1 撤销记录，自动附带最小撤销声明防助手历史复述带偏。预算不足整条省略，不截断半句。 |
| **`applyUserAction(cmd)`** | 联合指令：`remember \| correct \| retract \| trackAttention \| resolveAttention`（含 `expectedVersion?`、`sourceOrigin`、`evidenceRef`）→ `{ ok, snapshot \| conflict }` | **唯一写入入口**（主对话认知 Tool 与「WALLA 眼中的我」面板共用）。统一做 Zod `.strict()` 校验；拒绝网页/翻译/选区伪造写入；CAS 版本校验防旧窗口覆盖新纠正；执行 `retract` 时自动在同事务删除有效条目并写入 `RetractionTombstone`，调用方无需知道墓碑存在。 |
| **`inspect()`** | 无参 → `{ preferences, attentions, lastDreamReport }` | 返回「WALLA 眼中的我」完整只读投影，明确标注 `origin`（你告诉我的 / 我推测的）、适用条件与原始对话出处。 |
| **`consolidate(signal)`** | `AbortSignal` → `{ status: 'skipped_no_delta' \| 'committed' \| 'aborted' \| 'discarded_conflict', changesCount }` | 执行一次有界空闲反思（Dreamer）。仅读取上次 `watermark` 之后的新增对话；无新增直接返回 `skipped_no_delta`（**0 模型调用**）；支持外部抢占中断；提交前在事务内校验版本号与墓碑，绝不覆写 `explicit` 条目，绝不复活已撤回项，不产生任何外部执行副作用。 |

### 5.2 隐藏在接缝背后的实现细节

- **SQLite 内部三表分离**（与 `Task`/`Artifact`、`data/pi/`、`usage_records` 彻底隔离）：
  1. `memory_items`：`scope`（`global | project | scene | temporary`）、`condition`、`content`、`origin`（`explicit | inferred`）、`evidence_refs`、`expires_at`、`version`、`status`。
  2. `attention_items`：`summary`、`due_at`、`linked_task_ids`、`evidence_ref`、`status`（`active | resolved | expired | cancelled`）。
  3. `retraction_tombstones`：`topic_fingerprint`、`summary`、`evidence_cutoff_id`、`retracted_at`。
- **即时写入 + 空闲整理双轨**：
  - 实时对话中用户明确表达偏好、临时例外或撤回时，主对话模型顺手调用映射到 `applyUserAction()` 的受控认知 Tool，**当轮立刻生效、无需宿主硬编码口语正则、无额外隐藏轮次**；
  - 空闲窗口中由 `SystemPowerPort` 驱动 `consolidate(signal)`（满足：设备非 `suspend` + 用户空闲/刚锁屏 + 无活跃前台任务 + 电量充足 + 未超每日次数上限），单次增量调用轻量或主模型完成四件事：① 提炼隐性重复纠正为 `inferred`；② 对照正反例收窄 `condition`（如区分「汇报简短」与「讲原理举例」）；③ 合并冗余、清理过期 `attention_items`；④ 若用户开启闲聊请缨开关，返回未交办候选供 `ProactivityModule` 评估。
  - 通过校验的 `inferred` 条目**静默生效**，并在「WALLA 眼中的我」透明可查、一键可改可撤。
- **两级遗忘语义（如实向用户披露）**：
  - **L1 停止使用（默认，保留聊天记录）**：通过 `applyUserAction({ type: 'retract' })` 删除有效条目 + 写墓碑 + 当会话 `buildTurnContext` 注入最小撤销声明，明确告知原对话仍保留；
  - **L2 彻底抹除**：用户显式删除原始对话或开启干净上下文时执行会话历史截断，并明确说明损失连续性。
- **历史考古按需检索**：日常问答靠精简条件注入不走检索；仅当用户显式追问历史原因（如「当时为什么选密码」）时按需调用只读检索工具，先按范围与状态过滤，再对中文短词采用字面子串/元数据匹配（避开 SQLite FTS5 `unicode61`/`trigram` 中文二字词漏查缺陷）。

---

## 6. 深度模块 2：`ProactivityModule`（守约与主动请缨）

### 6.1 外部接口（统一收口原 SignalBus / Gate / Commitment / Offer）

| 方法 | 输入 → 输出 | 核心不变量与契约 |
| --- | --- | --- |
| **`registerCommitment(input)`** | `{ summary, checkAt, expiresAt, condition, entityRefs }` → `{ commitment }` | 仅由用户明确交办触发，跨重启持久化。不阻塞对话与已有任务。 |
| **`evaluateTrigger(trigger)`** | `TaskSettled \| SystemUnlocked \| CommitmentDue \| DreamerCandidates \| ExternalFacts` → `{ newOffers, dueReports, expiredIds }` | **所有主动逻辑的唯一门禁漏斗**。内部按顺序执行 4 道确定性检查：① 源开关（默认档位 A：仅内部任务/守约与唤醒开启，闲聊候选与外部 MCP 默认关闭）与静音规则；② 去重键与新鲜度/失效核验；③ 休眠超期守约静默过期（绝不补发马后炮）；④ 冷却与重复合并。通过门禁的多项结果全部进入有序队列（**不因界面一次只露 1 张卡而丢弃其他有效项**），仅高价值候选按需调用 `ModelInferencePort` 生成自然语言提议。 |
| **`respondToOffer(id, action)`** | `accept \| refine \| ignore \| dismissOnce \| muteCategory(scope)` → `{ dispatchIntent? }` | `ignore` 安静收起不推断讨厌；`dismissOnce` 仅抑制当前事件；`muteCategory` 写入门禁静音规则；`accept` **仅返回待转交 `Workbench` 的意图对象（不直接执行）**，原有 `Approval` 审批红线 100% 生效。 |
| **`listActiveState()`** | 无参 → `{ activeOffers, activeCommitments, sourceToggles }` | 供 `IslandSurfaceProjector` 投影与「WALLA 眼中的我」展示控制。 |

### 6.2 三分主动状态机硬合同

- **`Intervention`（沿用现有 [InterventionCoordinator](../../src/core/intervention-coordinator.ts)）**：阻塞原 `Task` 的审批/方案/登录卡点，与 `ProactivityModule` 物理隔离，绝不混用。
- **`Commitment`（一次性守约）**：由 `ProactivityModule` 内部持久表管理；到期执行一次核查，问题已解则静默归档，Mac 合盖睡过有效期则静默失效。
- **`Offer`（主动请缨）**：短暂易逝对象，自带理由、1–2 个动作、交付预览与失效条件；事实失效即自动撤回，未选绝不执行。

---

## 7. 深度模块 3：`IslandSurfaceProjector`（纯函数表面投影与三层容量）

深化现有 [delivery-observer.ts](../../src/electron/delivery-observer.ts) 与 [island-machine.ts](../../src/electron/island-machine.ts)，对外只暴露**单个纯函数接口**（无副作用、零 Electron 窗口依赖），将**“自动弹出时的克制”**与**“多任务/多请缨时的充足容量”**彻底解耦：

- **输入**：`(taskSnapshots, pendingInterventions, activeOffers, dueCommitments, islandInputs)`
- **输出**：`{ surface, priority, focusCard, pendingCount, groupedQueue: { approvals, deliveries, offers } }`
- **三层容量与投影不变量**：
  1. **严格优先级链**：`desktop_control` > `stealth` > `voice_listening / drop_zone` > `input` > `approval` > `delivery` > `offer`（新增，排在 `delivery` 之后、`live_tasks` 之前，不抢焦点）> `live_tasks` > `hover_peek` > `idle`；
  2. **第 1 层 · 自动弹出只露焦点单卡 + 堆叠角标**：有新动态且用户未主动展开时，灵动岛只突出展示优先级最高的 1 张 `focusCard`，并在卡片旁附带轻角标（如 `+ 还有 3 项`），支持顺手切换下一张或一键展开；用户继续工作不理会时，焦点卡安静缩回顶边，仅保留轻数量徽标，**绝不丢弃队列中的其余项**；
  3. **第 2 层 · 按需展开全览（多卡 / 分组清单）**：点击 `+N` 角标、拉开灵动岛抽屉或主动追问时，完整展示 `groupedQueue`（按审批 / 交付 / 请缨分区），支持自由挑着处理而不受单卡 FIFO 限制；
  4. **第 3 层 · 工作台深度接管**：需要对照长产物、浏览多份证据或管理大批量并发任务时，一键切入工作台不限容量查看；
  5. **同源合并与失效即撤**：绑在同一任务结果上的 `delivery + offer` 自动合并成同一条，不占两个名额；任一项被取消或过期，下一次投影自动从焦点与队列中同步移除。

---

## 8. 测试策略：接口即测试面（Replace, Don't Layer）

放弃难以日常执行的重型 7 天双盲仪式，改为**「接口级黑盒自动化测试 + 轻量真实自用校准」**：

1. **自动化确定性测试（直接压在 3 个模块的外部接口，不测内部私有实现）**：
   - **`CognitionModule` 接口测试**（内存 SQLite + 假 `ModelInferencePort` + 假 `ClockPort`）：
     - 验证 `applyUserAction` 在明确写入、临时覆盖到期恢复、旧版本 CAS 冲突拒绝、以及撤回后重启 + 重跑 `consolidate` 永不复生；
     - 验证 `consolidate` 回放「汇报催短 + 学原理要例子 + 一次性细节要求 + 明确撤回」样本时，产出带场景条件的收窄偏好、忽略一次性例外、中途 `AbortSignal` 中断不落脏数据；
     - 验证 `buildTurnContext` 遵守预算上限，并在 L1 撤销后附带撤销声明。
   - **`ProactivityModule` 接口测试**（内存 SQLite + 假 `ClockPort` + 假 `ModelInferencePort`）：
     - 断言重复信号、已静音类别、已取消安排、休眠超期守约全部 **0 次模型调用、0 条 `Offer` 输出**；
     - 断言 `respondToOffer('ignore')` 不改静音规则、`accept` 只产出意图不直接越权执行。
   - **`IslandSurfaceProjector` 纯函数测试**：
     - 断言 `stealth` / `desktop_control` / `approval` 绝对压制 `offer`；同源 `delivery + offer` 合并单卡；失效即收回。
   - **存储与安全回归**：迁移后 `data/pi/*` 与 `usage_records` 零丢失；SQLite 重建表严守 `PRAGMA foreign_keys=OFF` 在事务外执行与 `foreign_key_check`。
2. **轻量真实自用校准（每阶段上线后自用 3–5 天）**：
   - 记录实际发生的“少解释了一次”与“理解偏了/多嘴了”实例；通过 `usage_records` 单独核对 Dreamer 与 Gate 的真实 Token 成本并微调阈值。

---

## 9. 开放设计细节（进入各阶段 Spec 时定案）

1. **SQLite 迁移版本编排**：**已在阶段 A 落地 `v8→v9`**（2026-12-13，仅新增 `memory_items` / `attention_items` / `retraction_tombstones` / `cognition_meta`，事务内 `PRAGMA foreign_key_check`）；`v9→v10` 仍留给后续守约/并发层，避免反复重建旧表。
2. **Dreamer 模型调用记账归属**：**已落地**：`PiHost.modelInferencePort` 以 `usageTag: 'cognition:dreamer'` 调用控制面 `complete_json`，宿主以 `session_id = 'cognition:dreamer'` 记入 `usage_records`，与前台对话清晰区分。
3. **L1 遗忘的真实模型实测**：阶段 A 跑通后用真实主力模型验证“同会话撤销声明”抑制历史复述的稳定性；若偶发泄露，在撤回提示旁提供一键“开启新上下文”。

---

## 10. 整体实施路线重排（已确认顺序 1）

| 阶段 | 核心交付模块与范围 | 与原路线关系 | 阶段验证焦点 |
| --- | --- | --- | --- |
| **基线收口** | 验收并收口当前工作区 2026-12-12 输入栏草稿/交接增量 | 保持 Wave 1–4 干净基线 | 既有单测 + 人工真机抽查 |
| **阶段 A · 认知与空闲反思** | 落地 `CognitionModule`（含内部三表、受控认知 Tool、`Dreamer` 整理与 `ElectronPowerAdapter`）、工作台「WALLA 眼中的我」 | **新增前置阶段**（立刻在日常 `Home`/灵动岛兑现“越处越懂”） | `CognitionModule` 接口回放集 + 真实日常问答校准 |
| **阶段 B · 本地能力沙箱与 MCP** | `CapabilityHub` 本地文件沙箱、受控命令、`Skill` 动态装配与 `@modelcontextprotocol/sdk` 懒加载池（含前置审计消债） | **原 Wave 5** | 本地文档核对与外部 MCP 连接跑通 |
| **阶段 C · 守约、请缨与投影统一** | 落地 `ProactivityModule`、`IslandSurfaceProjector`、`ProactiveSourceAdapter`（含 MCP 外部源）与默认档位 A 设置 | **新增 Companion 主动层**（建立在成熟认知 + 真干活能力之上） | `ProactivityModule` 与投影纯函数测试 + 晨间交接实测 |
| **阶段 D · 不限并发与品牌收口** | 解除 `Workbench` 单槽全局锁、`(browserId, tabId)` 排他租约、物理品牌重命名（`CodeLead`→`WALLA`）、多权限引导与打包验收 | **原 Wave 6–7** | 并发压力测试与 macOS 打包烟测 |

---

### 下一步（待你确认）

请审阅这份 `codebase-design` 优化版定稿，确认 **批准定稿（Approve）**、**修改局部（Revise）** 或 **重来（Start over）**。

批准后衔接顺序：
1. 同步更新 [PRODUCT.md](../../PRODUCT.md)、[需求基线](../requirements.md)、[架构与数据](../architecture.md)、[任务状态](../../tasks/todo.md) 并沉淀对应 ADR；
2. 进入 **阶段 A（`CognitionModule`）** 的详细技术 Spec、SQLite `v8→v9` 迁移与认知 Tool Zod 契约设计。

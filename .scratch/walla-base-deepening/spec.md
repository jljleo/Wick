# WALLA 宿主与引擎底座深化（Pre-Phase 2/3 Prefactoring）

Status: ready-for-agent
Related ADRs: ADR-0001 Dual-Window Companion Topology, ADR-0002 Host-Enforced Local Capability Boundary
Domain vocabulary: GLOSSARY.md

## Problem Statement

在进入 Phase 2（按需看屏感知、`Folder Grant` 本地目录授权、废纸篓删除、三档受控命令、本地 `Skill` 与懒加载 MCP 以及统一 `Approval` 门禁）与 Phase 3（产品层不限并发、资源租约与 SQLite v9 迁移）之前，WALLA 宿主与引擎底座存在五类结构性摩擦：

1. **能力耦合与双轨人工协同泄漏**：任务协调 `module` 直接内嵌浏览器专有编排、`Artifact` 路径约定、结果复核提示与 `Plan` / `Input` 状态机，而工作区契约、底层存储、会话启动与测试夹具也多处硬绑定浏览器单一主体，且仍残留零生产者的历史浏览器事件分支。每新增一项 `Capability` 或统一 `Approval` 门禁，都需要跨十余处联动修改。
2. **忙态锁重叠与三重超时漂移**：任务协调 `module`、模型运行时宿主、常驻工作进程与会话运行器各自维护独立的忙态标记、等待人工判定与 `Run` 超时计时器，并存在循环回调耦合。只要有空闲常驻工作进程尚未回收，用户就会被误判为运行中而无法调整模型配置或刷新供应商目录。
3. **宿主入口缺少组装 `seam` 与浅层 IPC 透传税**：渲染层接口声明、通道常量表、预加载逐方法转发、校验注册表与宿主主入口形成五层 `shallow` 透传链路，且部分动作游离于统一校验注册之外。主入口在加载时即绑定模块级全局状态并执行启动副作用，迫使集成测试在运行期通过打包工具动态伪造模块才能覆盖纯通知判断与宿主接口。
4. **存储重复校验、N+1 投影浪费与缺少迁移 `seam`**：同一套 Pi 会话用量日志校验逻辑同时存在两份且其中一份已无调用者；任务摘要计算为获取单任务用量而构造完整多维统计并丢弃其余维度，同时反向依赖浏览器结果启发式；数据库打开入口只做版本拒载而缺少版本化迁移 `seam`。
5. **Worker 协议复用与浅层微模块**：控制面诊断认证与常驻 `Run` 会话复用同一个 Worker 入口并依赖消息名字符串前缀嗅探分流；若干仅含一两行透传或静态枚举的 `shallow` `module` 增加了跳转成本，部分测试直接绕过外层 `seam` 断言内部辅助函数。

## Solution

通过纯内部架构深化（Behavior-preserving Prefactoring）清洗宿主、核心调度、存储与 Worker 之间的五条核心 `seam`：

- 抽出 `CapabilityHub`（将现有浏览器能力迁为首个可插拔 `adapter`）与 `InterventionCoordinator`（统一 `Plan` / `Input` 生命周期并预留 `Approval` 分支），同时清除零生产者的历史浏览器事件死分支。
- 抽出 `ExecutionScheduler` 统一持有 `Run` 串行控制、常驻工作进程生命周期与唯一权威超时/等待暂停计时器，解除任务协调与模型运行时宿主之间的循环锁，修复空闲常驻进程误锁模型配置与供应商刷新的问题。
- 以单一声明式 IPC 注册表消除机械透传胶水并收口全部渲染层动作校验，再从宿主主入口剥离纯函数通知观察器与可注入依赖的 `HostApp` 组装 `seam`，使宿主测试直接通过内存注入 `adapter` 运行。
- 合并单一会话用量校验真源与用量契约，优化单任务用量聚合查询，解除存储投影对浏览器启发式的反向依赖，并在存储打开入口建立版本化迁移运行器 `seam`。
- 将 Worker 拆分为控制面与常驻会话两个独立显式入口，删除无深度网络包装，将静态技能目录与工具工厂合并为单一 `SkillRegistry`。

全过程对渲染层接口、SQLite v8 表结构与单任务并发策略保持兼容，保留用户模型配置、认证状态、历史用量账本与绝不关闭用户日常浏览器的安全红线。

## User Stories

1. As a WALLA user, I want existing browser automation tasks to behave identically after host deepening, so that internal cleanup introduces no regressions.
2. As a WALLA user, I want to change model settings or refresh providers immediately after a task finishes even while its resident worker remains cached, so that idle background workers never falsely block configuration.
3. As a WALLA user, I want `Run` timeouts and pauses during `Plan` or `Input` waiting to follow one authoritative clock, so that execution never aborts early or hangs due to drifting timers across layers.
4. As a WALLA user, I want my daily Chromium browser processes and open tabs left untouched across task cancellation, archiving, deletion, and app exit, so that privacy and browsing continuity stay guaranteed.
5. As a WALLA user, I want existing model credentials, settings, and historical usage ledgers preserved without alteration, so that refactoring never loses personal data or spend history.
6. As a WALLA user, I want `Task` histories, active `Run` timelines, `Artifact` screenshots, and pending `Intervention` cards in the workbench and companion to render identically, so that host changes remain invisible to daily workflows.
7. As a capability implementer preparing for Phase 2, I want a single `CapabilityHub` `seam` with pluggable `adapter` registration, so that adding on-demand Screen `Context`, `Folder Grant` file operations, Trash deletion, `Command`, and MCP requires no browser-specific hacks inside task orchestration.
8. As a capability implementer preparing for Phase 2, I want `Artifact` path ownership checks and milestone image serving abstracted behind the capability `seam`, so that screen captures and local outputs reuse one host-enforced gate.
9. As a capability implementer preparing for Phase 2, I want external side-effect `needs_review` tracking to depend on generic capability metadata rather than browser heuristics, so that storage projections stay decoupled from specific adapters.
10. As a capability implementer preparing for Phase 2, I want `InterventionCoordinator` to own `Plan`, `Input`, and an extensible `Approval` state machine in one `deep` `module`, so that ADR-0002 approval gates integrate at a single `seam`.
11. As a capability implementer preparing for Phase 2, I want dead zero-producer legacy browser event schemas and UI branches removed, so that new capability timelines and artifacts have one clean event contract.
12. As a capability implementer preparing for Phase 2, I want static skill metadata and skill loading merged into one `SkillRegistry` `module`, so that local `SKILL.md` discovery can later expand in one place.
13. As a scheduler implementer preparing for Phase 3, I want all `Run` execution, worker lifecycle, and timeout policy concentrated in `ExecutionScheduler`, so that lifting the single-task lock and adding resource leases require editing one `deep` `module`.
14. As a scheduler implementer preparing for Phase 3, I want model runtime configuration locking to observe only genuinely executing `Run`s rather than resident process count, so that concurrent worker pools and LRU hibernation can operate freely.
15. As a storage implementer preparing for Phase 3, I want a versioned migration runner `seam` inside the database store, so that upgrading from SQLite v8 to v9 runs atomically with rollback protection while preserving usage records.
16. As a storage implementer preparing for Phase 3, I want a single authoritative Pi session usage log validator, so that future session entry additions cannot silently diverge across copies.
17. As a storage implementer preparing for Phase 3, I want per-task usage queries to aggregate directly in SQL rather than discarding multi-dimensional reports, so that workspace snapshot generation avoids redundant N+1 computation.
18. As an Electron host maintainer, I want a single declarative IPC registry driving preload bindings, Zod validation, and sync broadcasts, so that adding Phase 2 and Phase 3 endpoints avoids repetitive edits across five `shallow` files.
19. As an Electron host maintainer, I want previously out-of-band shell actions brought into the same declarative validation registry, so that no host action bypasses uniform IPC verification.
20. As an Electron host maintainer, I want `GoalLeadApi` types and runtime behavior preserved verbatim for the renderer, so that UI layers require zero adaptation during host deepening.
21. As an Electron host maintainer, I want Electron OS primitives isolated behind narrow adapters at the `HostApp` `seam`, so that window lifecycle, tray, and IPC routing can be tested in memory without module-level globals.
22. As an Electron host maintainer, I want delivery and unread-notification diffing extracted into a pure `DeliveryObserver` `module`, so that notification edge cases are verified deterministically without spawning Electron or bundling code.
23. As a test maintainer, I want host IPC and companion window integration suites to run directly against `HostApp` without runtime bundler hijacking, so that failures report accurate stack traces and tests execute quickly.
24. As a test maintainer, I want worker error classification and browser capability behavior tested through their deepened `interface`s rather than private helper imports, so that internal refactors do not break brittle helper tests.
25. As a runtime maintainer, I want short-lived provider auth/probe workers separated from long-lived agent session workers, so that worker startup never relies on message-prefix sniffing.

## Implementation Decisions

- **行为保持深化边界**：本专项严格限定为内部重构，维持渲染层全部 `GoalLeadApi` 契约不变、SQLite 维持当前版本（v8）且不新增业务功能；仅顺带修复空闲常驻进程误锁模型配置与供应商刷新的既定缺陷，并删除确认零生产者的死分支与冗余包装。
- **统一人工协同协调**：新增 `InterventionCoordinator` `deep` `module`，集中托管 `Plan`（`minor` 自动放行、`initial`/`material` 阻塞等待）、`Input`（结构化问答与自由输入）以及内部状态机预留的 `Approval` 分支的注册、应答校验、幂等拒错、任务取消/暂停/退出清理与崩溃恢复待办清零，并对外提供权威的“是否处于阻塞等待”状态查询。
- **能力中枢与首个浏览器 `adapter`**：新增 `CapabilityHub` `seam` 与统一 `CapabilityAdapter` 协议，接管能力注册、工具调用分发、上下文提示构建、`Artifact` 截图读取归属校验与通用副作用 `needs_review` 判定；现有日常浏览器工具链收口为首个 `BrowserCapability` `adapter`，解除任务协调、跨进程协议、工作区契约与 Pi 会话构建对浏览器专有字段的硬绑定；同步清除零生产者的历史 `event.browser` 结构与相关分支（读取历史持久化事件行时对遗留字段做兼容剥离而不崩溃）。
- **单一权威调度与超时**：新增 `ExecutionScheduler` `deep` `module`，统一承担 `Run` 串行互斥、常驻工作进程池管理与唯一权威的 `timeoutMinutes` 计时器（由 `InterventionCoordinator` 的阻塞等待状态驱动暂停与恢复）；删除工作进程层与会话层两套重复超时计时器及等待判定；解除模型运行时宿主与任务协调之间的循环状态回调，配置锁仅观测“是否存在真正执行中的 `Run`”。
- **声明式 IPC 注册表与宿主组装 `seam`**：用单一纯数据声明式注册表同时驱动 Preload 暴露、Zod `.strict()` 入参校验、动作注册与同步广播作用域，并将此前散落在主入口之外的桌面动作全部纳入统一注册；将宿主初始化从模块加载副作用中解耦为可注入 OS `adapter` 的 `createHostApp` 组装 `seam` 与纯函数 `DeliveryObserver`，保持全局唯一入口的薄适配形态。
- **存储去重与版本化迁移 `seam`**：保留唯一一份 Pi 会话日志用量校验实现并移除无调用者的重复副本；合并薄重导出用量契约；将单任务用量统计改为直接 SQL 聚合；移除存储视图层对浏览器启发式的反向依赖；在数据库存储入口内置版本化迁移 runner `seam`（当前保持 v8，为未来 `v8 → v9` 事务升级与 `usage_records` 保留做好结构准备）。
- **显式双 Worker 与单一技能注册**：将混跑控制面与常驻会话的单一 Worker 入口拆分为独立控制面 Worker 与独立会话 Worker，分别使用严格隔离的输入契约，彻底移除字符串前缀嗅探；内联网络 fetch 代理并删除仅含单行透传的网络包装 `module`；合并静态技能目录与技能工具加载为单一 `SkillRegistry` `module`，保持 Pi SDK 薄适配白名单约束不泄漏到主进程。

## Testing Decisions

- **核心原则（Replace, Don't Layer）**：在每个深化后的新 `seam` 外部 `interface` 上断言可观测行为；清理绕过 `seam` 直测私有辅助函数的脆弱单测以及测试期运行打包工具的动态劫持逻辑。
- **五大测试 `seam`**：
  1. **宿主组装与 IPC `seam`**：直接向 `createHostApp` 注入内存级 Electron OS `adapter`（窗口、托盘、菜单、对话与外壳动作），在宿主接口层覆盖全部 IPC 校验、错误映射、双窗协调与 `DeliveryObserver` 通知规则，彻底淘汰测试期动态打包绕路。
  2. **任务协调、能力与调度 `seam`**：沿用任务工作台集成测试缝（真实 SQLite 存储 + 内存 `CapabilityAdapter` + fake 运行时），覆盖浏览器动作、`Plan`/`Input` 协同、单权威超时与人工等待暂停、空闲常驻进程不锁定模型配置。
  3. **存储与迁移 `seam`**：使用本地真实 SQLite 临时数据库测试 `Store` 版本化迁移 runner（正常打开 `v8`、未来版本 409 拒载、注入 `v8 → v9` 模拟迁移的事务原子性与失败回滚、`usage_records` 完整保留）、直接聚合 `taskUsage` 与历史遗留事件行兼容读取。
  4. **Worker 与技能 `seam`**：分别通过控制面 Worker 与常驻会话 Worker 外部消息协议验证错误分类、取消与超时中止信号响应，以及 `SkillRegistry` 列表和 `load_skill` 工具输出。
  5. **Renderer 与真机回归门禁**：每张票保持现有前端测试、Node/Electron 测试与静态护栏检查全绿；收口阶段执行真实 Electron 双主题视口烟测，验证运行时零控制台与页面错误。

## Out of Scope

- Phase 2 新用户功能实现：按需看屏截图抓取与多模态传图、`Folder Grant` 本地目录写入代理、系统废纸篓删除、三档受控本地命令执行、外部本地 `SKILL.md` 目录扫描与 MCP 服务器接入。
- Phase 3 运行时策略变更：放开全局单任务执行锁实现不限并发、`(browserId, tabId)` 排他租约、独立工作窗与实际 SQLite `v8 → v9` 表结构迁移。
- Phase 4 物理品牌重命名（`CodeLead`/`goallead` → `WALLA`/`walla`）及打包标识符变更。
- 任何渲染层视觉、布局、组件样式或 `GoalLeadApi` 方法签名变更。

## Further Notes

- 本规格拆分为 `01–08` 共 8 张按依赖顺序排列的 Tickets（见本目录 `issues/`）。前两张（存储用量去重与迁移 `seam`、清除零生产者旧浏览器事件）无前置阻塞，可最先启动。
- 实施阶段严格遵循每次只改当前票声明的文件范围与契约，并在最终收口时同步更新架构文档与任务状态快照。

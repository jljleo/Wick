# WALLA 当前任务与状态

> 唯一状态源。历史归档均保留在 Git 历史中。

## 已完成里程碑

- [x] **工程技能与领域文档初始化**：配置 `.scratch/` 本地规划载体（`docs/agents/`）、建立根目录标准术语表 [GLOSSARY.md](../GLOSSARY.md) 与架构决策记录 [docs/adr/](../docs/adr/)。
- [x] **方案 A 清场与底座验证（2026-11-29）**：移除 `release/`、`work/`、`docs/design-v2/`、整套旧 `src/renderer/` 与旧 UI 测试，精简 6 份核心文档；保留已验证 `Pi SDK 1.6.0` / 浏览器 / SQLite v8 引擎底座（`npm run check`、`npm run build`、`npm run test:ui` **1/1**、`node --test` **187/187** 全绿）。
- [x] **WALLA Wayfinder 全地图决策与原型定稿（01–08 全部关闭）**：完成 Electron macOS/Pi SDK 调研（01–02）、领域模型与术语表（03）、按需看屏边界（04）、本地能力沙箱（05 / [ADR-0002](../docs/adr/0002-local-capability-sandbox-and-approval.md)）、双窗拓扑（06 / [ADR-0001](../docs/adr/0001-dual-window-companion-topology.md)）、不限数量并发与 FIFO 队列修订（07），以及无框桌面小方盒 + 经典工作台/分组设置原型验真（[08](../.scratch/walla-desktop-assistant/issues/08-new-product-form-interactive-prototype.md)），规格已冻结写入 [DESIGN.md](../DESIGN.md)、[PRODUCT.md](../PRODUCT.md) 与 [docs/requirements.md](../docs/requirements.md)。
- [x] **Phase 1 双窗与前端闭环（2026-11-30）**：完成伴侣窗、工作台、七分组设置及异步状态失效同步。`npm run check`、`npm run build` 通过；UI 测试 **60/60**，Node 测试 **198/198**，品牌卫生扫描通过。隔离配置的真实 Electron 验证了双窗、主题同步、浏览器桥接、跨窗创建任务和导航；macOS 全屏 Space 上透明面板和托盘拖动仍待人工验收。未用真实供应商调用模型。
- [x] **双窗评审修复（2026-11-30）**：修复主窗冷启动显示、伴侣 Esc、模型配置错误、草稿恢复保护及等待中任务跳转，清理重复偏好通知与未使用接口。`npm run check`、`npm run build`、UI **63/63**、Node/Electron **198/198** 通过；隔离真实 Electron 回归覆盖窗口可见性、键盘收拢及草稿保护。未进行人工视觉验收或真实供应商调用。
- [x] **WALLA v2 早期验证快照（2026-11-30，已由 Wave 1–3 与审阅修复覆盖）**：完成首轮冷启动主题回退、自动弹卡与焦点保护、双窗草稿保护、Home 任务隔离等修复与双批阶段快照（`UI 73/73 → 87/87`，`Node 199/199` / `193/193`）。

- [x] **WALLA 体验打磨（Wave 1–3）与 Code Review 收口（2026-12-01，已提交 `770e9e0`）**：完成 macOS 原生菜单与融合顶栏、`window-state.json` v2（补充字段字典）、双窗草稿与按任务未读隔离、旧版 `GoalLead` 用户目录识别、`GlanceBubble` 多待办翻页与直达工作台、`PiHost` 后台刷新配置放开与方案 A 真实模型探针、`ArtifactGallery`/`TaskSidebar`/`SafeMarkdown`/`useCopyFeedback`、`DESIGN.md` 色值与 4px 栅格对齐。`npm run check`（`tsc --noEmit` + `Pi SDK 1.6.0`）、`npm run build`、UI **109/109**（`7` 文件）、Node **207/207** 全通过（无跳过）；真实 Electron 双窗交互 E2E（`10/10` 步骤，0 控制台/页面错误）通过。
- [x] **界面克制纪律落地与审阅修复（2026-12-01，已提交 `6b81d5e`）**：将 6 条界面与交互纪律写入 [DESIGN.md](../DESIGN.md)，完成设置页扁平化与按意图显隐改造并移除废弃 `src/renderer/components/ui/card.tsx`；完成工作台与共享组件去嵌套框/去标语/按意图显隐、新增 CI 机械护栏（`scripts/check-ui-guardrails.mjs`）并修复 5 项审阅问题。最终验证：`npm run check`、`npm run build`、UI **113/113**、Node **207/207** 全通过；真实 Electron `960×640` 双主题视觉复核无缺陷。

- [x] **WALLA 工作台信息架构、Composer 与桌面视觉重构及三批审查修复（2026-12-03，已提交 `1f54a0b`）**：
  - 完成 [工作台重构 01–18](../.scratch/walla-workbench-ui-refactor/spec.md)：左栏固定常驻入口、统一 Task 状态词典、居中懒创建与首条消息命名、本次会话紧凑 Task 引用；三个 Composer 统一为自适应无内框输入与 Context/目的地入口；Run 执行时间轴与按 Run 过滤 ArtifactGallery、transform 不确定进度条；单一 Primary 动作层级与 Intervention 扁平化；双主题 `--text-muted` / 五档字号 / 圆角 / 四档阴影 / danger 与语法色令牌、768px 统一基线与骨架屏、SafeMarkdown 语法高亮（`rehype-highlight`）与 UI guardrails/DESIGN.md 同步。
  - 完成三批 TDD 审查修复（发送链路 6 项、Run 时间轴与 Artifact 4 项、Primary 层级/对比度/导航选中态/正文搜索/Composer 缩窗裁切），[docs/bugs.md](../docs/bugs.md) 已清零。
  - 最新验证快照：`npm run check`、`npm run build`、`npm test` 全通过——UI **138/138**、Node/Electron **209/209**（无跳过）；真实 Electron 双主题 `960×640` 与 `1280×800` 覆盖 Companion buddy/command/preview、常驻/详情/运行/审批/紧凑引用/55 步展开、Quick Look/Artifact、Popover/AlertDialog、四组设置、空态与长草稿缩窗，均无横向溢出或 console/page error。
  - 仍待人工真机抽查项：真实供应商模型调用、OpenAI OAuth 重连「测试连接」、日常 Chrome 扩展配对/冷却联调、macOS 全屏 Space/拖拽、真实窗口焦点与系统快捷键冲突态；骨架瞬时态仅由延迟详情高层测试覆盖。

- [x] **WALLA 宿主与引擎底座深化（Pre-Phase 2/3 Prefactoring，2026-12-04）**：按 [spec](../.scratch/walla-base-deepening/spec.md) 的 8 张依赖票据完成纯内部深化，`GoalLeadApi` 对 Renderer 100% 不变、SQLite 保持 `user_version = 8`、`data/pi/` 与 `usage_records` 全程保留、取消/归档/删除/退出仍只释放本应用资源。
  - 01 存储：`usage-contract.ts` 合并入 `workspace-contract.ts`；唯一 `readSavedSessionUsage` 真源；`taskUsage` 改为直接 SQL 聚合；`Store(path, { targetVersion, migrations })` 版本化迁移 runner（v8 直开、更高版本 409、注入 `8→9` 事务升级与失败回滚、`usage_records` 100% 保留）。
  - 02 事件：删除零生产者 `event.browser`，全链路统一 `browserAction`，历史 `agent_events` 行读取时兼容剥离旧键；新写入含 `browser` 键被 `.strict()` 拒绝。
  - 03 Worker/技能：拆出 `pi-control-worker` / `pi-session-worker` 双显式入口（删除前缀嗅探与 `pi-network.ts`），静态技能目录与工具装配合并为 `SkillRegistry`（主进程零 Pi SDK 运行时加载）。
  - 04 协同：新增 `InterventionCoordinator`，统一 `Plan`/`Input`/预留 `Approval` 生命周期、幂等校验、取消清理与崩溃恢复待办清理，`isSessionWaiting` 成为唯一等待态真源。
  - 05 能力：新增 `CapabilityHub` + `BrowserCapability` 首个 adapter（动作分发、上下文提示、Artifact 归属校验、`needs_review` 判定、会话清理），跨进程协议改为通用 `kind:'capability'`，存储投影解除浏览器反向依赖。
  - 06 调度：新增 `ExecutionScheduler`，统一 Run 串行互斥、常驻进程回收与唯一权威超时（人工等待暂停），删除 worker/session 两套重复计时器；空闲常驻进程不再锁定 `selectModel`/`refreshProviders`/认证。
  - 07 IPC：`ipc-manifest.ts` 纯数据注册表（48 个方法，channel/packArgs/syncScope）同时驱动 Preload、Zod 校验与同步广播；`ipc-channels.ts` 删除；`revealBrowserExtension`/`showCompanionMenu` 归入统一校验注册。
  - 08 宿主：`host-app.ts` 组装 seam（可注入 OS 端口，无模块级状态，`start()`/`shutdown()`）+ 纯函数 `DeliveryObserver`；`main.ts` 退化为薄 Electron 适配；`test/electron-ipc.test.ts` 与 `test/companion-window.test.ts` 已移除测试期 esbuild 打包绕路。
  - 验证快照：`npm run check`（tsc + `check:pi-sdk` + `check:ui`）、`npm run build`、`npm test` 全通过；UI **138/138**、Node/Electron **227/227**（无跳过）；`npm run smoke:ui -- --preset all --theme both --size 960x640` 通过（双主题全预设，零控制台/页面错误）。
  - 仍待人工真机抽查：真实供应商模型调用、日常 Chrome 扩展配对联调、macOS 全屏 Space 与真实快捷键冲突态。

- [x] **WALLA 底座深化独立审查修复（2026-12-04）**：逐项核实审查意见并完成 M1–M5、S2–S5；保留用户配置、用量账本、Renderer API、SQLite v8、单任务执行与日常浏览器安全红线。
  - 浏览器释放失败后清除失效 peer；旧版 `pi-worker.mjs --goallead-agent` 恢复兼容；暂停/取消在正常 abort 无响应时进入有界关闭并允许 409 重试；人工应答一次性消费、暂停保护与多等待计时交接；HostApp 直接/重复/并发 shutdown 与 before-quit 共用资源清理。
  - 空闲回收恢复 `exitReason='idle'`；全新库事务内先建立 v8 版本再增量迁移；`agent_turn` 每轮携带当前 `maxTurns` 且真实复用 Worker；真实 Electron 模式事件断言与合法后台 sync 分流。删除 resident worker 无消费者的 `waiting` 字段，保留人工应答重置推理预算逻辑。
  - S1 规格与已验证产品行为冲突：继续保留崩溃后的有效及既有孤立持久化待办，不擅自清空用户历史；Approval 仍仅内部类型预留，无 Phase 2 producer/IPC。
  - 当前 CapabilityHub 已支持独立 adapter seam，但 Workbench/PiSession 仍装配唯一内置浏览器能力；Scheduler 管执行策略，Workbench 仍管进程身份与持久化。上述字面深化项不冒充通用插件框架或进程池重写，留待对应实际能力/Phase 3 决策。
  - 验证快照：`npm run check`、`npm run build`、`npm test` 通过（UI **138/138**，Node/Electron **236/236**，无跳过）；`npm run smoke:ui -- --preset all --theme both --size 960x640` 通过（双主题 32 张截图，零 console/page error）；双 Worker 协议互斥 **4/4**，主进程及其引用共享 chunk 无 Pi SDK 运行时依赖，`git diff --check` 通过。
  - 本轮为审查意见核实、TDD 回归与实现者自审，未另派独立审阅者；真实供应商调用、日常 Chrome 配对联调、macOS 全屏 Space/真实快捷键冲突仍待人工验收。

## 下一步：分阶段实施路线图

1. **Phase 2 — L2 核心新能力（看屏 + 本地沙箱 + 技能/MCP）**：
   - 主进程按需看屏（纯视频 `desktopCapturer` 光标屏/单窗 + 阅后即焚开关）与 Pi `ImageContent` 多模态传图；
   - 默认产出目录 + `Folder Grant` 代理 + 废纸篓删除 + 三档受控 `Command` / 本地 `SKILL.md` / 懒加载 MCP 统一收口 `Approval` 闸门。
2. **Phase 3 — 不限并发调度、全能力 `needs_review` 与 SQLite v9 迁移**：
   - 解除 `Workbench` 全局单锁与设置锁（不限并发 + 空闲 worker LRU 休眠）、落地 `(browserId, tabId)` 排他租约与独立 Chrome 工作窗、`Folder Grant` 读共享/写互斥、FIFO `Intervention` 队列及保留 `usage_records` 的 v8→v9 平滑迁移。
3. **Phase 4 — 物理品牌重命名与打包验收**：
   - 统一将 `CodeLead` / `goallead` 迁移为 `WALLA` / `walla`（兼容用户配置与历史数据目录），清理 `.scratch/walla-desktop-assistant/`，跑通全量测试与 macOS 打包烟测。

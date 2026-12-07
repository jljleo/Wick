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
- [x] **WALLA Phase 2A 多模态传图与轻量按需看屏（2026-12-04）**：按 01–06 依赖顺序完成模型视觉能力、宿主看屏服务、Workbench/IPC、Composer 图片芯片、设置/时间轴与全链路验收；SQLite 保持 v8，未实现 Phase 2B/2C、第二全局热键或自动带屏。
  - 01 模型与协议：目录按 Pi SDK `model.input` 暴露 `supportsImage`；多张 `PromptImage` 透传；`Workbench` 与 `pi-session.ts` 双检先检后发；`ephemeral` 在 `appendMessage` 写入前过滤 base64，仅通过当轮 `transformContext` 投影给模型并保留可解析文本占位。
  - 02 宿主看屏：新增 `ScreenCapability`、内存端口注入与独立 `data/screen-settings.json`（`0o600` 原子写入）；持久图片以 `screen-*` 写入任务目录，阅后即焚产生零 PNG；事件 `screenAttachments` 为严格可选扩展。
  - 03 Workbench/IPC：新增看屏 capture/stage/discard/settings/permission/window/preview 通道，全部经 `IPC_MANIFEST` 与 Zod `.strict()`；非视觉发送不消费暂存图片，删任务仅清 `screen-*` 并保留 `data/pi/` 与历史用量。
  - 04 Composer：工作台常驻/详情与伴侣 CommandBar 支持看屏幕/窗口、粘贴、多图拖入、预览/移除和模型跳转；与 Browser Tab 芯片并存。
  - 05 设置与产物：真实「按需看屏」设置支持权限刷新/系统设置跳转与阅后即焚；Timeline 展示持久图片，ArtifactGallery 排除 ephemeral 死图。
  - 06 验证：`npm run check`、`npm run build`、`npm test`、`npm run smoke:ui -- --preset all --theme both --size 960x640` 与 `git diff --check` 全通过；Phase 2A Electron E2E **1/1**，UI **152/152**（10 文件），Node/Electron **255/255**，双主题 32 张截图零 console/page error、零横向溢出、零 skip。
  - 仍待人工真机抽查：macOS 真实 TCC 屏幕录制授权弹窗、真实视觉供应商多模态调用、真实窗口列表与自身窗口避让观感。
- [x] **WALLA Phase 2A 审查修复（2026-12-05）**：按独立审查关闭七项——阅后即焚写入前过滤与当轮投影、32 MiB 单源大小与解码校验、原任务切视觉模型重试、权限前置分流、图片幂等/失败保图、跨窗图片交接与空 MIME 拖入；清理改为 inode 代际隔离，临时文件写入与 rename 均记录路径/ino，失败只保留待重试项，成功后先提交再释放会话资源。
  - **E2E 与残留项收口（2026-12-05）**：修复真实 Electron 烟测中伴侣 `CommandBar` 多图裁切输入框/发送按钮问题（`command` 默认高度 `268px`、紧凑图片条两行限高滚动、固定头部/底部与下拉左分隔线，并新增 `smoke:ui` 视口裁切断言）；权限拒绝/失败时自动收起「选择特定窗口」空列表；修复 macOS `getMediaAccessStatus('screen')` 首次即返回 `denied` 的 TCC 注册死锁（`main.ts` 在放行触发轻量 `desktopCapturer.getSources` 后再按需引导至系统设置并提示开发模式需授权终端/Electron）；macOS/Windows 下截屏避让改用 `setOpacity(0)` 保持原有 Z-order 与焦点（避免后台工作台被 `showInactive()` 顶到前台）；切入主窗/设置、聚焦主窗或完成交接时自动将伴侣展开窗收起为 `buddy`，避免 `alwaysOnTop` 悬浮窗居中遮挡主窗且保留未交接草稿与暂存图；`Workbench` 抽取 `#requireScreen()` 统一空检查，`adoptStagedImages` 对已失效 `discardIds` 幂等跳过，并补充 `cleanupSession` 失败但已提交图片不回滚回归测试。
  - 验证快照：`npm run check`、`npm run build`、`npm test`、`npm run smoke:ui -- --preset all --theme both --size 960x640`、`git diff --check` 全通过；UI **167/167**（10 文件）、Node/Electron **269/269**（无跳过），双主题 **38** 张截图、零 console/page error，且伴侣窗 0 图与 6 图均无裁切。两个全新只读独立 Standards/Spec 复审上下文均无阻断项；Spec 对 ephemeral 注入时序的疑点由真实 Pi SDK + fauxProvider 用例（模型收到 5 张、磁盘零 base64）反证。
  - 仍未覆盖：真实 macOS TCC 授权/拒绝/恢复、真实视觉供应商调用、真实窗口列表与避让观感；上述复审为静态审查，不替代真机验收。

- [x] **WALLA 界面遮挡、层级冲突与高频交互修复（Wave A–C，2026-12-05）**：按 P0→P1 三波次收口伴侣浮窗、主窗弹层与设置/Composer 可见性。
  - **Wave A 伴侣浮窗**：置顶级别由 `screen-saver` 降为 `floating`；主窗聚焦/应用隐藏时收起 `buddy` 小方盒，失焦/最小化后恢复（保留交接保护与展开窗收起）；`CommandBar`/`GlanceBubble` 顶栏支持原生拖拽；移除宿主对 `Escape` 的抢断，改由渲染层在内层 Radix 弹层打开时优先放行；窗口列表 Popover 自适应可用高度并在命令栏打开时临时扩至 `360px`；图片预览在伴侣内临时扩容 `680×520` 后恢复原尺寸并保留草稿与图片；`CommandBar` 命令窗改为顶部锚定，图片/目标条/警告计入高度预算（最高 360px）。
  - **Wave B 主窗层级**：`SafeMarkdown` 链接确认层升至 `z-[95]`；`DialogOverlay`/`DialogContent` 新增 `layer="nested"`（`z-[85]`/`z-[90]`），QuickLook 内截图预览正确压暗下层且 `Esc` 只关最上层；常驻 `@` 菜单改为锚定 Composer 顶部、放行触发按钮焦点（不再 120ms 闪退）并避免遮挡正在输入的正文。
  - **Wave C 一致性收口**：`GlanceBubble` 按 `input`/`plan`/`confirmation`/错误态动态定高，填写中的回答写入草稿保护且单次 `Esc` 不丢表单；QuickLook 脏草稿 `Esc`/遮罩给出提示并支持双击 `Esc` 放弃关闭；`ImageContextBar` 改为独立纵向容器、报错行接入 `clearScreenError`，「+ 新建任务」补齐看屏图片、粘贴/拖入与仅图片发送；`Cmd/Ctrl+N` 仅在工作台激活且无弹窗时生效；设置页供应商/浏览器关键次级操作取消 `opacity-0` 盲 hover；`TaskComposer` 在 `blocked` 态禁用网页选择、`running` 态输入框只读并给出提示；小方盒 `...` 按钮与 hover 文案不再重叠并提升浅色静息对比度；主窗 QuickLook 隐藏多余的「在工作台展开」。
  - 验证快照：`npm run check`（tsc + `check:pi-sdk` + `check:ui`）、`npm run build`、`npm test`、`npm run smoke:ui -- --preset all --theme both --size 960x640`、`git diff --check` 全通过；UI **180/180**（10 文件）、Node/Electron **270/270**（无跳过），双主题 **38** 张截图零 console/page error，新增烟测断言覆盖主窗聚焦隐藏 buddy、`@` 菜单不闪退且位于输入框上方、QuickLook 内截图层级；人工查看 `companion-*`、`workbench-quicklook-*`、`workbench-artifact-*`、`workbench-compact-reference-*`、`workbench-image-handoff-*`、`settings-*` 截图无遮挡/裁切残留。
  - 未覆盖：真实供应商模型调用、日常 Chrome 扩展配对联调、macOS 全屏 Space/多显示器与真实 TCC 授权仍待人工验收；`handleCompanionEscape` 保留为状态机方法，宿主不再抢断 `Escape`。

- [x] **WALLA Standards / Spec 审查修复（2026-12-05）**：逐项关闭独立审查的 7 项硬性与 4 项 Spec 冲突，并同步冻结文档。
  - **文档与实现对齐**：DESIGN §2 与 [ADR-0001](../docs/adr/0001-dual-window-companion-topology.md) 正式改为 `floating` 置顶（不压过 Spotlight/通知中心/系统菜单），并记录主窗聚焦隐藏小方盒；DESIGN §4.4 增补设置页供应商连接/断开、浏览器撤销配对/切换标签/复制路径常驻可见的显式例外；PRODUCT 将 Phase 2A 多模态与按需看屏移入已运行基线，只保留 Phase 2B–4 为待实施。
  - **修复串用与导航**：`App` 在普通 `openSettings()` 与顶栏 Tabs 切换时清空任务级 `settingsTaskId`，避免任务 A 的模型目标泄漏到后续全局保存；新任务草稿图片改用独立 `draft` Context 范围，不再与常驻对话共用暂存图片；`CommandBar` 未配置模型时发送按钮降为 secondary。
  - **恢复冻结焦点纪律**：待办或未读交付的纸条与填写中的回答一并写入草稿保护，失焦不再收起；无待办/未读的普通纸条仍按新约定失焦收起。
  - **媒体缓存**：`ArtifactGallery` 增加模块级有界截图缓存（上限 120），切换任务后返回复用已加载图片，不再重复请求。
  - **独立复核收口**：将 `AppContent` 中清理 `quickLookHintTimer` 的 `useEffect` 移至早退分支之前消除 React Rules of Hooks 违规；为 `.mention-picker[data-state="closed"]` 关闭退场动画并在 `smoke:ui` 断言卸载，消除选择 `@` 项后菜单残影漂移到左上角 `(0, 0)` 的视觉问题。
  - 未合并项：图片粘贴/拖入 handler 在四个 Composer 仍重复（判断项，后续抽共享 helper）；`handleCompanionEscape` 保留为状态机方法，宿主不抢断 `Escape`。
  - 验证快照：`npm run check`、`npm run build`、`npm test`、`npm run smoke:ui -- --preset all --theme both --size 960x640`、`git diff --check` 全通过；UI **184/184**（10 文件，无 Hooks 报错）、Node/Electron **270/270**（无跳过），双主题 **38** 张截图零 console/page error。

- [x] **WALLA 主窗顶栏、常驻空态与 Codex 风格模型切换精简（2026-12-06）**：按三项交互工单完成顶栏去重、空态收缩与全 Composer 就地模型/思考强度选择器。
  - **顶栏精简**：移除默认模型胶囊与「唤出投喂口」按钮及 `formatShortcutLabel` 死代码；右侧仅保留浏览器连接数、主题切换与工作台视图下的任务面板折叠，伴侣唤出回归全局快捷键、托盘与桌面小方盒。
  - **空态聚焦**：删除常驻空态三张无专属能力的 `STARTERS` 引导卡与重复的「附加当前浏览器标签页」入口（含 `onCreateStarter` 透传与图标导入），空态只留机器人 + 「新对话」+ 输入区；侧栏「+ 新建任务」与 `Cmd+N` 保留。
  - **就地模型选择器**：新增共享 `ComposerModelPicker`，替换静态 `ComposerModelLabel` 并接入常驻、任务详情（携带 `taskId`）、新建草稿与伴侣 `CommandBar`（携带 `attachedTask?.id`）；Popover 按已配置供应商分组、模型多时提供搜索、标记「视觉」、内联思考强度分段切换（切模型时非法档位回退 `medium` 或首档），`selectModel` 即刻保存并 `refreshAgent()`，任务级同时 `refreshWorkspace()`；执行中锁定、空目录引导与「管理供应商与认证…」设置兜底；伴侣打开时窗口临时扩至 `360px`、内容约束到 Radix 可用高度，`Esc` 只关浮层不收起小窗（新增窗口捕获阶段记录，兼容 Radix 在捕获阶段先卸载弹层的时序）。
  - **浮层视觉打磨**：思考强度改为 `ui/SegmentedControl` 等宽连通式分段控件（与顶栏/侧栏分段控件同一套本地 UI 组件规范，选中为卡片底 + 琥珀文字），替代一排独立描边胶囊；模型视觉能力改为低对比眼睛图标，底栏加设置图标；打开时自动将当前模型居中并对齐完整行动态滚动，右侧留白避开原生滚动条，搜索框补聚焦环。
  - 验证快照：`npm run check`（tsc + `check:pi-sdk` + `check:ui`）、`npm run build`、`npm test`、`npm run smoke:ui -- --preset all --theme both --size 960x640`、`git diff --check` 全通过；UI **188/188**（10 文件，无 Hooks 警告）、Node/Electron **270/270**（无跳过），双主题 **42** 张截图零 console/page error；新增 `workbench-model-picker-*` / `companion-model-picker-*` 断言浮层不越界、伴侣窗打开时 `innerHeight = 360`，并人工查看 `workbench-permanent-*`、`workbench-detail-*`、`companion-command-*`、`*-model-picker-*` 无裁切。
  - **工程护栏加固与截图复核收口（2026-12-06）**：
    - `test/ui/setup.ts` 接入未预期 `console.error` 自动失败保护；`scripts/check-ui-guardrails.mjs` 与 `test/ui-guardrails.test.js` 将 `screen` 纳入 Renderer 跨层信任边界检查（5/5）；
    - [ADR-0001](../docs/adr/0001-dual-window-companion-topology.md) 与 [架构与数据](../docs/architecture.md) 补齐 macOS 看屏 `setOpacity(0)` 与首次 `desktopCapturer.getSources` TCC 注册约束；[CODING_STANDARDS.md](../CODING_STANDARDS.md) 新增第 10 条（多入口一致性、无框窗弹层与截图目检）；[AGENTS.md](../AGENTS.md) 单文件 UI 命令改为自带 `CI=1` 的 `npm run test:ui -- <file>`，[README.md](../README.md) 注明 `npm test` 与 `smoke:ui` 在 macOS 上须串行执行。
    - 子 Agent 目检 16 张烟测截图后捕获 `workbench-model-picker` 在 `960×640` 向上弹出遮挡顶栏状态区问题，已在 [ComposerModelPicker.tsx](../src/renderer/components/ComposerModelPicker.tsx) 约束 `max-h-[min(360px,var(--radix-popover-content-available-height))]` 与顶部碰撞边距、伴侣端传 `side="bottom"`，并在 [scripts/ui-smoke.mjs](../scripts/ui-smoke.mjs) 补齐 `GlanceBubble` 裁切断言与工作台模型选择器不越界顶栏断言。
    - 最新验证快照：`npm run check`（`tsc --noEmit` + `check:pi-sdk` + `check:ui`）、`npm run build`、`npm test`（UI **191/191**，10 文件零意外 `console.error`；Node/Electron **275/275**，无跳过）、`npm run smoke:ui -- --preset all --theme both --size 960x640`（双主题 **46** 张截图，零 console/page error）及 `git diff --check` 全通过；复检子 Agent 检查全部关键截图确认无顶栏遮挡与裁切。
    - **UI 组件规范化、9 项审查修复与复盘加固（2026-12-06）**：补全 `src/renderer/components/ui/` 原语（`alert-dialog`、`popover`、`switch`、`alert`、`setting-row`、`dialog`/`tabs`/`tooltip`/`select` 组合原语），全量迁移业务层移除直接 `@radix-ui/*` 导入并删除 `ToggleSwitch.tsx`；完成 `deleteTask` 同盘隔离区原子清理 `screen-*` + `sessions/`（DB 失败完整回滚）、`reconcileImageSubmissions` 提交后清理失败芯片对账、`readSavedSessionUsage` 放开 >32 MiB 会话用量恢复、`ArtifactGallery` 失败不缓存与 2 MiB 大图阈值、共享 `readValidatedSessionEntries` 单一校验真源、`check-ui-guardrails.mjs` 增设 `@radix-ui/*` 边界 / 非预览设置页烟测全覆盖 / 禁止无用 `ui/index` 导出桶三条机械护栏，并同步 `CODING_STANDARDS.md`、`AGENTS.md`、`README.md` 与 `docs/architecture.md`。最终验证：`npm run check`、`npm run build`、UI **191/191**（10 文件）、Node/Electron **276/276**（无跳过）、`npm run smoke:ui`（双主题 **48** 张截图含全部可用设置页，零 console/page error）与 `git diff --check` 全通过。
  - 未覆盖：真实供应商目录/视觉模型调用、macOS 全屏 Space 与真实快捷键冲突态仍待人工验收。
- [x] **WALLA v2 灵动岛、主动操控与语音改版 Wayfinder 规划与双形态原型签收（2026-12-06）**：完成 [v2 规划地图](../.scratch/walla-island-pivot/map.md) 全部调研与决策（技术调研 01–03、核心决策 04–08、原型验真 [09](../.scratch/walla-island-pivot/issues/09-prototype-dynamic-island-and-auto-task-flow.md)），本轮**未修改 `src/` 业务代码**：
  - 交付离线状态机原型 [walla-island-prototype.html](../.scratch/walla-island-pivot/prototype/walla-island-prototype.html) 与高保真 Figma 设计稿 [`WALLA v2 — Dynamic Island & Workbench`](https://www.figma.com/design/lTDzP4Fb3lo3jV80oWIBOB)（覆盖 7 大灵动岛活态、刘海贴合 `[对话 | 任务 N]` 顶部统一抽屉、三段式底栏与暗/浅双主题主工作台共存校验）；
  - 同步更新 [GLOSSARY.md](../GLOSSARY.md)、修订 [ADR-0001](../docs/adr/0001-dual-window-companion-topology.md)、新增 [ADR-0003](../docs/adr/0003-auto-context-and-desktop-control-boundary.md)，并将现行代码底座、v2 冻结规格与 7 波次重排路线同步回写 [PRODUCT.md](../PRODUCT.md)、[DESIGN.md](../DESIGN.md)、[docs/requirements.md](../docs/requirements.md) 与本文档。
- [x] **WALLA Wave 1 / Ticket 01–04（2026-12-06）**：Shared Swift Helper 监管、固定透明画布、8 级表面仲裁、多屏跟随与点击穿透、刘海贴合 `[对话 | 任务 N]` 抽屉及三段式底栏已完成。Ticket 04 定向 UI **48/48**，全量 `npm run check`、`npm run build`、`npm test` 通过（UI **217/217**，Node/Electron **291/291**）；真实 Electron 固定画布、共存、隐身与 v3 持久化用例通过。
- [x] **WALLA Wave 1 / Ticket 05（2026-12-06）**：单卡 FIFO 待办、短结果交付、岛内 QuickLook 与「快捷键与伴侣」设置同步完成。新增 `island-cards.css` 与 `island-cards.test.tsx`；交付/待办卡全部迁移到 `setCompanionSurface` / `openMainWindow`，零 `resizeCompanion`；设置页改为「顶部灵动岛」，仅保留「专注/投屏隐身」与「唤出灵动岛」，无 v1 小方盒文案。
  - 验证快照：`npm run check`、`npm run build` 通过；UI **229/229**（12 文件）、Node/Electron **291/291**（无跳过）；定向 `island-cards` + `settings` **28/28**、`companion` **43/43**、真实 Electron 伴侣窗 **1/1**。未运行 `smoke:ui` 与 `package:smoke`（归 Ticket 06）；真实 Finder 拖放与物理双屏迁移待真机验收。
- [x] **WALLA Wave 1 / Ticket 06（2026-12-07）**：v1 死代码与 6 个过渡 IPC 清理完成，`CommandBar.tsx` / `GlanceBubble.tsx` 已删除，`WallaBuddySvg` 保留并继续用于主工作台；57 个 invoke 精确双射；真实 Electron 补强 `CGWindowLayer === 25` 与主窗聚焦时灵动岛不遮挡顶栏的 OS 坐标断言。
  - 验证快照：`npm run check`、`npm run build`、`npm test`、`git diff --check` 通过；UI **238/238**（13 文件）、Node/Electron **296/296**（0 skipped、0 failed）；`npm run smoke:ui -- --preset all --theme both --size 960x640` 生成双主题 **60** 张截图、零 console/page error，10 张联系表已实际目检；`npm run package:dir && npm run package:smoke` 通过，`walla-helper` 可执行并完成 `ready → ping → shutdown` 真实握手（未配置 macOS 公证）。
  - **独立双轴审阅 11 项修复**：审批卡 `Esc`/「收起」抑制当前待办、显式聚焦退出隐身、切换表面清理陈旧拖拽/悬停/预览状态、启动失败统一释放资源；审批草稿单一上报并在卸载时复位、`--text-muted` 统一 `#948E84`、暂停追问 4000 字/普通消息 20000 字前置校验与 80% 计数、交付截图复用有界缓存、清理 v1 死代码与 `.island-icon-button` 冲突、补齐 Effect 依赖并统一遮罩选择器；`smoke:ui` 新增「任务 N」标签截图，PRODUCT / ADR-0001 / DESIGN / architecture 过期表述同步修正。复检补修：抽屉移出鼠标不再触发收起，暂停/取消在慢刷新前先收回抽屉焦点；`summonCommand()` 与任务抽屉切换清理 `previewTaskId` / `dragInWakeZone` / `hovering`，进入隐身清理悬停与拖拽唤醒态。
  - **端到端与 UI/UX 深度复检修复（2026-12-07）**：修复 4 项 P0 缺陷与多项 P1 体验问题——重写灵动岛 Composer 为整宽两行单一表面 + 圆形 `↑` 发送按钮并默认收起网页上下文横幅、「任务 N」标签页隐藏聊天输入框、移除重复目标标签与双层嵌套黑框、封死浅色模式对黑曜岛变量与 Radix Portal 的穿透、优化两翼居中与审批/交付 macOS 按钮顺序；修复主工作台 QuickLook `DialogContent` 被 `relative` 覆盖 `fixed` 导致飞出视口、岛内截图预览透明窗遮罩泄漏与 CSS `translate` 偏移、任务详情顶栏滚穿、模型选择器供应商吸顶与图标列对齐、浅色模式主按钮白字对比度、全仓统一「WALLA · 专属对话」/「灵动岛与快捷键」文案与设置页间距；解除 [electron-builder.yml](../electron-builder.yml) 硬编码个人证书哈希（改默认 `identity: null` 避免非交互打包阻塞）；在 `test/companion-window.test.ts` 与 `scripts/ui-smoke.mjs` 补齐输入框宽度比、任务页隐藏输入框、QuickLook 视口边界、岛内遮罩透明与模型浮层锚点机械断言。
  - 人工真机未覆盖：MacBook 物理刘海精准贴合、外接屏插拔迁移、系统自动隐藏菜单栏 / 原生全屏 Space 顶边、真实 Finder 文件拖近刘海唤醒、系统菜单栏与托盘点击穿透。
- [x] **WALLA Wave 2 / Ticket 07（2026-12-07）**：macOS 打包与验证收口完成。新增 [build/entitlements.mac.plist](../build/entitlements.mac.plist)（麦克风、JIT、未签名可执行内存、库校验豁免），在 [electron-builder.yml](../electron-builder.yml) 开启 `hardenedRuntime` + 双 entitlements + `NSMicrophoneUsageDescription` / `NSSpeechRecognitionUsageDescription`，并扩展 `asarUnpack` 覆盖 `*.node` / `*.dylib` / `sherpa-onnx-*`；`identity: null` 保持不变。`scripts/package-smoke.mjs` 新增 `ready.capabilities` 的 `native_speech` 断言、打包 `Info.plist` 双用途说明断言，以及打包渲染进程 `window.goallead.getVoiceState()` 的快照结构与零原始音频校验。
  - 机械护栏：`scripts/check-ui-guardrails.mjs` 的 `CROSS_LAYER_DIR_RE` 纳入 `voice`，新增「`sherpa-onnx-node` 只允许出现在 `src/voice/voice-worker.ts` 与 `dist/electron/voice-worker.mjs`」静态检查（无 dist 时回退 `src/electron`、`src/core` 源码），设置页烟测覆盖 `语音交互` 且校验「权限状态 / 离线语音模型 / 识别与播报行为」三块与零横向溢出；`test/ui-guardrails.test.js` 补 renderer 运行时导入 `../../voice/*` 拒绝（`import type` 放行）与越界 `sherpa-onnx-node` 拒绝用例。
  - 只读诊断：`scripts/doctor.mjs` 的 `collectDoctorReport()` 新增脱敏 `voice` 段（helper `native_speech` 就绪、`data/voice-settings.json` 九个字段摘要、`data/models/voice/<modelId>` 文件数与字节数、权限摘要、`voice-worker.log` 告警），`test/doctor.test.js` 断言字段齐全且不含密钥与原始音频。
  - 双主题 UI 烟测：`GOALLEAD_VOICE_SMOKE_MOCK=1` 假采集驱动 `voice_listening`，机械断言音量条 / 刘海安全区 / 「停止并识别」「取消语音」完整位于视口并零裁切，取消后回到原表面；`settings-voice` 断言三块标题与零横向溢出。缩放动画期间改为等待 `getAnimations()` 收敛后再量尺寸，消除抽屉截图假溢出抖动。
  - 文档同步（仅核心文档 + ADR）：[docs/architecture.md](../docs/architecture.md) 补 `src/voice/` 分层、`utilityProcess` 边界、helper `native_speech` 与 `data/voice-settings.json` v1 字段字典（SQLite 仍 v8、`csp.mjs` 未改）；[PRODUCT.md](../PRODUCT.md)、[DESIGN.md](../DESIGN.md)、[README.md](../README.md) 与 [ADR-0004](../docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md) 同步 Wave 2 已落地范围与 Wave 3+ 待办。
  - 验证快照（macOS 本机串行）：`npm run check` 通过（`tsc --noEmit` + `check:pi-sdk` + `check:ui` 护栏含新 `sherpa-onnx-node` 边界）；`npm run build` 通过；`npm test` 通过（UI **256/256**，15 文件；Node/Electron **346/346**，0 failed / 0 skipped）；`npm run smoke:ui -- --preset all --theme both --size 960x640 --out /tmp/walla-wave2-smoke` 通过，双主题 **64** 张截图含 `companion-voice-listening-{dark,light}.png` 与 `settings-voice-{dark,light}.png`，零 console/page error；`npm run package:dir && npm run package:smoke` 通过（`GoalLead.app` 真实启动、双窗 URL、`walla-helper` `ready → ping → shutdown`、`native_speech` 能力、`Info.plist` 双用途说明、打包渲染进程 `getVoiceState` 快照）；`git diff --check` 干净。
  - 自动化无法替代的人工真机检查：① 物理麦克风在安静/嘈杂环境的采集质量与重采样；② 首次触发时的 macOS 麦克风与语音识别 TCC 弹窗文案及拒绝后回退路径；③ 物理右 `Option` 长按对讲机 / 短按免手按，以及 `Option+C` 与系统/输入法快捷键不互相干扰；④ 真实下载的 SenseVoice / Kokoro 模型识别准确率、语速与音色主观体验；⑤ 发布用 SHA-256 清单需在真实下载产物上记录并与仓库内置值核对。

- [x] **WALLA Wave 2 / Codex 预审修复 V01–V15（2026-12-07）**：按 Codex 预审逐项关闭——模型清单改为官方 `k2-fsa/sherpa-onnx` 发布件并固定真实字节数与 SHA-256（`vad-silero` `643_854` / `9e2449e1…`，`stt-sensevoice-int8` `163_002_883` / `7d1efa21…`，`tts-kokoro-zh-en-int8` `147_052_523` / `259c9c8b…`，CN 走 `gh-proxy.com` 字节一致镜像），默认解压器摊平单根目录归档；修复尾随静音丢弃已弹出语音段；Swift Helper 以 `secondsSinceLastEventType` 实现免辅助功能权限的组合键判定并新增采集代际防陈旧权限回调重开麦克风；`starting` 阶段松开按住说话立即取消；TTS 合成期间取消/停止用播放代际与 PCM 分块逐块中止；旧回复播报不得抢占进行中的采集；`auto` 在本地 `initStt()` 失败时实时刷新 Worker 状态并回退 `native`（显式 `local` 仍报 `local_model_error`）；全局热键提前停止保留 `#pendingVoiceContext`；语音草稿按单一归属窗口投递并导航、主窗/任务/首页草稿严格隔离且支持队列消费；聆听期注册 `Escape` 全局取消并在主窗补齐窗口级 Esc；语音自动发送后以 `voice-submitted` 事件回写图片提交归属；`getVoiceState` 每次实时探测 TCC 权限。
  - 验证快照：`npm run check`（`tsc --noEmit` + `check:pi-sdk` + `check:ui`）、`PATH="/private/tmp/walla-tc/bin:$PATH" npm run build`、`npm test`（UI **258/258**，15 文件；Node/Electron **354/354**，0 failed / 0 skipped）与 `git diff --check` 全通过。
  - 仍需人工真机验证（未在自动化中冒充已通过）：① 真实下载上述三个官方模型并跑通本地识别/播报；② 物理麦克风与 macOS 麦克风/语音识别 TCC 弹窗及拒绝回退；③ 物理右 `Option` 长按对讲、短按免手按与 `Option+C` 同系统/输入法快捷键的真实冲突表现。

- [x] **加固轨道 D / 宿主拓扑、点击穿透、投递与 Cmd+H、IPC 对齐与渲染层收口（2026-12-08）**：`DualWindowController` 在 helper 降级时保留物理刘海几何、仅在显示器边界变化时重建；`applyMousePassthrough` 只对 `drop_zone` 强制整画布捕获（新增 `requiresFullCanvasPointerCapture`），其余表面由渲染层命中测试（`{ forward: true }`）决定点击穿透，消除 720×400 死区；`followCursor()` 加 450ms 多屏驻留迟滞（可注入 `now`）并在悬停/语音/`appHidden`/草稿脏/交互表面下跳过、`moveToDisplay` 复位 `hovering`；新增 `isMainFocused()` / `setAppHidden()` / `restartBrowserBridge` IPC（69 个方法双射）与 `ScreenCapability.createThumbnail`（`nativeImage` 缩放至 256px JPEG）；`observeWorkspace` 改用 `isMainFocused()` 让主窗被遮挡时也投递完成卡；`Cmd+H` 期间 `showInactive` 被抑制且 `handleMainBlur` 不再被 `#appHidden` 短路；全局 `Escape` 只在 `starting|listening` 注册而错误横幅只点亮 island（helper 未 ready 时先 `recover()`）；`pendingNavigation` 收敛为单一来源并支持 `resetTask`；`ipc-actions` 用 `configIdle()` 取代 `runtimeIdle()` 并按运行中供应商判定 `disconnectProvider`；渲染层去掉了 O(N²) `getTask` 扇出（`refreshTask` 在途去重、`allSettled`、按需取详情）、`reloadAll()` 补 `getVoiceState()`、新增 `lastErrorScope` + `retryLastError()`，审批/QuickLook 只按真实草稿置脏并加双击 `Esc` 提示，`App` 导航区分 `taskId`/`resetTask` 且不误关未保存预览，`WorkbenchView` 纯文本交接不再清空暂存截图，模型选择器与设置页按 `configurationLocked`（+ 任务自有运行态）禁用，侧栏操作错误可见，浏览器设置新增「重新启动桥接」。
  - 验证快照：`npm run check`（`tsc --noEmit` + `check:pi-sdk` + `check:ui`）、`PATH="/private/tmp/walla-tc/bin:$PATH" npm run build`、`node --test test/window-topology.test.ts test/electron-ipc.test.ts test/electron-ipc-channels.test.ts`（**39/39**）、`npm run test:ui`（**266/266**，15 文件）、`git diff --check` 全部通过。
  - 自动化未覆盖（需真机）：多显示器 + 物理刘海下的真实点击穿透与 `dragover` 文件投递手感、`Cmd+H` 后从 Dock 恢复的窗口层级、256px 缩略图在真实 Retina 屏的清晰度主观评价。


## v2 分波次实施路线图（共 7 个 Wave；Wave 1–2 已完成）

> 下一前沿：Wave 3。

1. **[已完成] Wave 1 — Shared Swift Helper 与顶部灵动岛窗口闭环**（对标 [ADR-0001](../docs/adr/0001-dual-window-companion-topology.md) / 08 / 09；Ticket 01–06，2026-12-07 验收）：
   - 落地共用签名轻量 Swift Helper（`NSScreen.safeAreaInsets` / `auxiliaryTopLeftArea` / `auxiliaryTopRightArea` 刘海探测、多屏迁移与全局拖拽唤醒）+ 透明 `enableLargerThanScreen` GPU 变形灵动岛窗口；
   - 实现 7 种活态、8 级优先级仲裁、刘海贴合 `[对话 | 任务 N]` 顶部抽屉与三段式底栏、主窗聚焦时顶部灵动岛常驻不隐身与托盘投屏一键隐身，替换 v1 浮窗小方盒并同步清理死代码。
   - 验收证据与未覆盖真机项见上方 Ticket 06 快照。
2. **[已完成] Wave 2 — 开源零付费语音链路接入**（对标 [ADR-0004](../docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md) / 03 / 07；Ticket 07，2026-12-07 验收，证据见上方快照）：
   - `utilityProcess` 隔离接入 `sherpa-onnx-node`（`Silero VAD` + `SenseVoice-small` STT + 可选 `Kokoro-82M` TTS，带镜像切换与 SHA-256 原子校验，保持 `connect-src 'none'` 零改动），由 Swift Helper 统一负责 macOS 音频采集/播放与原生语音零下载兜底；
   - 实现独立语音热键（macOS 默认右 `Option`：长按对讲机 / 短按免手按，保留 `Alt+Space` 唤出文字抽屉）、全局默认发往 `Home` 与界面按钮定向发往 `Task`、实时 `×` 取消与 `↑` 提前提交、确定性「以声回声」短句播报及原始录音纯内存零落盘。
3. **Wave 3 — `Home`（专属对话）、Agent 自动拆分 `Task` 与浏览器重审**（对标 04 / 05）：
   - 实现 `Home`（中文界面「WALLA · 专属对话」：简单问答直答 / 明确复合目标自动拆出并发 `Task` / 近期主题智能续接与一键覆盖兜底），主工作台单 `Task` 详情输入框保持上下文隔离；
   - 解耦无扩展只读公开网页抓取，将已连接 Chrome 扩展保留为隐身后台 `WALLA` 标签组加速器（仅关闭自建临时标签，永不关用户浏览器与既有标签），自动路由 `只读抓取 > Chrome 扩展 > 桌面操控`。
4. **Wave 4 — 静默自动看屏、L2.5/L3 混合桌面操控与统一审批**（对标 [ADR-0003](../docs/adr/0003-auto-context-and-desktop-control-boundary.md) / 06）：
   - 实现发送/停麦触发的 `ScreenCaptureKit` 零闪烁单帧隐身抓取 + `NSWorkspace`/`AXUIElement` 感知（绝不在岛常驻挂「看屏中」提示、敏感窗口遮蔽与 `session.jsonl` 过滤，保留非视觉模型阻断与设置关闭开关）；
   - 实现 `AXUIElement`/URL 优先 + `CGEvent`/中文剪贴板保存还原兜底 + 前台桌面互斥锁、简化 2 档 `Approval` 与三层急停（显眼急停条 + `Option+Esc` 动态 `.defaultTap` 热键 + 人类鼠键接管立即挂起 `needs_review`）。
5. **Wave 5 — 本地文件沙箱、受控命令、`Skill` 与懒加载共享 `MCP`（原 Phase 2B / 2C，保持 SQLite v8）**：
   - 主进程 `CapabilityHub` 独占执行（`Artifact` 默认目录 + 拖入只读 `Local Path` + `Folder Grant` 流畅读写 + 废纸篓逐次审批 + 无默认短超时三档受控 `Command`）+ `data/skills/`/外部技能目录 + `@modelcontextprotocol/sdk` 共享懒加载连接池（配置指纹重审）。
6. **Wave 6 — 不限并发调度、排他租约与 SQLite `v8→v9` 平滑迁移（原 Phase 3）**：
   - 解除 `Workbench` 全局单锁与设置锁（不限并发 + 空闲 worker LRU 休眠）、`(browserId, tabId)` 排他租约与独立 Chrome 工作窗、`Folder Grant` 读共享/写互斥、FIFO `Intervention` 队列及完整保留 `data/pi/` 与 `usage_records` 的 `v8→v9` 事务迁移。
7. **Wave 7 — 物理品牌重命名、权限引导与打包验收（原 Phase 4）**：
   - 统一迁移 `CodeLead` / `goallead` → `WALLA` / `walla`（兼容既有用户配置与历史用量目录）、多系统权限（屏幕录制 + 麦克风 + 辅助功能）渐进式引导、清理历史规划临时目录并跑通全量检查与 macOS 打包签名烟测。（定时/周期任务 `Schedules / Cron` 暂缓至 v2 之后演进）

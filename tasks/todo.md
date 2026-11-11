# CodeLead 当前任务状态

> **唯一现行交付状态源**。每次接续先看 [handoff](handoff.md)，稳定需求见 [REQ-026～028](../docs/requirements.md#req-026)，详细交付分片见 [统一 Task Space 计划](../docs/unified-task-space-plan.md)。2026-11-09 以前的旧 R1–R8 / Task 12–15 / UI 任务清单保存在 [历史任务档案](todo-history-2026-11-09.md)，**不再从旧清单直接执行**；历史回归在 [validation](../docs/validation.md)。

## CHG-20261111-review：当前工作区审阅与修复

- [x] 按当前需求/规范审阅 `cc99566` 到工作区差异与新增文件；独立 Standards/Spec 审阅、主代理真实 Electron 复核及本轮自动检查已记录在 [validation](../docs/validation.md#2026-11-11-当前工作区独立代码审阅与复现)。
- [x] 修复 [BUG-0113～0118](../docs/bugs.md#bug-0113)，新增对应 UI 回归；`npm run check`、`npm run build`、`npm test`（UI 64/64，Node/Electron/Chromium 419/419）及真实 Electron 六项原场景复核通过，详见 [修复证据](../docs/validation.md#2026-11-11-bug-01130118-修复与复核)。
- [x] 复查当前修复的六个原场景及相邻弹窗；[复查证据](../docs/validation.md#2026-11-11-修复后复查)记录了标题关联和取消授权后回焦的剩余问题。后续状态由 [BUG-0114](../docs/bugs.md#bug-0114)、[BUG-0115](../docs/bugs.md#bug-0115) 维护；本轮未修源码或做人工验收。
- [x] 补修复查重开的 [BUG-0114/0115](../docs/bugs.md#bug-0114)：关联任务详情、暂停介入与 Agent 配置标题，取消首次执行授权后回到新建任务输入框。RED/GREEN 回归、类型、构建、UI 66/66、Node/Electron/Chromium 419/419 及真实 Electron 扩展探针通过，详见 [补修证据](../docs/validation.md#2026-11-11-bug-01140115-复查遗漏补修)；未做修复后独立复审、VoiceOver、Windows 或人工验收，未提交。
- [x] [补修后复核](../docs/validation.md#2026-11-11-补修后复核)：当前构建复验两项与原六场景，增加 390×610 的 Escape 取消路径，未发现新增问题。

## CHG-20261109-docs-consolidation：全项目文档清理

- [x] 梳理当前/历史文档职责；DESIGN 和 `.impeccable/design.json` 同步为当前浅色 Task Space，移除旧首页的视觉默认。
- [x] 统一 PRODUCT、README、requirements、group-workspace-spec、architecture、人工验收和 docs/AGENTS 的有效入口；旧能力地图并入架构。
- [x] 大幅压缩总在 Agent 接手链加载的 `tasks/handoff.md` 和 `tasks/todo.md`，将原记录保存在同目录历史档案。
- [x] 删除 6 份已被取代的 Markdown 与 8 张旧视觉 PNG，修复所有引用；重写 v5→v6 兼容方案和当前人工验收指南，保留未提交的交接历史。
- [x] 本轮最新文档校验：40 份 Markdown、356 个相对链接、0 失效/锚点错误；机器设计 JSON、`git diff --check`、`npm run check`、`npm run build` 通过；`npm test` 退出码 0，Node/Electron/Chromium 313/313。详见 [validation](../docs/validation.md)。
- [ ] 新版多卡片视觉与用户人工认可、键盘/VoiceOver 等仍待单独验收；文档清理不代表原型已达标。

## CHG-20261110-task-space-first：任务空间优先导航

- [x] N1 取消独立 `AllWorkPage` 主页面职责；启动直接进入 `TaskSpacePage`，恢复顺序为当前有效 Task → 上次有效 Task → 最近更新 Task → 空状态。恢复、重载、查看和切换不调用 create/send/pause/intervene。
- [x] N2 `AppRail` 整合新建任务、搜索、项目/状态筛选、当前/活跃/历史任务与切换；Agent 管理保留独立入口，用量和设置位于次级入口。新建任务成功后直接进入新 Task。
- [x] N3 窄屏任务导航与任务协调面板均为覆盖层，带 Escape、Tab 限定、入口焦点恢复和关闭后主区域焦点；1024×720 卡片改为单列，390×844/610 默认先展示卡片画布。
- [x] N4 真实 Electron fixture 覆盖多 Task、同 Task 3 个 Agent、长内容、待办/成果、空状态和删除回退；四档 201/201 通过，导航恢复无执行调用，renderer error 为空。
- [x] N5 新增 [ADR-0007](../docs/adr/0007-task-space-first-navigation.md)，同步 PRODUCT、DESIGN、requirements、workspace 协议、架构、参考 README、`.impeccable/design.json` 与交接/验证记录；ADR-0006 仅导航部分被替代。
- [ ] N6 人工作业：用户并排视觉/交互认可与 VoiceOver 实听尚未执行；自动测试和主代理自评不构成用户验收。

## CHG-20261109-unified-task-space：产品与界面

- [x] U1 沿 ADR-0006 实现 Task Space 初版后，按 ADR-0007 将入口迁入左侧任务导航并删除独立页面。
- [x] U2 同一 Task 按真实参与会话契约显示多个卡片；任务级消息、澄清/方案待办、首次执行授权、来源明确的静态证据与成果入口可用。
- [x] U3a 卡片拖动/键盘顺序、双列宽度、本地保存、Dockview 聚焦与真实截图按需加载均有 UI 回归。
- [x] U3b-1 修复 Dockview 聚焦 Escape 后返回原 Agent 卡片的键盘焦点；关闭任务详情时改用 `setTimeout(0)`，避免隐藏 Electron 窗口不产生动画帧导致焦点留在关闭前控件。Tab 语义/箭头键、紫色焦点轮廓在真实 Electron 两档窗口复验，1024×720 修复后 49/49。
- [x] U3b-2 以同一 Task 按参与会话契约渲染的三张合成 fixture 卡片、消息、待办和静态证据，完成 1500×960、1024×720、390×844、390×610 四档真实 Electron 运行与视觉审计；Diff、Escaping、焦点返回、卡片宽度和 Tab 切换均纳入 fixture。
- [ ] U3b 剩余人工作业：VoiceOver 实听与用户视觉/交互认可。
- [x] U4a 在任务协调面板增量迁移 shadcn/ui Tabs、Button、Textarea；不改变审批/草稿/发送协议。该切片当时通过 UI 与真实 Electron 回归，最终工作树结果以 V6 为准。
- [x] U4b 新增 shadcn/ui 的 Button、Badge、Card、Dialog、AlertDialog、Select、Popover、Tabs、Textarea，并在 Task Space、Agent 卡片、任务协调与设置流程复用；未建立新的自研基础组件。
- [x] U4c 完成旧入口迁移：新建任务、任务详情/介入、设置、供应商断开、Agent 配置、项目选择和确认流程均从 `src/renderer/components/ui/` 引用 shadcn/ui 源码组件；删除 `native-dialog.tsx` 与原生 `<dialog>` 样式，功能层直接 `@radix-ui/*` 引用为 0。Radix 是 shadcn/ui 的内部无头依赖，不是第二套组件栈；搜索型/分组选择器继续以 shadcn Popover 承载，保留原有键盘与焦点契约。
- [x] U4d 复核“仍用 Radix”反馈：确认 `components.json` 的 `"base": "radix"` 是 shadcn/ui 的预期底层，同时补迁此前遗漏的原生选择器。Task Space 定向发送/添加 Agent、任务详情加入 Agent/发送给、用量筛选、Agent 配置和设置选择器现均由 `components/ui` 承载；非 UI 源码的 `<select>`/`<option>`/`<textarea>` 扫描为 0。任务详情“发送给”保留紧凑最大宽度，四档截图均不拉满整行。

## CHG-20261109-unified-task-space-prototype：原型视觉还原

- [x] V1 实际打开参考 HTML 与三张 PNG，按紧凑顶栏、浅色任务索引、点阵卡片画布、固定任务协调区和移动端图标栏逐项审计；没有把原型网页、状态或动作接入产品。
- [x] V2 对齐 `1500×960` 三列布局、`1024×720` 单列 Agent 卡片+协调区、`390×844` 卡片画布+覆盖式对话；顶栏、标题、按钮、卡片边框/阴影、状态色、消息和 Composer 密度按原型收敛。
- [x] V3 macOS 窗口改用 49px 内嵌标题栏；真实 Electron 接口断言 1500/1024 宽度交通灯 `x=18`、390 宽度 `x=8`，窗口 resize 时同步更新，最小窗口为 390×610。当前 macOS 抓屏环境无法生成可信的原生窗口图片，因此不以旧 PNG 充当通过证据。
- [x] V4 浏览器卡片只在用户显式点击后读取当前已登记的 PNG；无截图时显示“实时画面尚未接入”的紧凑空状态，未用原型网页或伪造执行状态替代。
- [x] V5 新建任务、任务详情、设置与用量保持紫色主题；新建任务仍保留项目、模型、Thinking、自然语言输入、确认和执行授权。
- [x] V6 最终自动验证：`npm run check`、`npm run build`、`npm run test:ui`（**59/59**）、`npm test`（Node/Electron/Chromium **419/419**）、`git diff --check` 全部通过；四档真实 Electron UI fixture 共 **201/201**（每档 50 个场景加顶层用例），renderer error 为空，同一 `npm test` 还执行暂停/介入、崩溃恢复、真实截图与委派问答专项。最终并排图已按任务空间优先导航重新生成：`work/visual-comparisons/1500-task-space-first.png`、`1024-task-space-first.png`、`390-task-space-cards.png`、`390-task-nav.png`、`empty-task-space.png`。
- [ ] V7 最终人工验收：由用户把原型与新实现并排确认；尚未执行 VoiceOver 实听、独立界面审阅或真实模型/真实 Browser Use 的完整人工业务验收。
- [ ] V8 已知差异与验证缺口：390×844/610 已与原型同为覆盖式任务对话，并保留可见、可聚焦的 30px 项目选择与 27px 添加项目入口；真实产品顶栏因此比只含演示通知的原型多出项目管理入口。无实时能力时卡片使用紧凑且诚实的空状态，有已登记截图时保留更高证据区，所以同一行卡片可能不等高。Logo 与部分 Lucide 图标仍不完全等同原型；任务详情移动端为纵向结构，不是原型桌面双栏的逐像素复刻；以上差异待用户并排验收决定是否继续收尾。

## 后续 Runtime（未完成）

- [ ] R1 同一 Task 同一 Agent Definition 创建多个**独立实例**，数据库/schema 与历史无损迁移。
- [ ] R2 有界并发与执行资格/资源所有权，取消/崩溃/权限隔离。
- [ ] R3 多 Browser Session 真实 CDP 预览、动作级 Trace、人工 Control Lease 与资源清理。

**验收口径**：UI 卡片不是多实例或并发；静态截图不是直播；自动测试、独立审阅与用户验收分别记录。历史安全/取消/审批门禁必须保留。源代码和新方案使用 CodeLead 自有领域术语。

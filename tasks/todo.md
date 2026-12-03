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
- [x] **界面克制纪律落地与审阅修复（2026-12-01，待提交）**：将 6 条界面与交互纪律写入 [DESIGN.md](../DESIGN.md)，完成全部 5 个设置页扁平化与按意图显隐改造并移除废弃 `src/renderer/components/ui/card.tsx`；完成工作台与共享组件去嵌套框/去标语/按意图显隐，并以 TDD 修复 5 项审阅问题（`TaskCard` 独立底部操作行与 `group/task-card` 隔离、`CodeBlock` `group/code-block` 隔离、`TaskDetail` 手动展开 55 条执行记录保持阅读位置、`BrowserSection` 冷却后回扩展重新申请提示、`HotkeyCompanionSection` macOS Spotlight/输入法冲突排查提示）。最终验证：`npm run check`（`tsc --noEmit` + `Pi SDK 1.6.0`）、`npm run build`、UI **113/113**（`7` 文件）、Node **207/207** 全通过（无跳过）；临时配置真实 Electron `960×640` 深/浅主题与悬停/展开实拍经独立视觉 QA 子代理复核均无视觉缺陷（`consoleErrors: []`、`pageErrors: []`）。**仍待人工抽查与提交**：OpenAI `OAuth` 重新连接后「测试连接」真实模型复验、日常 Chrome 扩展配对/冷却联调、macOS 系统快捷键冲突态与全屏 Space 目视验收；当前工作区待用户自行提交。

- [x] **WALLA 工作台重构阶段一：信息架构（2026-12-03，待提交）**：完成 [工作台重构 01–03](../.scratch/walla-workbench-ui-refactor/spec.md) 左栏固定常驻入口、统一 Task 状态词典、居中懒创建与首条消息命名、WALLA 品牌空态、具体快捷场景和本次会话紧凑 Task 引用；删除旧完整 TaskCard 与常驻流全量详情/截图预加载。IPC、store、宿主、存储及业务规则未改。`npm run check`、`npm run build` 通过；UI **116/116**、Node/Electron **209/209**；真实 Electron `960×640` 深浅主题的常驻、详情、空态和新建 Composer 烟测均无横向溢出及 console/page error。紧凑引用不持久关联历史 Task；未做独立审阅、真实模型/Chrome 联调或人工验收。下一阶段从 04 Composer 参考样式与自适应输入开始，等待用户确认。

- [x] **WALLA 工作台重构 04–06：Composer 参考样式与去表单化（2026-12-03，待提交）**：三个 Composer 统一为无内框自适应 textarea（最大 160px 后滚动）、超 80% 计数、无分隔线工具栏、可关闭 Browser Context/Task Chip、左下附加与单一目的地入口、右下真实模型及圆形琥珀发送按钮；支持空态附加当前活跃 Browser Tab，失效网页保留草稿且不先创建空 Task。共享 PromptInput 自含 Tooltip 上下文，主窗与独立高层测试均可运行。`npm run check`、`npm run build` 通过；UI **118/118**、Node/Electron **209/209**；真实 Electron 双主题 `960×640` 覆盖空/已输入 Composer、常驻和详情，无 console/page error。顶栏模型与执行时间轴仍分别属于 14 和 07；未做真实供应商调用。

- [x] **WALLA 工作台重构 07：Run 执行时间轴（2026-12-03，待提交）**：新增 ExecutionTimeline，按现有 runs/messages.runId/events.runId 将步骤嵌回对应回复；活跃 Run 显示最新步骤，完成自动折叠为 N 步/M 截图，可手动展开且保留阅读位置。ArtifactGallery 支持按 Run events 过滤并保留连续翻页、失败隔离与 Quick Look 全量截图；空 runId 旧记录归入末尾历史摘要。`npm run check`、`npm run build` 通过；UI **120/120**（含新多 Run/自动折叠高层测试）、Node/Electron **209/209**；真实 Electron 双主题 `960×640` 展开 55 步无错位/截断、无 console/page error。Progress 伪 42% 动效待 08 替换。

- [x] **WALLA 工作台重构阶段二：Composer 与 Run 反馈（2026-12-03，待提交）**：在 04–07 基础上完成 08 Progress 替换：活跃 Run 使用 transform 驱动的平滑不确定态，不再出现伪 42% 或 pulse；确定态数值/边界和 ARIA 保留，终态不播放，减少动态效果显示静态条。真实 Electron 通过启动后隔离 SQLite Run + 实际 renameTask 同步验证双主题动画及 `animationName === 'none'` 减少动态效果计算态，不调用模型。阶段二最终 UI **121/121**、Node/Electron **209/209**，`npm run check`、`npm run build` 通过，`960×640` 运行画面无错位/截断及 console/page error。下一阶段从 09 单一 Primary 与 Intervention 扁平化开始，等待用户确认。

- [x] **WALLA 工作台重构 09：动作层级与 Intervention 扁平化（2026-12-03，待提交）**：Intervention/浏览器核对优先于发送，多个待办仅首个可处理动作使用 primary；未配置模型时设置优先。TaskDetail 预览/常驻 ··· 菜单可见，归档/释放/删除收拢，受控 AlertDialog 保留焦点与删除确认；停止改回 secondary。Intervention 移除外层浅底、问题嵌套框和重复阴影，review 次级文案使用同色相明度。UI **121/121**、Node/Electron **209/209**；当前构建的真实 Electron 双主题 `960×640` Plan 审批与运行画面验证通过，无 console/page error。视觉令牌全量收口从 10 开始。

- [x] **WALLA 工作台重构 10：语义令牌与核心控件（2026-12-03，待提交）**：双主题 --text-muted 收口为 #948E84/#635B50，卡片/侧栏计算对比度深色 5.05/5.71、浅色 6.68/5.77；新增五档字号、控件/表面/pill 圆角、control/card/composer/popover 四档阴影、danger 语义色与语法色令牌。Button/Badge/Input/Textarea/Dialog 已迁移，Safe Markdown 标题与代码移除 em 字号，深色卡片/Composer/主按钮有微妙顶部内高光。UI **121/121**、Node/Electron **209/209**；真实 Electron 双主题 `960×640` 的工作台、审批、新建和设置烟测通过，无 console/page error。Tooltip/Tabs 等剩余共享控件和视图迁移由 11–16 继续。

- [x] **WALLA 工作台重构 11：共享控件与浮层微交互（2026-12-03，待提交）**：Select/Tabs/Tooltip 收口字号、圆角和阴影；Dialog/AlertDialog/Popover/Select/Tooltip 使用 120–150ms 透明度与轻量 scale/translate 过渡，不覆盖 Radix 定位；按钮有 active 按压反馈，减少动态效果全局停用。真实 Electron 双主题 `960×640` 打开任务菜单和删除确认、Esc 关闭并恢复 ··· 焦点均通过，无 console/page error。UI **121/121**、Node/Electron **209/209**。下一项 12 统一工作台 768px 基线与任务骨架屏。

- [x] **WALLA 工作台重构 12：统一基线与 Task 骨架（2026-12-03，待提交）**：Workbench/常驻/详情/Composer/侧栏清除 Off-ramp 字号并统一 max-w-[768px]；详情顶栏、消息、审批和 Composer 共享左基线。未缓存 Task 显示 aria-busy 骨架并保留屏幕阅读器加载文本，详情抵达后替换。1280×800 实拍发现并修正审批旧 760px 容器造成的 4px 偏移。UI **122/122**、Node/Electron **209/209**；真实 Electron 双主题 960×640 与 1280×800 均无横向溢出及 console/page error。骨架瞬时态由延迟详情高层测试覆盖，未伪称有真实截图。下一项 13 收口 Intervention/Artifact/QuickLook。

- [x] **WALLA 工作台重构 13：Intervention/Artifact/Quick Look（2026-12-03，待提交）**：剩余字号/圆角/危险色迁移，Quick Look 指令与错误改为分离标签和可换行内容；Artifact 保留按 Run 过滤、失败隔离与嵌套预览。真实烟测发现旧 makeChartPng 缺失 PNG 签名字节，已修复并经 file/sips 验证，现可实际打开 Quick Look 与截图大图且关闭大图不影响预览。UI **123/123**（含新语义标签用例）、Node/Electron **209/209**；双主题 `960×640` 无截断及 console/page error。下一项 14 顶栏模型、图标和输入上下文。

- [x] **WALLA 工作台重构 14：顶栏模型与输入上下文（2026-12-03，待提交）**：顶栏展示默认模型并直达模型设置，长模型名截断且保留完整可访问名称/Tooltip；唤出投喂口由 Layout 改为 Command 图标，setCompanionMode 调用不变。Composer 继续区分 Task 实际 participant 模型与常驻默认模型。新增顶栏长模型/设置/命令和 Task 专属模型测试，UI **125/125**、Node/Electron **209/209**；真实 Electron 双主题 `960×640` 顶栏无拥挤、截断或 console/page error。下一项 15 Settings 机械字号迁移。

- [x] **WALLA 工作台重构 15A：Settings 主要页面令牌迁移（2026-12-03，待提交）**：SettingsView、ModelUsage、Browser、General、HotkeyCompanion 五文件完成机械字号/圆角/danger 收口，未改供应商认证、用量筛选、浏览器连接或草稿逻辑。UI **125/125**、Node/Electron **209/209**；真实 Electron 双主题 `960×640` 的模型、浏览器、快捷键页面无横向溢出/截断及 console/page error。剩余 15B UpcomingCapabilitySection 与 16 Companion 字号迁移。

- [x] **WALLA 工作台重构 15B：能力预览令牌迁移（2026-12-03，待提交）**：UpcomingCapabilitySection 完成字号收口，真实 smoke 新增「命令、技能与 MCP」截图。Settings 源码已无 Off-ramp 字号或旧 danger rgba。UI **125/125**、Node/Electron **209/209**；双主题 `960×640` 能力预览页无截断及 console/page error。下一项 16 Companion 机械迁移，保持透明小窗、焦点和草稿行为不变。

- [x] **WALLA 工作台重构 16：Companion 机械迁移（2026-12-03，待提交）**：CompanionRoot/companion.css 与 App 启动错误区完成字号、圆角和 danger 收口；透明背景、WALLA 几何、拖拽阈值、焦点、快捷键、草稿保护及窗口尺寸未改。真实 Electron 新增 buddy/command/preview 双窗口截图：透明小方盒、投喂口底栏、预览标题/指令/代码/截图/追问均完整，双主题无 console/page error。UI **125/125**、Node/Electron **209/209**。下一项 17 安全代码语法高亮。

- [x] **WALLA 工作台重构 17：安全代码语法高亮（2026-12-03，待提交）**：新增直接依赖 rehype-highlight@^7.0.2（lockfile 仅新增 4 包），SafeMarkdown 保持 skipHtml、HTTP(S) 白名单与 nonce CSP；已知语言生成语法 token，未知语言普通回退，嵌套 token 复制仍保留完整源码。补齐该文件字号/圆角并新增高亮/回退/复制测试。UI **126/126**、Node/Electron **209/209**；真实 Quick Look 双主题语法色、横向滚动与 console/page error 均通过。下一项 18 最终全量与视觉回归。

- [x] **WALLA 工作台重构 18：最终集成与真实视觉回归（2026-12-03，待提交）**：修复 ErrorBoundary danger、SafeMarkdown 关闭按钮与内联代码圆角的最后遗漏；UI guardrails 新增五档字号、语义 danger、旧圆角及 740/760px 容器检查，原断言保留并新增反向夹具。DESIGN.md 已同步实际工作台、令牌、Composer、Run、动效与安全渲染决定。最终 `npm run check`、`npm run build`、`npm test` 全通过：UI **126/126**、Node/Electron **209/209**（无跳过）。真实 Electron 深浅主题 `960×640` 与 `1280×800` 覆盖 Companion buddy/command/preview、常驻/详情/运行/审批、Quick Look/Artifact、Popover/AlertDialog、四组设置，以及 onboarding 空态和已输入 Composer；均无横向溢出、非预期截断或 console/page error。768px 左基线复拍通过。独立审阅与人工验收未执行；骨架和紧凑引用由高层测试覆盖，真实供应商、OAuth、日常 Chrome、macOS 全屏 Space/拖拽、真实窗口焦点与系统快捷键冲突仍待人工验收。规格与 18 张 tickets 位于 `.scratch/walla-workbench-ui-refactor/`，未修改或关闭父规格。

## 下一步：分阶段实施路线图

- [x] **工作台审查修复批次 3：Primary、导航与输入边界（2026-12-03，待提交）**：按 TDD red → green 修复剩余审查项：未配置模型时设置入口为唯一 Primary，Intervention/浏览器核对与发送降为 secondary；浅色核对指引去除 80% 透明度（按当前令牌合成对比度浅色 **5.38:1**、深色 **9.01:1**）；新建草稿具有 `aria-current` 与可辨认选中态；恢复历史 Task 详情预载供侧栏正文搜索（仍不混排消息、不预读截图）；Composer 通过 ResizeObserver 在宽度变化时幂等重测高度，修复缩窗裁切。新增 3 个 WorkbenchView 层级测试；缩窗回归加入真实 Electron smoke（先红后绿，修复后连续 6 次双主题通过）。

- [x] **工作台审查修复最终回归（2026-12-03，待提交）**：真实 Electron smoke 新增紧凑 Task 引用创建/打开场景，引用按钮可进入对应任务；长草稿缩窗断言保留在 onboarding 流程。最终 `npm run check`、`npm run build`、`npm test` 通过：UI **138/138**、Node/Electron **209/209**（无跳过）。`960×640` 与 `1280×800` 的 all/onboarding × 深浅主题四组烟测全部通过，`consoleErrors`/`pageErrors` 均为空，含紧凑引用、55 步展开、运行/审批、Quick Look/Artifact、Popover/AlertDialog、设置与空态。骨架屏仍只有延迟详情高层测试，真实 Electron 未稳定捕获瞬时骨架，不伪称已实拍；独立审阅、用户人工验收、真实供应商/OAuth/日常 Chrome/macOS 人工项仍未覆盖。[docs/bugs.md](../docs/bugs.md) 已无未关闭缺陷。

- [x] **工作台审查修复批次 2：Run 时间轴与 Artifact（2026-12-03，待提交）**：按 TDD red → green 修复 4 项：空文本截图事件计入 Run 截图数并可展开读取（步数仍只计非空事件）；失败 Run 的 `system` 结果成为时间轴定位锚点，不再落到后续回复之后；活跃 Run 在首个事件前即紧跟用户指令展示「等待执行进展」与不确定进度条；时间轴首次展开后折叠改为隐藏而非卸载，保留 Artifact 截图缓存。新增 4 个 WorkbenchView 层级测试，未改 ArtifactGallery 与宿主契约。`npm run check`、`npm run build`、`npm test` 通过：UI **136/136**、Node/Electron **209/209**。真实 Electron 复验：失败轮次时间轴位于其结果上方、空文本截图 Run 可见、同一截图重展开仅读取 1 次、Quick Look 全量截图不变。剩余缺陷见 [docs/bugs.md](../docs/bugs.md)，下一批 Primary 层级与界面边界修复等待用户确认。

- [x] **工作台审查修复批次 1：发送链路（2026-12-03，待提交）**：按 TDD red → green 修复审查发现的 6 项：伴侣纯文本交接重建常驻草稿（不再串旧网页/目的地）、新任务首发失败后编辑正文可复用已创建任务重试（不再 409）、超长消息在创建前拒绝（不再留空任务）、`@` 列表 IME 组合态 Enter 不误选、从 `@` 搜索新建独立任务清除查询词、常驻暂停任务计数与发送统一 4000 上限。沿用规格批准的 WorkbenchView + 真实 store + FakeGoalLeadBridge 测试缝，新增 6 个高层测试；既有重试断言加强为「创建仅一次且请求身份不变」。`npm run check`、`npm run build`、`npm test` 通过：UI **132/132**、Node/Electron **209/209**（无跳过）。真实 Electron 复验：交接发送无 `target` 参数；首发失败编辑后重试复用同一 `taskId`、无 409、仅创建一个任务。未覆盖真实供应商/Chrome；剩余缺陷登记于 [docs/bugs.md](../docs/bugs.md)，下一批 Run/Artifact 修复等待用户确认。

2. **Phase 2 — L2 核心新能力（看屏 + 本地沙箱 + 技能/MCP）**：
   - 主进程按需看屏（纯视频 `desktopCapturer` 光标屏/单窗 + 阅后即焚开关）与 Pi `ImageContent` 多模态传图；
   - 默认产出目录 + `Folder Grant` 代理 + 废纸篓删除 + 三档受控 `Command` / 本地 `SKILL.md` / 懒加载 MCP 统一收口 `Approval` 闸门。
3. **Phase 3 — 不限并发调度、全能力 `needs_review` 与 SQLite v9 迁移**：
   - 解除 `Workbench` 全局单锁与设置锁（不限并发 + 空闲 worker LRU 休眠）、落地 `(browserId, tabId)` 排他租约与独立 Chrome 工作窗、`Folder Grant` 读共享/写互斥、FIFO `Intervention` 队列及保留 `usage_records` 的 v8→v9 平滑迁移。
4. **Phase 4 — 物理品牌重命名与打包验收**：
   - 统一将 `CodeLead` / `goallead` 迁移为 `WALLA` / `walla`（兼容用户配置与历史数据目录），清理 `.scratch/walla-desktop-assistant/`，跑通全量测试与 macOS 打包烟测。

# CodeLead 当前接手（2026-11-11）

> **只写当前工作区和下一步，不汇总历次交付。** 详细旧交接见 [历史接手档案](handoff-history-2026-11-09.md)；历史任务见 [任务档案](todo-history-2026-11-09.md)。具体日志/版本在 [validation](../docs/validation.md)。

## 最新范围：补修后复核

- 用户复查重开 [BUG-0114](../docs/bugs.md#bug-0114) 和 [BUG-0115](../docs/bugs.md#bug-0115)；补修基于 `cc99566` 加当时的工作区改动，只修改对应 Renderer 行为、UI 回归和记录，未改配置、依赖或运行时。
- 任务详情、暂停介入和 Agent 配置已关联各自可见标题；取消新建任务首次执行授权后回到任务输入框，草稿保留且不创建/发送。两项已关闭（自动检查与真实 Electron 复核），详细证据见 [validation](../docs/validation.md#2026-11-11-bug-01140115-复查遗漏补修)。
- 用户再次要求复核，当前构建通过类型检查、UI 66/66 和真实 Electron 扩展探针，额外验证 390×610 的 Escape 取消。未发现新增问题、未改源码。见 [补修后复核](../docs/validation.md#2026-11-11-补修后复核)；Node/Electron/Chromium 419/419 是补修轮结果，本轮未重跑。探针使用合成 IPC 与临时 Profile，已清理。未另派子代理或执行 VoiceOver、Windows、人工验收，后续不自动扩大到 R1–R3。

## 当前工作区

- 项目：`main`，统一任务空间复核的基线为 `cc99566`，实际提交与工作区状态以 `git log`、`git status` 为准。用户已授权本地提交本批交付；推送未授权。
- 用户确认的产品方向：[统一 Task Space 计划](../docs/unified-task-space-plan.md) / [ADR-0007](../docs/adr/0007-task-space-first-navigation.md) / [ADR-0006](../docs/adr/0006-unified-task-space.md)。方案 B 为当前导航：一个 Task 含多个 Agent 卡片，左侧直接搜索/筛选/切换 Task，无独立「全部工作」页；shadcn/ui + Dockview（只用于聚焦）；设置/用量为次级入口。
- 源码定位：`src/renderer/app/App.tsx`、`AppRail.tsx`、`stores/shell.ts`、`pages/TaskSpacePage.tsx`、`features/tasks/TaskSpaceConversation.tsx`、`features/tasks/AgentEvidencePreview.tsx`、`components/ui/`、`styles/task-space.css`、`styles/prototype-alignment.css`；`AllWorkPage.tsx` 已删除。现有 Pi/Browser Use/IPC/SQLite 保留。
- 当前真实能力：多参与会话卡片、任务搜索、拖动/键盘排序、宽度偏好、聚焦、任务内聊天与审批、按需真实静态截图。**不等于**同 Definition 多实例、真实并发、实时 Browser Frame 或直接人工接管。
- 用户强调：当前代码与正式设计文件使用项目自有领域术语；保持已确认的浅色三栏交互视觉基准，不能从历史首页截图恢复旧设计。
- **视觉参考已入库**：`docs/design/reference/unified-task-space/` 提供用户认可的浅色 Three-column 视觉语言；`docs/design/reference/taskspace-first/` 提供任务空间优先导航、1024 和窄屏抽屉的补充参考。两者都只使用合成数据。
- **当前信息架构**：启动直接进入有效 Task Space；左侧导航承载新建、搜索、筛选、当前/活跃/历史 Task；删除或不可访问时安全回退。恢复任务只恢复导航，不自动启动、恢复或重试 Agent。

## 原型视觉还原

- 全局 Shell、左侧任务索引、中央点阵 Agent 卡片画布、右侧固定协调区和 Composer 已按原型对齐；一个 Task 显示多张参与会话卡片，卡片拖动/键盘换序、宽度切换与 Dockview 聚焦保留。
- 任务对话/待办/成果与所有主要弹层、选择入口已由 `src/renderer/components/ui/` 的 shadcn/ui Dialog、AlertDialog、Select、Popover、Tabs、Button、Textarea 承载；历史消息、按 Agent 定向草稿、首次执行确认与人工待办沿用真实协议。
- `components.json` 使用 `"base": "radix"`；Radix 是复制进仓库的 shadcn/ui 组件的内部无头依赖，不是与 shadcn/ui 并行的第二套 UI。功能代码只引用 `components/ui/*`，直接 `@radix-ui/*` 引用为 0；`native-dialog.tsx` 已删除，搜索型/分组选择器以 shadcn Popover 组合并保留原键盘/焦点契约。
- 本轮针对“仍用 Radix”复核补漏：Task Space 定向发送/添加 Agent、任务详情、用量筛选、Agent 配置和设置选择器中的原生控件已全部迁移；非 UI 源码的 `<select>`/`<option>`/`<textarea>` 扫描为 0。任务详情“发送给”使用 260px 最大宽度，四档窗口均不被拉满整行。
- 浏览器卡片仅显示已登记静态截图入口，点击后经原 IPC 权限读取；没有实时能力时显示紧凑空状态。原型中的模拟网页和状态未进入源码。
- macOS 使用内嵌标题栏，最小窗口为 390×610；1500×960、1024×720、390×844、390×610 四档布局和无横向溢出已由真实 Electron fixture 覆盖。
- 最新完整验证：`npm run check`、`npm run build`、`npm run test:ui`（66/66）、`npm test`（Node/Electron/Chromium 419/419）与 `git diff --check` 全部通过。四档真实 Electron UI 共 201/201（每档 50 个场景加顶层用例），覆盖启动直达、恢复无执行、删除回退、空状态、任务抽屉、三 Agent、1024 单列、Composer、审批、Dockview、焦点与用量；renderer error 为空。审阅发现的六项缺陷及复查遗漏另有真实 Electron 探针复核。详见 [validation](../docs/validation.md)。
- 视觉证据：原始四档截图在 `work/react-workspace-ui/`；最终任务空间优先并排图为 `work/visual-comparisons/1500-task-space-first.png`、`1024-task-space-first.png`、`390-task-space-cards.png`、`390-task-nav.png`、`empty-task-space.png`。全部为隔离合成 fixture，不是业务验收。`work/native-window/` 是旧图，不作为本轮交通灯视觉证据；交通灯位置由真实 Electron `getWindowButtonPosition()` 断言验证。

## 当前边界

- 未执行 VoiceOver 实听、修复后的独立复审、真实模型/真实 Browser Use 的完整人工业务链路或用户视觉验收。
- 多卡片由同一 Task 的参与会话契约驱动、以隔离 fixture 的合成数据展示，不代表同 Agent Definition 多实例、并发执行或实时浏览器帧；R1–R3 仍未完成。
- 已明确差异：390×844/610 与原型同为覆盖式任务对话；当前顶栏额外保留真实项目管理入口，390 收成 30px 项目选择与 27px 添加项目按钮，任务面包屑不再截断。缺少实时能力时空态较原型模拟网页更紧凑，已有登记截图时证据区更高，因此同排卡片可能不等高。Logo/部分 Lucide 图标仍与原型不同；任务详情移动端是纵向结构，不是原型桌面双栏的逐像素复刻。
- 原生窗口交通灯位置已在 1500×960、1024×720、390×844 的真实 resize 流程中断言通过（`x=18/18/8`）；当前 macOS 抓屏环境不能生成可信窗口图片，旧 PNG 不用于验收。
- 运行自动测试和真实 Electron fixture 使用隔离 Profile，已清理进程与临时数据；未使用真实账号或供应商凭证。
- 当前仍有未提交工作区差异；**没有提交、推送或变更运行时/数据/权限约束**。

## 接下来

1. 用户先并排查看原型与 `work/visual-comparisons/` 的任务空间优先对比图、原始四档截图，给出视觉/交互认可或具体差异；不要仅凭自动测试代替验收。
2. 如需再做纯视觉收尾，只改已指出差异，不重写 Pi/Browser Use/SQLite/IPC，也不引入原型模拟数据。
3. 后续功能边界仍是 R1 同 Definition 多实例、R2 有界并发、R3 真实多 Browser Session 预览及控制租约；当前未授权修改运行时安全限制。

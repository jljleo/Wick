# 制作顶部灵动岛与语音自动任务流交互原型并验真

Type: prototype
Status: resolved
Blocked by: 08

## Question

基于已锁定的全部决策（04–08），制作轻量化可交互 HTML 原型（深色石墨与温润浅色双主题），验证：

1. 刘海屏 / 非刘海屏顶部灵动岛的收拢、悬停、语音实时聆听、任务状态动态展示、指令发送与形态过渡；
2. Agent 主动将复杂请求拆分为多个并发后台 `Task` 的实时进度摘要与灵动岛/主工作台切换；
3. 桌面操控运行中的显眼急停条与统一 `Approval` 卡片交互。

经用户交互验真后，将冻结规格同步回 [PRODUCT.md](../../PRODUCT.md)、[DESIGN.md](../../DESIGN.md)、[docs/requirements.md](../../docs/requirements.md)、[GLOSSARY.md](../../GLOSSARY.md)、修订后的 ADR 及重排后的 [tasks/todo.md](../../tasks/todo.md)。

## Answer

已完成交互原型与高保真视觉定稿的用户验真，并同步冻结全部 v2 规划基线：

1. **离线状态机与交互原型**：[walla-island-prototype.html](../prototype/walla-island-prototype.html)（含深色石墨与温润浅色双主题，纯 `WallaIslandMachine` 状态机与 `node -e` 自动化断言验真通过），覆盖统一 `Alt+Space` 文字/语音入口、刘海屏双翼/非刘海细胶囊形态、8 级优先级仲裁、`Home`（专属对话）与 `Task` 并发拆解、鼠键接管挂起 `needs_review`、FIFO `Approval` 隔离以及工作台内 `Home` / `Task` 双对话路径。
2. **高保真 Figma 视觉定稿**：[`WALLA v2 — Dynamic Island & Workbench`](https://www.figma.com/design/lTDzP4Fb3lo3jV80oWIBOB)，包含两页核心交付并均已完成截图复核：
   - `01 · Dynamic Island States`（`7:12`）：覆盖 `01`–`07` 七大活态、刘海贴合 `[对话 | 任务 N]` 顶部统一抽屉与三段式底栏（`[麦克风] + [+ | 输入框 | 播报开关 | ↑ 发送] + [⤢ 展开工作台]`）；
   - `02 · Main Workbench (Dark & Light)`（`7:265`、`7:358`）：覆盖深色石墨与温润浅色主工作台，验证主窗聚焦时顶部轻量化灵动岛常驻不隐身且不遮挡顶栏。
3. **核心文档回写签收**：已同步更新 [GLOSSARY.md](../../GLOSSARY.md)、[ADR-0001](../../docs/adr/0001-dual-window-companion-topology.md)、新增 [ADR-0003](../../docs/adr/0003-auto-context-and-desktop-control-boundary.md)，并将现行代码底座、v2 冻结目标与 7 波次演进路线清晰写入 [PRODUCT.md](../../PRODUCT.md)、[DESIGN.md](../../DESIGN.md)、[docs/requirements.md](../../docs/requirements.md) 与 [tasks/todo.md](../../tasks/todo.md)（未修改任何 `src/` 业务代码）。

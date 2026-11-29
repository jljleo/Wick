# WALLA 设计与交互规格

> 状态：UI 规格已于 2026-11-29 经原型验真并冻结（交互参考：[walla-concept-prototype.html](.scratch/walla-desktop-assistant/prototype/walla-concept-prototype.html)）；代码层 `src/renderer/` 目前仍为极简空白占位壳，待 Phase 1 实施接入。

## 1. 视觉体系与双主题令牌

- **深色石墨主题（默认主视觉）**：窗口底 `#171719`、侧栏 `#131315`、卡片 `#1F1F23`、控件悬浮 `#26262B`、分割线 `#2C2C32` / `#3C3C44`、主文字 `#F2EFE9`、次文字 `#ABA59B`；设置内容区叠微妙点阵纹理（`rgba(255,255,255,0.055)`）。
- **温润浅色主题（一键切换）**：纸白底 `#FAF8F4`、暖铝侧栏 `#F2EEE6`、卡片 `#FFFFFF`、主文字 `#1B1814`、次文字 `#544D43`、分割线 `#DDD5C8`。
- **太阳能琥珀主强调与语义色**：主强调色 `#D98416`（悬停 `#BD6F0D`；浅色模式 `#C87810` / 文字 `#854C04`；深色文本 `#F4B44B`），语义绿 `#3CC587` / `#166844`、暖琥珀 `#F4B44B` / `#945106`、警示红 `#F06E7B` / `#A32938`，全站文字对比度满足 WCAG AA（≥ 4.5:1）。
- **克制机器人生命感**：使用几何 SVG 绘出双筒光学双眼与胸口太阳能能量条；线性图标统一 `1.5px`–`1.6px` 描边，不用 Emoji 充当系统图标。

## 2. 桌面无框 WALLA 伴侣规范

- **真透明无外框**：macOS `type: 'panel'` + `transparent: true` + `frame: false` + `hasShadow: false` + `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })` + `screen-saver` 置顶；机器人剪影带柔和接地投影直接立在桌面，**禁止包裹任何外围矩形框或卡片底**。
- **活体交互**：光标眼神微跟随（遵循 `prefers-reduced-motion` 自动关闭）、空闲眨眼、拖入桌面文件时打开胸口舱门接住投喂、待办 `Intervention` 时歪头泛暖琥珀并在右上角浮出紧凑计数徽标。
- **防打扰焦点纪律**：启动与后台状态变化一律 `showInactive()` 不抢前景焦点；热键（默认 `Alt+Space`）在光标所在屏居中唤出投喂口；空框失焦（`blur`）或 `Esc` 收拢，有草稿或待办纸条时切去其他软件失焦不闪退、不丢输入。

## 3. 经典工作台与分组设置规范

- **双窗职责边界**（[ADR-0001](docs/adr/0001-dual-window-companion-topology.md)）：顶栏左置极简模式切换（`工作台` / `设置`），右置主题切换与呼出伴侣入口；关主窗仅 `hide()` 驻留后台，点 Dock 或托盘随时拉回。
- **经典工作台**：左栏（`+ 新建任务`、搜索、FIFO 待办队列入口、**不限数量并发**任务列表）+ 右主区（标题与状态标签、`Context` 芯片、内联 `Approval`/`Input` 与 `needs_review` 门禁、对话流、交付 `Artifact` 表格/报告/截图卡片及底端追问输入）。
- **经典分组设置**：左侧分组导航（`基础`：`模型与用量` / `通用` / `快捷键与伴侣`；`WALLA 能力`：`日常浏览器` / `按需看屏` / `本地文件与授权` / `命令、技能与 MCP`），配软色圆角方形图标徽标与右侧分组设置卡片。

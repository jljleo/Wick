# CodeLead 产品约定

## 产品定位

CodeLead 面向需要在桌面端让 AI Agent 协助处理网页任务的个人用户，核心理念是**连接你正在用的浏览器，把“已有标签页继续做”与“从零新建任务”放进同一个清晰可监督的工作台**。

## 已确认的产品目标与演进路线（按 4 模块实施中）

1. **v2 极简视觉优先体验**：放弃 Coding Agent 式右侧聊天工作台，主视口全幅展示网页画面与空间光标轨迹，仅保留左侧可折叠「浏览器 → 标签页」父子树、底部唯一悬浮命令框 + 状态胶囊与轻量结果浮卡；并行多页时一键切换 2×2 监看墙并支持单格原地人工介入（交互原型已固化于 [DESIGN.md](DESIGN.md)）。
2. **纯 TypeScript 驱动架构**：保留 `Pi Agent` 作为模型/认证/用量大脑，以「极薄 Chromium MV3 扩展桥 + 现成 `Playwright` 原子操作」取代旧 Python `Browser Use` 链路，优先打通「已有标签页操作」与「从零后台新开页执行」。
3. **4 模块分步落地顺序**：`browser-bridge`（进行中）→ `playwright-driver` → `visual-workspace` → `parallel-wall`（能力地图与当前进度见 [requirements](docs/requirements.md)）。

## 当前已运行基线

当前桌面应用默认界面与执行链仍为演进前基线（[requirements](docs/requirements.md) 第一节）：

- **任务空间**：无项目、单一内置 `Browser Agent` 会话，支持新建、搜索、状态筛选、重命名、归档、取消归档和删除。
- **人机协作**：支持自然语言对话、结构化人工请求（`request_user_input`）、方案确认（`submit_plan`）、暂停后调整并继续（`interveneTask`）。
- **浏览器执行（当前运行中）**：通过 `browser_exec` 在独立本地 Chromium Profile 中运行 Python / Browser Use CLI，展示已完成事件的真实静态截图；纯 TS 桥接目前已落地 [browser-bridge-contract.ts](src/browser-bridge-contract.ts) 与 [loopback-ws.ts](src/loopback-ws.ts) 基础通信层，尚未接入主进程 IPC 与运行时。
- **配置与用量**：支持模型/思考等级按任务覆写、多供应商 API Key / OAuth 认证，以及按任务/模型/日期统计真实 SDK 用量。

## 当前尚未实现的能力

以下能力已拍板设计但尚未在可运行应用中接通，不得宣传为已上线功能：

- 日常浏览器（Chrome / Edge / Arc）标签页父子树的端到端连接与界面展示；
- `Playwright` 驱动的原子浏览器操控、应用内实时网页画面流、画面空间光标轨迹与结果浮卡；
- 多标签并行执行与 2×2 监看墙（模块 4 收尾后将删除旧 Python `workers/browser/`）。

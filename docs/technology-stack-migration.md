# GoalLead 主流技术栈迁移方案

| 字段 | 内容 |
| --- | --- |
| 状态 | Renderer、构建、组件测试、旧入口清理、未签名打包链与 Main/Pi Worker/Python Worker 结构化日志已完成；Renderer 错误事件已通过窄 IPC 上报；三份独立审阅完成并已处置 P0/P1；真实账号/模型、Windows、VoiceOver、人工验收、签名/公证/自动更新未完成 |
| 日期 | 2026-11-03 |
| 类型 | 跨 Renderer、构建、测试与交付工程的大重构 |
| 迁移必要性 | 8.5/10（只评价长期收益，不代表实施或验收已经完成） |
| 参考输入 | 用户提供的《Electron 项目架构与技术选型指南》、当前源码及项目规范 |

本方案既是迁移决策记录，也是实现与剩余缺口的对照。生产 Renderer 已切换到 `src/renderer` 的 React 19 + TypeScript，构建由 electron-vite 接管，Tailwind 作为主题与工具层，旧 `web/` 与 `scripts/build.mjs` 已退场。Main 与 Pi Worker 使用 Pino JSONL；Python browser worker 使用同一日志文件输出 `entryPoint`、`event`、`session`、`executionId`、耗时和结果字段。IPC 记录 `requestId`、频道、耗时、结果和错误码，敏感字段统一脱敏；Renderer 的未捕获错误通过固定 `diagnostics:renderer` IPC 上报事件名与 `errorName`，不发送消息正文或堆栈。迁移阶段快照通过类型检查、生产构建、38 个 Vitest 组件/交互测试（5 个文件）、270 个 Node/Electron 测试，以及 1500×960/1024×720 两档真实 Electron 的 94 个场景；未签名 `.app` 的此前构建与 `package:smoke` 已通过，该阶段修复后未重新打包。三份独立审阅及追加复审已覆盖 Renderer、测试覆盖和发布链，空回答、Escape 误关宿主弹窗、设置滚动/快捷键、供应商错误分区、OAuth 重试自动打开、模型菜单 `Shift+Tab`、待确认项目刷新、真实项目选择器和含 `/` 模型 ID 等问题已修复。自动检查通过不等于人工验收；真实模型/账号、VoiceOver、Windows、签名/公证/自动更新和用户人工验收仍未验证。后续验证以[验证记录](validation.md)和实际命令结果为准，当前任务状态见 [tasks/todo.md](../tasks/todo.md)。

## 先给结论

- **对参考文档的评价**：架构分层、Renderer 选型、构建/测试/发布方向值得采用；但它是一份通用指南，不是 GoalLead 的实施规格。不能因为它推荐某个库就重写 Agent Runtime、SQLite 或 IPC。
- **Renderer 选择**：这个项目应采用 **React + TypeScript**，而不是继续扩大原生 DOM/命令式 JavaScript。这里的“web UI”如果指浏览器里的界面，React 仍然属于 web UI；如果指“不用框架的原生 HTML/CSS/JS”，则不适合当前这种多页面、多弹层、长生命周期状态的项目。
- **CSS 选择**：可以替换，且已经采用 **Tailwind CSS 4 + CSS 变量 + 少量全局 CSS**；没有把所有复杂视觉机械改写成 Tailwind 类名。旧 `web/style.css` 已移动到 `src/renderer/styles/base.css`，Tailwind 负责主题别名和后续增量样式，B 方向 token、响应式、滚动区、长文和复杂组件规则继续保留为语义 CSS。
- **整体结论**：迁移分数 **8.5/10**，收益主要来自 Renderer 可维护性、构建/测试标准化和桌面发布链；不建议借机重写 Workbench、PiHost、SQLite 或 Python Worker。
- **当前实施状态**：四个主页面、任务详情、设置/供应商、新任务、待办、截图、导出和暂停/介入均已迁入 React；旧 DOM 入口已删除。当前证据为 `npm run check`、`npm run build`、Vitest 38/38（5 个文件）、Node/Electron 270/270、真实 Electron 94 个场景；未签名产物的此前 smoke 保留为历史，本轮未重新打包。剩余工作集中在发布治理、真实账号/平台验收和人工验收，不在 Renderer 换框架本身。

## 0. 对参考指南的判断

### 0.1 值得采用的部分

| 指南建议 | 判断 | 当前状态 | 原因 |
| --- | --- | --- | --- |
| Electron Main/Preload/Renderer 分层 | 采用 | 已保留并适配 React | 与现有安全边界一致，不能因迁移扩大 Renderer 权限 |
| React 组件化 Renderer | 采用 | 已落地 | 当前页面、弹窗、群聊、认证和动态问答已经超过手写 DOM 的舒适区 |
| TypeScript 消费 IPC 契约 | 采用 | 已落地 | `GoalLeadApi` 由 React Renderer 直接消费，`tsc --noEmit` 覆盖 |
| 标准构建与 HMR | 采用 | 已落地 | 自定义 esbuild 入口和静态复制已被 electron-vite 取代 |
| Tailwind + 设计 token | 有条件采用 | 已落地为混合方案 | 适合布局和状态样式；复杂选择器、动效和响应式仍保留语义 CSS |
| Radix/shadcn 类交互原语 | 采用基础原语，不整套复制 | 已用于 Dialog/Popover 等关键交互 | 焦点、键盘和弹层行为不应继续手写，但普通按钮和卡片仍用项目组件 |
| Vitest + Testing Library + Playwright | 采用 | Vitest/RTL 已落地；Playwright 已用于打包产物 smoke，完整 Electron E2E 尚未迁移 | 现有 node:test 业务回归保留，真实 Electron 页面矩阵仍由项目 fixture 驱动 |
| electron-builder | 采用为默认打包方向 | 已落地未签名目录包和 DMG，打包产物 smoke 通过 | 签名、公证、自动更新和发布 CI 仍需独立完成 |
| 结构化日志 | 有条件采用 | **Main/Pi Worker/Python Worker 已落地；Renderer 错误事件已接入窄 IPC** | Pino JSONL、IPC requestId、Python `executionId` 与敏感字段脱敏；Renderer 仅上报事件名/错误类型 |

### 0.2 不应照搬的部分

- **不要为了“主流”而重写 Agent Runtime**。PiHost、驻留 Utility Process、Python browser worker 的进程和生命周期已经是项目核心资产，迁移收益不足以抵消回归风险。
- **不要为了目录整齐而拆 pnpm Workspaces**。当前先是单应用；只有 `contracts` 或纯领域模块出现真实独立边界时再拆。
- **不要为了 ORM 而迁移 SQLite**。现有手写 SQL、事务、WAL 和版本迁移已经被测试覆盖，Drizzle 只能作为独立评估项。
- **不要把“事件订阅”“实时预览”“自动更新”混入 Renderer 第一版**。它们改变跨进程协议或发布模型，应独立验收。
- **不要把 shadcn 的演示视觉当成新设计**。GoalLead 的 B·运行监视台和现有语义 token 仍是视觉真相。
- **不要使用偏门或项目特有的替代方案**。优先采用 React、Vite、Tailwind、Radix、TanStack Query、Zustand、Vitest、Playwright、electron-builder 和 Pino 这类有广泛使用者和文档的栈；只有存在明确约束时才引入更窄的库。

### 0.3 指南本身的局限

这份指南适合回答“2026 年 Electron 项目通常怎么搭”，但不能直接回答“GoalLead 应该改到哪一步”。它没有覆盖：

- 当前任务的串行委派、暂停/介入、人工回答绑定 `RequestId` 和方案版本。
- Python Worker 的独立 Chromium Profile、进程清理、截图归属和权限边界。
- 现有 SQLite 数据、Pi JSONL、认证配置和用户 Profile 的兼容。
- 真实 Electron 下的 CSP、沙箱、焦点、IME、两档窗口和人工验收。

因此，本文将其作为技术方向输入，而不是替代项目需求、架构规范或验收证据。

## 1. 决策摘要

推荐将 GoalLead 的工程基线升级为：

> **Electron + React + TypeScript + electron-vite + Tailwind CSS + Radix UI + shadcn/ui + Zod + SQLite + Vitest + Playwright + electron-builder。**

配套采用：

- **Zustand**：拥有确需跨组件共享的本地交互和编辑状态，不复制服务端快照。
- **TanStack Query**：拥有宿主快照的请求、缓存、失效、重试和取消；实时性由独立事件协议解决。
- **Pino 或等价结构化日志**：关联 Main、驻留 Agent、Python Worker 和 Renderer 请求，不记录秘密。
- **pnpm Workspaces**：仅在契约或纯领域模块需要独立包边界时采用，不把拆包作为前端迁移的前置条件。

明确保留：

- Electron Main、Preload、Renderer 的权限边界。
- `GoalLeadApi` 业务接口、Zod 输入校验、受信 frame 校验和 `BridgeResult`。
- `Workbench`、PiHost、驻留 Agent Utility Process 与 Python browser worker。
- SQLite 中的项目、任务、消息、事件、待办、配置快照、用量及既有迁移规则。
- 当前产品信息架构、B·运行监视台、语义 token 和已确认交互。

本次迁移的核心是**改变实现载体并改善工程能力**，不是重新设计产品、重写 Agent Runtime 或迁移用户业务数据。

## 2. 背景与问题

### 2.1 当前基线

2026-11-03 实施快照基于提交 `2f77e8d` 加当前未提交迁移改动。实际接手仍须重新取得 HEAD 和 `git status --short`，不能把本节当成未来工作区指纹。

| 层 | 当前实现 | 证据入口 |
| --- | --- | --- |
| Renderer | React 19 + TypeScript SPA；四个主页面、任务详情、设置/供应商和全部主要弹层已迁入 | `src/renderer/` |
| 构建 | electron-vite 统一 Main、Preload、Pi Worker、Renderer；旧 esbuild 脚本与旧 `web/` 已删除 | `electron.vite.config.ts`、`package.json` |
| IPC | 固定 Preload API、Zod、统一结果与来源校验 | `src/electron/preload.ts`、`src/electron/main.ts` |
| 应用服务 | Workbench 拥有任务、协作、人工请求和执行生命周期 | `src/workbench.ts` |
| Agent | 每个参与会话独立驻留 Utility Process | `src/pi-host.ts`、`src/resident-process.ts` |
| 数据 | Node.js SQLite、手写 SQL、WAL、事务和版本迁移 | `src/store.ts`、`src/workspace-store.ts` |
| 浏览器 | Python Worker、独立 Chromium Profile、有界事件与截图 | `src/worker-local.ts`、`workers/browser/` |
| 测试 | Vitest/RTL 组件测试 + node:test 宿主/存储/进程回归 + 真实 Electron 双窗口矩阵 + Playwright 打包产物 smoke；完整 Electron E2E 尚未迁移 | `test/ui/`、`test/*.test.*`、`test/fixtures/react-workspace-ui.mjs`、`scripts/package-smoke.mjs` |
| 发布 | electron-builder 已配置并生成未签名目录包/DMG；签名、公证、更新与发布 CI 未完成 | `electron-builder.yml`、`scripts/prepare-package-runtime.mjs`、`release/` |

当前运行路径：

```text
React Renderer（src/renderer）
  → window.goallead / GoalLeadApi
  → Preload 白名单
  → 严格 IPC（Zod + 受信 frame）
  → Main
  → Workbench
      ├→ SQLite（项目、任务、消息、事件、待办、配置、用量）
      ├→ PiHost → 驻留 Agent Utility Process
      └→ Python browser worker → 独立 Chromium Profile
```

旧 `web/index.html`、`web/task-workspace.js`、`web/task-detail.js`、旧样式、旧 fixture 和 `scripts/build.mjs` 已删除；历史提交仍可追溯，但当前构建、测试和回退都不能继续依赖它们。这条边界很重要：迁移不能把 SQLite、Pi SDK 或 Python 能力带进 Renderer，也不能因为换了 React 就重写已经稳定的 Workbench 和执行链。

### 2.2 为什么要迁移

迁移前界面同时承载首页运行监视、任务档案、任务群聊、参与者、动态问答、方案确认、截图、Agent 配置、用量和供应商认证。主要维护压力不是 DOM 渲染速度，而是：

1. 同一快照驱动多个区域，手动更新容易产生局部陈旧状态。
2. 加载、后台刷新、空、错误、禁用、重试和迟到响应分散在入口模块。
3. 菜单、弹窗、选择器和认证流程重复处理焦点、键盘、监听器与清理。
4. 旧 Renderer 使用 JavaScript，已有 TypeScript IPC 契约没有在消费端形成完整编译期保障。
5. 许多 UI 行为只能通过完整 Electron 场景验证，组件与状态测试颗粒度不足。
6. 自定义构建和测试 glue code 增加了项目特有知识，主流工具链能减少这部分维护责任。

React 或 Tailwind 不会自动解决轮询、缓存、竞态、可访问性或发布问题；本次迁移用 Query、迟到响应回归、真实 Electron 矩阵和独立发布方案分别处理，不能用“换了框架”代替验收。

### 2.3 迁移前差距、当前状态与收益

分数含义：**1–10，分数越高越有必要迁移；分数只评价长期收益，不表示难度低或已授权实施。** “难度/原因”单列，不能把高收益误读成低风险。

| 差距项 | 迁移前 | 目标/指南建议 | 当前状态 | 主要收益 | 迁移分数 | 难度与原因 |
| --- | --- | --- | --- | --- | ---: | --- |
| Renderer 载体 | 原生 HTML + 命令式 DOM | React + TypeScript | **已落地**；无活动旧 DOM 页面 | 状态可组合、页面可切片、交互复用 | **9** | 高；页面和行为面大，已用 React/Query/真实 Electron 回归逐片完成 |
| Renderer 类型 | Renderer 以 JavaScript 为主 | TS strict，消费 `GoalLeadApi` | **已落地**；`npm run check` 通过 | 契约错误前置、重构安全 | **8** | 中高；直接消费共享契约，未用重复接口替代 |
| 构建 | 自定义 esbuild 复制脚本 | electron-vite | **已落地**；四入口构建通过，旧脚本删除 | 四入口统一、HMR、标准资源处理 | **8** | 中高；Main/Preload/Worker/静态资源均已进入正式构建 |
| 样式表达 | 单个大型 `web/style.css` | Tailwind 4 + CSS 变量 + 少量全局 CSS | **已落地为混合方案**；旧文件移动到 `base.css`，无跨目录 import，重复 `:root` 已合并 | token 集中、减少全局层叠、组件样式边界清楚 | **7** | 中高；视觉不可漂移，复杂 CSS 合理保留 |
| 复杂交互原语 | 手写 Dialog/Popover/Listbox | Radix 原语，shadcn 按需复制 | **部分落地**；任务/设置/项目选择等使用 Radix 或项目原生 Dialog | 焦点、Escape、键盘和可访问性 | **8** | 中；不会自动获得完整无障碍，已补键盘/焦点/迟到关闭回归 |
| 宿主快照 | 模块级变量 + 1.5s 轮询 | TanStack Query | **已落地**；Workspace/Task/Agent/Usage 使用 Query | 加载/失败/失效/竞态集中管理 | **7** | 中高；轮询保留，草稿和迟到响应按任务/请求隔离 |
| 纯 UI 状态 | 分散在模块与 DOM | Zustand 或局部 state | **已落地**；Zustand 仅存共享导航/弹层/草稿索引 | 页面切换、草稿、弹层状态更清楚 | **6** | 中；未把宿主快照复制进全局 store |
| 测试运行器 | node:test 为主 | Vitest + RTL | **已落地**；Vitest/RTL 24 个测试（4 个文件），Node/Electron 264 个回归保留 | TS/React/Vite 同栈，组件测试更自然 | **8** | 中高；旧 DOM 专用断言已替换，宿主与安全断言保留 |
| 桌面 E2E | 项目自有 Electron fixture | Playwright Electron | **部分落地**；打包应用 smoke 已使用 Playwright，真实 Electron 94 场景仍由 fixture 驱动 | 真实用户流程、产物和导航回归 | **7** | 高；完整用户流程和系统能力仍未迁到 Playwright |
| 日志诊断 | 零散日志/自定义输出 | Pino 等结构化日志 | **已落地**；Main/Pi Worker/Python Worker 输出结构化事件，IPC 带 requestId/耗时/错误码，Python 带 session/executionId；Renderer 错误事件经 `diagnostics:renderer` 只传 event/errorName | 跨进程关联、错误定位、脱敏审查 | **7** | 中；不能记录凭证或完整私有内容；统一 trace 仍可后续加强 |
| 打包发布 | 本地构建为主 | electron-builder、签名、公证、更新 | **部分落地**；未签名目录包、DMG、安装后 smoke 已通过 | 可安装、可验证产物 | **9** | 高；Python/Chromium 随包已解决，签名、公证、更新和发布 CI 仍是独立工程 |
| 事件更新 | 全量轮询 | 受限事件订阅 | **未落地**；仍用轮询 | 降低轮询延迟和重复读取 | **5** | 很高；会改变跨进程协议，应后置 |
| SQLite 访问 | 手写 SQL + 迁移 | Drizzle ORM（可选） | **明确保留** | 类型推导和查询维护 | **2** | 不建议；收益不足以重写已验证的数据层 |
| 包管理/目录 | npm 单包 | pnpm / Workspaces（可选） | **明确保留** | 依赖锁定、共享包边界 | **3** | 低；当前没有必须拆包的真实边界 |
| Agent Runtime | Workbench + PiHost + Utility Process | 保持现有架构 | **明确保留** | 无迁移收益，重写风险极高 | **1** | 不建议；保留协议、进程和身份 |
| Preload/IPC/安全边界 | 固定 API、Zod、来源校验 | 保持并补齐测试 | **明确保留并通过回归** | 当前架构是正确的，不应被 UI 迁移破坏 | **1** | 不建议重写；只做资源与类型适配 |
| Python browser worker | 独立 worker/Profile | 保持，改善打包交付 | **明确保留；macOS 随包 Python/Chromium 已验证，真实任务链未验证** | 已有隔离和截图能力 | **2** | 不建议重写；Windows 和真实账号仍需单独验证 |

### 2.4 差距判断

真正值得迁移的是“**Renderer + 构建 + 测试 + 发布**”四个外层工程面，而不是整个应用重写。

- **已完成且收益最高**：React/TypeScript Renderer、electron-vite、TanStack Query 状态收口、Vitest/RTL 组件测试、旧入口清理。
- **已采用但保持克制**：Tailwind 作为主题/工具层，复杂语义 CSS 保留；Radix 只承接确有复杂度的弹层和选择器；Zustand 只存共享 UI 状态。
- **已完成的高收益项**：electron-builder 配置、未签名目录包/DMG、Python/Chromium 随包交付、打包后 Renderer/Preload/Pi Worker smoke。
- **下一步收益最高**：签名/公证/自动更新、真实账号/完整执行链、Windows/VoiceOver 和用户验收。
- **值得后置**：Playwright 全面接管 Electron E2E、受限事件订阅；Main/Pi Worker/Python Worker 结构化日志与 Renderer 错误事件已完成。
- **只在有明确收益时采用**：pnpm Workspaces、Drizzle。
- **不建议迁移**：Workbench/PiHost、SQLite 数据层、Preload IPC 权限模型、Python worker 的执行语义。

**评分口径**：分数只衡量“长期收益”，不衡量工期或实施难度。9–10 表示收益明确且不可替代；7–8 表示强烈建议；4–6 表示有条件采用；1–3 表示不建议。难度另列，不能把高分当成低风险。

**整体迁移分数：8.5/10。** 这个分数不是“所有东西都该重写”，而是“Renderer + 工程质量值得系统性升级”。不给 10 分的原因是：Workbench、PiHost、SQLite、Python worker 和 Preload 安全边界已经是项目资产，重写它们收益低、风险高；迁移价值集中在界面实现、构建、测试和发布，而不是把整个应用推倒重来。Renderer、构建、组件测试和未签名发布链的高收益项已经兑现；签名/公证、自动更新和人工验收仍未兑现。

### 2.5 2026-11-03 实施快照

这一节只记录工作区事实，不代表验收通过。迁移文档必须能在失败时仍然准确。

| 项目 | 当前事实 |
| --- | --- |
| 基线提交 | `2f77e8d`（工作区另有未提交迁移改动） |
| 工程骨架 | React 19、React DOM、TanStack Query、Zustand、Radix、lucide、Tailwind 4、electron-vite、Vite、Vitest、Testing Library、Playwright、electron-builder、Pino；Main/Pi Worker 已形成 JSONL 日志链，Renderer 错误事件经窄 IPC 上报 |
| 构建配置 | `electron.vite.config.ts` 配置 Main、Preload、Pi Worker、Renderer 四入口；旧 `scripts/build.mjs` 已删除 |
| 宿主入口 | `src/electron/main.ts` 从 `dist/renderer` 读取允许扩展名的静态资源，保留路径包含校验、CSP、字体来源和 `nosniff` |
| React 组合层 | `src/renderer/main.tsx`、`app/App.tsx`、`AppRail`、`AppTopbar`、`Toast`、基础 UI、项目选择器、任务卡片、Home/Tasks/Agents/Usage 页面 |
| React 垂直切片 | `features/settings/SettingsDialog.tsx`、`features/tasks/NewTaskDialog.tsx`、`features/tasks/TaskDetailDialog.tsx`、设置回归和对应 hooks/API/store |
| 当前生产入口 | **唯一**：`npm run build` 由 electron-vite 生成 `dist/renderer/index.html`；旧 `web/` 入口和旧 CSS 已删除，不再作为测试或回退基线 |
| 类型检查 | **通过**：`npm run check` 无诊断；这只证明 TypeScript 工程可编译，不证明运行时行为 |
| 生产构建 | **通过**：Main、Preload、Pi Worker 和 React Renderer 均能产出；这不证明所有页面、CSP、Preload 或发布包已正确 |
| 样式迁移 | **已落地为混合方案**：`app.css` 引入 Tailwind 和 `base.css`；旧 `web/style.css` 已移动到 `src/renderer/styles/base.css`，无跨目录 import。两组 `:root` 已按实际生效值合并 |
| 测试迁移 | **已落地**：旧 `web/` fixture 和 DOM 专用测试已删除；新增 Vitest/RTL、React Electron fixture 和真实 Electron 矩阵，node:test 保留宿主/存储/进程/安全回归 |
| 组件/交互测试 | **38/38 通过**，共 5 个测试文件；覆盖应用壳、项目筛选/删除/恢复、新增项目遇到陈旧/失败刷新及删除、确认与方案显式操作、项目与 UI 设置分键及旧键迁移、Agent 模型清空、含 `/` 模型 ID、延迟及后续刷新后的任务模型保持、设置保存、首次执行确认、任务草稿切换、空回答门禁、菜单与嵌套确认 Escape、设置滚动/快捷键、供应商错误分区、键盘导航、保存失败恢复、无模型思考状态、OAuth URL 去重和 Renderer 诊断窄通道 |
| 真实 Electron | **94 个场景通过**：1500×960 与 1024×720 各 47 个，覆盖首页、任务、详情、待办、问答、暂停/介入、草稿隔离、迟到发送/暂停、用量、设置、供应商、新任务和读取失败恢复 |
| 全量自动测试 | **通过**：当前工作区在正常桌面权限执行 `npm test`，Vitest 38/38、Node/Electron 270/270，无失败、跳过或取消；默认沙箱的 Electron/Chromium/uv 权限失败不冒充通过 |
| 结构化日志 | **Main/Pi Worker/Python Worker 已落地**：`src/logging.ts` 与 `workers/browser/worker_logging.py` 输出结构化事件；IPC 记录 requestId、频道、耗时、结果、错误码；Python 记录 session/executionId/耗时/结果；凭证、用户文本、URL、路径等字段统一脱敏 |
| 发布配置 | **已落地**：`electron-builder.yml`、`package:prepare`、`package:dir`、`package:mac`、`package:smoke`、Python runtime 与 Chromium `extraResources` |
| 打包产物 | **已生成**：未签名 `release/mac-arm64/GoalLead.app` 与 `release/GoalLead-0.1.0-arm64.dmg`；DMG CRC 校验通过 |
| 打包后 smoke | **当前通过**：最新未签名 `.app` 启动后，Renderer、Preload、Pi Worker、随包 Python 和 Chromium 检查通过 |
| 仍待人工/平台验证 | 用户人工验收、真实模型/账号、VoiceOver、Windows、签名/公证/自动更新 |

迁移过程中，真实 Electron 回归实际暴露并修复了这些问题，而不是只完成“能编译”的页面替换：React 夹具脚本注入被 `</script>` 提前闭合、受控输入和原生 select 的事件差异、首页焦点恢复、授权弹窗打开后工作区闭包过期、详情读取失败仍允许删除/退出、Query 重开旧缓存伪装成有效详情、暂停/发送迟到响应污染另一任务、Agent 按钮禁用状态被轮询覆盖、Dialog 迟到 close 事件关闭新弹窗、任务详情与 Dialog 焦点返还互相覆盖、用量切换未重置筛选，以及结果跳转未聚焦最新回复。独立审阅后又修复了空回答提交、设置分区不重置滚动、设置快捷键缺失、供应商认证错误串区、认证 prompt 变化不清输入、菜单 Escape 冒泡关闭宿主弹窗、陈旧 `aria-activedescendant`、Dialog 关闭后跨周期焦点恢复、OAuth 重试新 URL 不自动打开、模型菜单 `Shift+Tab` 前进方向错误，以及打包 venv 控制台脚本的绝对 shebang。

### 2.6 当前验证记录

| 检查 | 结果 | 说明 |
| --- | --- | --- |
| `npm run check` | **通过** | 已实际执行，无 TypeScript 诊断 |
| `npm run build` | **通过** | 已实际执行；产出 `dist/electron/main.mjs`、`dist/electron/preload.cjs`、`dist/electron/pi-worker.mjs` 和 `dist/renderer/*` |
| `npm run test:ui` | **通过 38/38** | 5 个 Vitest/RTL 文件；新增项目授权竞态/删除/恢复、陈旧/失败 workspace 刷新、含 `/` 模型 ID、方案显式操作、storage 分键与旧键迁移、Agent 模型清空、延迟及后续刷新后的任务模型保持、无模型思考状态、嵌套危险操作取消和现有诊断测试 |
| `npm test` | **通过** | 正常桌面权限执行：Vitest 38/38、Node/Electron 270/270；无失败、跳过或取消（2026-11-04 修复 Anscombe 11 与测试焦点竞态后重跑） |
| `node --test test/browser-acceptance.test.ts` | **通过 2/2** | 第 6 步由固定 5 秒改为 30 秒有界轮询并附存活进程命令；`sessionProcessIds` 只排除路径不在本次 runtime 的外部共享进程，runtime 内 `crashpad_handler` 仍计入（已复现 EdgeUpdater 存活 >95 秒）；归属过滤单测与完整验收均通过，真实会话进程泄漏仍会被检出 |
| `node --test test/logging.test.ts test/electron-profile.test.ts test/electron-ipc.test.ts` | **通过 4/4** | Pino 脱敏、主进程启动日志落盘、IPC requestId、Renderer 诊断窄通道与现有安全回归；不等于真实桌面 Electron 验证 |
| `node --test test/pi-worker-runtime.test.js` | **通过** | 正常桌面权限下由完整测试执行；模型目录、登录、缓存和刷新路径通过 |
| `git diff --check` | **通过** | 当前工作区无空白错误 |
| 真实 Electron | **94 个场景通过** | 两档窗口各 47 个；覆盖核心 Renderer 行为，但不等于人工验收或发布包验证 |
| 真实模型/账号 | **未执行** | 合成供应商和受控回放不能证明真实 OAuth、模型目录和长执行链 |
| `npm run package:dir` | **通过（2026-11-03 复验）** | 生成未签名 `.app`；Pi Worker、Python runtime、Chromium、`extraResources` 和 Pino 生产依赖进入产物；`app.asar` 已核对包含 Pino 依赖、日志 chunk 和 Renderer 诊断构建 |
| `npm run package:smoke` | **通过（最新产物）** | 重新生成含当前修复的未签名 `.app` 后，从实际打包应用验证 Renderer、Preload、Pi Worker、Python 和 Chromium 资源 |
| `hdiutil verify` | **通过** | DMG 校验和有效；从 DMG 复制到临时目录后的应用启动 smoke 也通过 |
| 发布产物 | **未签名产物通过** | 已生成 `.app`/DMG；签名、公证、自动更新和发布 CI 未执行 |

当前最高收益的下一步不是继续更换框架，而是完成发布治理：签名/公证、自动更新、发布 CI、真实模型/账号、Windows、VoiceOver 和用户人工验收。`npm test`、真实 Electron 矩阵、打包 smoke 和人工验收是四个独立证据面；前者通过不能替代后者。

## 3. 目标与非目标

### 3.1 目标

- Renderer 全部使用 React + TypeScript，不再以命令式 DOM 作为页面主实现。
- 以 electron-vite 统一 Main、Preload、Renderer 的开发与生产构建。
- 用 Tailwind 表达布局、尺寸和状态样式，将现有 DESIGN token 映射到统一主题。
- 用 Radix/shadcn 承接确有复杂度的 Dialog、Popover、Menu、Listbox 等交互。
- 用 Zustand 和 TanStack Query 分清本地交互状态与宿主快照，不建立两份业务真相。
- 保留现有产品行为、数据、权限和进程模型，迁移前后可执行等价回归。
- 将组件、状态、IPC、Electron 和真实执行链组成分层测试体系。
- 最终具备可诊断、可打包、可签名、可验证升级的桌面交付链。

### 3.2 非目标

- 不改变首页、任务、Agent、用量的产品职责。
- 不借迁移增加任务并行、自动恢复、实时浏览器控制或新的系统权限。
- 不合并驻留 Agent 进程，不重写 Pi 适配和 Python 浏览器执行链。
- 不重命名 Task、Session、RequestId、PlanId、ExecutionId 等稳定身份。
- 不为了采用 ORM 而重写已经正确的 SQL 和数据库迁移。
- 不将 Tailwind/shadcn 默认视觉当作新设计，不重新选择已经确认的产品方向。
- 不用组件测试、截图或 Agent 自评替代真实 Electron、独立审阅与人工验收。

## 4. 技术决策

### 4.1 必须迁移的核心栈

| 决策 | 目标 | 理由 | 主要风险 |
| --- | --- | --- | --- |
| UI 框架 | React | 声明式状态、组件边界、成熟生态 | 状态重复、Effect 误用、焦点回归 |
| Renderer 语言 | TypeScript strict | 直接消费 GoalLeadApi 和共享契约 | 用断言掩盖未验证输入 |
| 构建 | electron-vite | 标准三端构建、HMR、插件与生态 | dev/prod 资源及 sandbox 差异 |
| 样式 | Tailwind + CSS 变量 | 设计约束一致，减少全局层叠 | 类名冗长、token 分叉、视觉漂移 |
| 复杂交互 | Radix UI + shadcn/ui | 复用焦点、键盘和弹层基础 | 默认样式/行为与现有契约不一致 |
| 校验 | Zod | 与现有 IPC 和持久化边界一致 | Renderer 误把类型当运行时校验 |
| 测试运行器 | Vitest | 与 TS/React/Vite 统一，适合组件和集成 | 为迁框架删除有效 node:test 覆盖 |
| 桌面 E2E | Playwright Electron | 标准用户流程与产物回归 | 版本兼容、系统能力覆盖有限 |
| 打包 | electron-builder | 安装包、签名、公证和更新生态 | 原生依赖、Python 环境和签名配置 |
| 日志 | Pino + Python JSONL | 结构化字段、脱敏和跨进程诊断 | 不能替代审计日志；统一 trace 仍可后续加强 |

依赖具体版本在实施时依据官方文档、Electron/Node 支持范围和实际锁文件确定；本方案不虚构兼容版本号。

### 4.2 配套栈及边界

**Zustand**

- 保存页面选择、当前任务、面板展开、草稿索引和纯 UI 偏好等共享状态。
- 不保存本可由任务快照派生的状态，不复制完整 WorkspaceSnapshot。
- 不以 store 更新冒充宿主写入成功；写操作仍以真实 IPC 结果为准。
- 若某状态只被单个页面使用，保留 React 局部 state，不为了统一而上全局 store。

**TanStack Query**

- 管理项目列表、WorkspaceSnapshot、TaskDetail、AgentState 和 UsageSummary。
- query key 包含所有影响结果的身份、筛选与时间区间。
- 配置 stale time、失效、重试和垃圾回收；写操作失败不得清空有效筛选或输入。
- 对未知写入结果不自动重放；需要重试的写操作先具备幂等协议。
- 轮询仅作为过渡或明确降级手段，目标更新机制见第 8 节。

**Drizzle ORM**

- 不作为本迁移的必选项。现有 SQL、事务、迁移与 Zod 已满足需求。
- 只有查询维护、类型推导和迁移工具的收益经单独评估后，才另立方案迁移。
- 即使采用，也不改用户数据语义，不在 Renderer 引入数据库依赖。

**pnpm Workspaces**

- 允许先以 pnpm 单包管理现有项目，再按真实共享边界拆包。
- 首批候选只有 `contracts` 和无 Electron 依赖的纯领域模块。
- 不为了目录与参考文档一致而拆出 `database`、`agent-runtime` 等空壳包。

### 4.3 明确保留的架构

```text
React + TypeScript Renderer
  ├─ TanStack Query：宿主快照与失效
  ├─ Zustand / 局部 state：交互与草稿
  └─ Tailwind + Radix/shadcn：呈现与交互原语
                │
                ▼ 仅使用 GoalLeadApi
Preload 白名单 → 严格 IPC / 来源与参数校验
                │
                ▼
Main → Workbench → SQLite
                  └→ PiHost → 驻留 Agent Utility Process
                                  └→ Python Worker → 独立 Chromium
```

上图是目标依赖关系。React、Query 或 Zustand 不得绕过 Preload，也不得把 SDK、数据库、Shell、CDP 或任意文件能力带入 Renderer。

## 5. 目标模块组织

当前采用单应用仓库，没有为了“目录标准”拆 Workspaces：

```text
src/
├── electron/                 # main、preload、contract 与严格 IPC
├── renderer/
│   ├── app/                  # 应用组合、Provider、导航和 Toast
│   ├── pages/                # Home、Tasks、Agents、Usage
│   ├── features/             # projects、tasks、settings 等垂直功能
│   ├── components/           # 跨功能 UI 与原生 Dialog 适配
│   ├── hooks/                # 有复用或复杂生命周期的状态逻辑
│   ├── lib/                  # GoalLeadApi 适配、格式化和纯选择逻辑
│   ├── stores/               # 少量 Zustand 共享 UI 状态
│   ├── styles/               # Tailwind 入口、B token 和复杂语义 CSS
│   ├── index.html
│   └── main.tsx
├── pi-host.ts / pi-worker.ts # 驻留 Agent 与独立 Worker 入口
├── workbench.ts              # 任务、协作、人工请求和执行生命周期
├── store.ts / *-store.ts     # SQLite 与领域存储
└── *contract.ts              # 共享类型和运行时校验
test/
├── ui/                       # Vitest + RTL 组件/交互测试
└── fixtures/                 # 真实 Electron 合成宿主矩阵
```

目录迁移不是目标本身。当前没有 `apps/desktop` 或 `packages/contracts`，也没有迁移后端文件；这减少了路径、OAuth 补丁和 Pi external dependency 的无效风险。组件按领域职责划分，不按按钮、文本、容器机械拆成大量文件。只有契约或纯领域模块出现真实共享边界时，再单独评估 Workspaces。

## 6. Renderer 详细迁移设计

### 6.0 原生 Web UI、React 与 Next.js 的选择

先澄清“web UI”这个词：在 Electron 里，React 也是 web UI；真正要比较的是“**手写 DOM 的原生 Web UI**”与“**组件化 React UI**”，不是“web”与“非 web”。

| 方案 | 适合场景 | 对本项目的判断 |
| --- | --- | --- |
| 原生 HTML/CSS/JS + 手写 DOM | 页面少、状态短、交互线性、没有大量异步分支 | 不适合；当前已有首页、任务、群聊、人工问答、方案、截图、Agent 配置、用量和认证 |
| React SPA + Vite/electron-vite | 多页面、多弹层、复杂异步状态、需要组件和测试边界 | **推荐**；与 Electron + Preload 的组合成熟，Renderer 仍运行在浏览器环境 |
| Next.js/SSR | 需要服务端渲染、Web 路由、服务端数据加载 | 不需要；Electron 的 Renderer 不应引入服务器运行时和额外部署模型 |
| Web Components/自研组件框架 | 有跨产品复用组件、团队已有体系 | 不作为首选；当前没有必须自研组件协议的理由 |

选择 React 的主要收益不是“渲染更快”，而是：

1. 把任务卡片、参与者、弹窗、设置、认证和群聊拆成有明确输入输出的组件。
2. 用 TypeScript 在消费端约束 `GoalLeadApi`，减少 IPC 字段漂移。
3. 用 Query 和局部状态把“宿主快照”“编辑草稿”“瞬时 UI”分开。
4. 用 Testing Library 覆盖表单、键盘、焦点和错误状态，而不是只能跑完整 Electron。
5. 让后续维护者使用主流生态，而不是继续维护项目特有的 DOM 更新函数。

**结论：采用 React + TypeScript SPA，不采用 Next.js/SSR；不保留原生 DOM 作为新功能主实现。**

### 6.1 API 适配层

- 在 Renderer 中声明并复用 `GoalLeadApi`，由一个入口取得 `window.goallead`。
- API 适配层只转发业务调用和转换已知错误，不重新实现 Workbench 规则。
- Preload 和 Main 的 channel、Schema、受信 frame、权限及 `BridgeResult` 保持等价。
- 若 Vite 类型声明需要全局 `Window` 扩展，声明类型必须来自实际 Preload 契约，不另写一份漂移接口。
- React 组件不得直接导入 Electron、Node.js、SQLite 或 Pi SDK。

### 6.2 状态分类

| 状态 | 唯一所有者 | 示例 | 禁止做法 |
| --- | --- | --- | --- |
| 宿主快照 | TanStack Query | 项目、任务、参与者、事件、用量 | 再复制到 Zustand 手动同步 |
| 当前视图 | 路由/页面 state | 首页、任务、Agent、用量 | 用 DOM hidden 作为业务状态 |
| 本地选择 | 页面或 Zustand | 当前项目、任务目标、选中页签 | 按数组下标绑定身份 |
| 编辑草稿 | 按对象键控的本地状态 | 新任务、群聊、介入、人工回答 | 后台刷新覆盖新编辑 |
| 请求状态 | Query/Mutation | 加载、失败、重试、提交中 | 把未知失败当作未提交 |
| 瞬态 UI | 局部组件状态 | Toast、菜单、tooltip | 无界保存敏感输入 |

每个草稿键至少包含真实对象身份；人工回答还需绑定 RequestId/版本，方案还需绑定 PlanId/revision。提交时捕获目标和草稿版本，只允许清理已经提交的同版内容。

### 6.3 异步与生命周期

- 每次读取明确 query key、对象身份与请求生命周期；迟到响应不能覆盖新筛选或新任务。
- Effect 只负责同步外部系统，不用 Effect 链推导所有渲染状态。
- 订阅、定时器、AbortController 和监听器由创建 Effect 清理。
- 页面隐藏、任务切换、详情关闭和组件卸载不得留下旧订阅。
- Mutation 成功只失效受影响查询；失败保留输入与当前视图。
- IPC 断连或响应丢失属于结果未知，除非有幂等保证，不自动重试写入。
- React Strict Mode 下重复挂载不得造成重复订阅、重复任务或重复发送。

### 6.4 路由与详情载体

当前详情使用 Dialog。React 迁移第一版应保持相同的用户可观察行为，不因引入路由自动改成独立页面。路由库也不是必需依赖：

- 四个主导航可先由明确的应用路由状态表达。
- 任务详情保持真实 modal 语义、背景不可交互、Escape 和焦点返回。
- 如果未来要求可分享深链、浏览器式后退或独立详情页，再单独评审路由与载体变化。

### 6.5 文本、Markdown 与导出

- 默认使用 React 文本转义，不为了富文本引入不受控 `dangerouslySetInnerHTML`。
- 模型回复、工具输出、项目名和外部网页文本均保持不可信。
- 若需要 Markdown/代码高亮，另定允许元素、属性、URL scheme、链接行为和净化策略。
- 导出继续使用真实 Agent 回复与 Blob；不能在迁移中把状态摘要冒充完整回复。

## 7. CSS 与组件迁移设计

### 7.0 CSS 是否可以替换

**可以，而且建议替换；但不是“把 CSS 全删掉换成 Tailwind 类名”这种一次性替换。**

对 GoalLead，推荐的目标组合是：

```text
Tailwind CSS 4
  + 现有语义 CSS 变量（颜色、间距、字阶、圆角、动效）
  + 少量全局 CSS（reset、滚动区、复杂状态、动画、可访问性兜底）
  + Radix/shadcn 组件样式
```

不建议：

- 继续维护一个不断增长、没有组件边界的单一 CSS 文件作为唯一实现方式。
- 为了 Tailwind 把所有颜色、间距和交互状态改成散落的任意值。
- 引入 CSS-in-JS、另一个组件库主题系统，或同时维护两套活动视觉 token。
- 为了“看起来更像 Tailwind”重写已经验证的复杂选择器、响应式、滚动区、长文换行和动效。

实际采用的顺序：

1. **保留视觉基线**：把 `web/style.css` 完整移动到 `src/renderer/styles/base.css`，避免迁移时同时改布局、颜色和组件行为。
2. **建立工具层**：`app.css` 引入 Tailwind theme/utilities、`base.css` 和 `@theme inline` 语义别名。
3. **逐组件迁移**：React 组件承担结构和状态，Tailwind 用于新增布局/状态样式；群聊、任务详情、截图、用量表格、响应式和动效继续使用语义 CSS。
4. **删除旧入口**：确认新入口、测试 fixture 和构建资源不再引用 `web/` 后，删除旧 HTML、JS、CSS、fixture 和 esbuild 脚本。

CSS 迁移分数 **7/10**：收益明确，但低于 Renderer 与发布链；难度中高，因为视觉漂移、焦点可见、窄窗口和长文换行很难靠“构建通过”证明。当前没有两套活动主题，`base.css` 的两组 `:root` 已合并；后续新增页面沿用该语义入口，不恢复旧 `web/`。

### 7.1 保留设计，替换表达

DESIGN.md 继续拥有产品视觉；Tailwind 只改变样式实现方式。

1. 将现有 HSL 颜色、字阶、间距、圆角和阴影映射为语义 token。
2. 保留 `primary`、`rail`、`paper`、`ink`、`muted`、`line`、`success`、`warning`、`danger` 等业务语义。
3. Tailwind 主题引用 CSS 变量，不让 Tailwind config 与 DESIGN 各维护一套不同色值。
4. 组件样式优先使用语义 token，不在页面散布未经定义的十六进制/HSL 值。
5. 保留减少动效、焦点可见、内容增长、长文换行、滚动区和 1024×720 约束。

### 7.2 哪些使用 Radix/shadcn

| 场景 | 建议 |
| --- | --- |
| 任务详情、新建任务、设置、确认对话框 | Dialog；逐项验证初始焦点、Escape、关闭和返还 |
| 项目、模型、思考等级导航选择器 | 按实际交互选择 Popover/Menu/Listbox 原语，不只换外观 |
| Toast、tooltip、折叠区 | 复用成熟原语，保留状态文本和可访问名称 |
| 普通按钮、静态卡片、表单文本 | 可使用项目轻量组件，不强制 Radix |
| 原生 select 已满足的设置/筛选 | 不必为了视觉统一改成复杂自绘控件 |
| 主布局和特殊任务区域 | Tailwind + 少量语义 CSS，不强行组件库化 |

shadcn/ui 源码纳入项目后按 GoalLead 规范维护。不得默认引入整套组件，也不因组件库演示样式改变 DESIGN。

### 7.3 样式迁移完成条件

- 旧 `web/` 入口、样式和 fixture 均已删除；当前只由 `src/renderer/styles/base.css` 与 `app.css` 提供活动样式。
- 不同时维护两套互相覆盖的按钮、卡片、Dialog 和选择器样式。
- 1500×960 与 1024×720 下完整页面无横向溢出，长文和动态内容不遮挡操作。
- 状态不只靠颜色；禁用、载入、错误、选中和焦点均有可辨文字或属性。
- 视觉对比使用同版本、同窗口、同合成数据的改前/改后证据；差异须可解释。

### 7.4 GoalLead 的具体 CSS 落点

当前 `src/renderer/styles/base.css` 不是一份可以直接机械转换的单层样式表。文件末尾还有一组 B 风格的 `:root` 覆盖值，实际视觉应以后一组为准；迁移时若只复制文件开头的 token，会直接造成颜色和层级漂移。

当前 Tailwind 主题通过 `app.css` 的 `@theme inline` 引用 CSS 变量，后一组 B token 是有效视觉源。后续可把重复 token 合并到 `base.css` 顶部，但那是独立的样式清理，不是 Renderer 迁移阻塞项。当前有效 token 为：

```css
:root {
  --ink: hsl(195 32% 15%);
  --ink-soft: hsl(193 22% 26%);
  --muted: hsl(191 12% 38%);
  --faint: hsl(190 10% 42%);
  --line: hsl(190 18% 86%);
  --line-strong: hsl(190 15% 75%);
  --paper: hsl(180 14% 96%);
  --white: hsl(0 0% 100%);
  --accent: hsl(177 85% 25%);
  --accent-hover: hsl(177 90% 19%);
  --accent-soft: hsl(169 43% 93%);
  --hover-bg: hsl(180 18% 94%);
  --success: hsl(158 55% 29%);
  --success-bg: hsl(150 40% 94%);
  --neutral-bg: hsl(180 14% 94%);
  --warning: hsl(31 78% 34%);
  --warning-bg: hsl(37 100% 94%);
  --danger: hsl(7 55% 42%);
  --error-bg: hsl(10 70% 97%);
  --rail-bg: hsl(231 43% 20%);
  --rail-text: hsl(232 28% 82%);
  --r-sm: 6px;
  --r-md: 8px;
  --r-lg: 12px;
  --shadow-pop: 0 4px 6px hsla(210, 30%, 10%, .2);
  --shadow-dialog: 0 15px 35px hsla(230, 35%, 12%, .2);
}
```

然后在 `@theme inline` 中只做语义别名，不复制色值：

```css
@theme inline {
  --color-ink: var(--ink);
  --color-ink-soft: var(--ink-soft);
  --color-muted: var(--muted);
  --color-paper: var(--paper);
  --color-line: var(--line);
  --color-accent: var(--accent);
  --color-surface: var(--white);
  --color-success: var(--success);
  --color-warning: var(--warning);
  --color-danger: var(--danger);
  --radius-control: var(--r-sm);
  --radius-card: var(--r-md);
}
```

选择器按以下优先级迁移，避免“只换类名、行为未变”的假迁移：

| 旧样式类别 | 迁移方式 | 不这样做会怎样 |
| --- | --- | --- |
| `:root` token、字体、`*` reset、滚动条、`focus-visible` | 保留为少量全局 CSS，token 去重 | 每个组件各自定义色值，主题分叉 |
| `.button`、`.text-button`、`.icon-button`、`.status-tag`、`.panel` | 抽成项目级 React 组件，Tailwind 表达状态，保留可访问名称 | 类名散落，禁用/焦点状态不一致 |
| `.project-*`、`.model-*`、`.thinking-*`、`.settings-choice-*` | 由 Popover/Listbox 组件拥有样式和键盘/焦点逻辑 | 只复制视觉，仍手写重复事件监听 |
| `#task-dialog`、`#new-task-dialog` 等原生 dialog 规则 | 由 `NativeDialog`/Radix Dialog 承接结构与焦点，CSS 只保留尺寸和布局 | 两套 modal 语义和焦点返还冲突 |
| 群聊、任务详情、截图、用量表格等复杂区域 | 先保留语义 CSS，逐步用 Tailwind 处理基础布局；不要强行一条类名化 | 长文换行、窄窗口、滚动区和内容增长容易回归 |
| `@media` 两档窗口规则 | 作为验收约束保留，先用现有 1500×960/1024×720 场景比对 | 新实现只在宽屏可用，桌面窗口缩小时遮挡操作 |
| 动画、`prefers-reduced-motion`、禁用/空/错误态 | 保留并逐项验证，不用颜色替代文字 | 可访问性和状态辨识退化 |

删除旧样式前必须做一次反向选择器审计：

1. 从迁移前的 `web/index.html`、`web/*.js`、React 源码和测试 fixture 分别检索 class/id。
2. 标记每个选择器为“已迁移、已由组件替代、无引用、历史数据专用”。
3. 先用 `rg` 确认没有活动引用，再删除对应 CSS；不要按文件大小或目录名称删除。
4. 删除后重新构建，检查 `dist/renderer/assets/*.css` 中不再包含旧文件内容，并在真实 Electron 中重新查看两档窗口。

当前 `app.css` 只引入 Tailwind 和 `src/renderer/styles/base.css`，不再存在 `web/` import。旧文件退场及 `:root` 合并已完成；未来页面的新样式继续沿用语义入口，不恢复旧实现。

**独立 CSS 审阅结论（2026-11-03）**

- **可以替换，但应替换为“Tailwind + 语义 CSS”混合栈，不是全量 Tailwind 化。** 当前 `base.css` 约 1615 行，id 选择器与 React TSX 中的 200 多个 id 基本一一对应，运行时还会拼接 `status-tag ${status}`、`task-message ${role}`、`work-event ${kind}`、`session-state ${status}` 等状态类；这些是活跃布局契约，不能按“旧 CSS”处理。
- **零风险清理候选项**：`provider-modal-hint`、`provider-disconnect-note`、`provider-flow-empty`、`spinner`（含仅被它使用的 `@keyframes spin`）、`context-empty`、`request-recommended` 在 React 源码中没有引用，可单独删除，约 15 行；本轮未做，避免把样式清理混入行为修复。
- **token 去重是唯一安全的全局样式整理**：文件开头的 hex `:root` 已被后面的 HSL `:root` 覆盖；合并时必须保留后一组 HSL 值及 `--rail-bg`、`--rail-text` 等新增变量，删错顺序会全局变色。
- **应永久保留为语义/全局 CSS**：reset、字体、滚动条、`:focus-visible`、原生 `dialog`、`::backdrop`、`:has()`、密度与减少动效属性、所有 `@media` 断点，以及 `status-tag`、`task-message`、`session-state` 等由后端枚举驱动的状态变体。Tailwind 不适合替代这些跨组件契约。
- **低风险 Tailwind 化顺序**：`usage-*`/`filter-row`/`metric` → `definition-*` → `work-row`/`task-grid`/`home-alerts`/`monitor-*` → `settings-*`/`provider-*`。每片必须用真实 Electron 在 1500×960 与 1024×720 检查，jsdom 只能断言 class，不能证明计算色值、backdrop、滚动区或响应式。

## 8. 数据更新与事件协议

### 8.1 当前阶段（轮询 + Query）

Renderer 已切换为 React，TanStack Query 接管请求、缓存和失效，但底层仍保留现有 1.5 秒轮询，尚未引入事件推送。后续事件化前必须保持：

- 页面隐藏时暂停不适用刷新。
- 窗口聚焦和可见性恢复时刷新相关数据。
- 用量页按当前筛选独立刷新，不用旧结果冒充新筛选。
- 详情读取失败保留已有快照、上次成功时间、草稿和当前页签。
- 自动刷新不抢焦点、不重建正在输入的控件、不强制滚动。

### 8.2 目标阶段

在 Renderer 等价迁移稳定后，单独增加受限事件订阅：

- Preload 暴露业务事件订阅和注销函数，不暴露任意 channel。
- Main 只向受信 mainFrame 推送该窗口允许的数据。
- 事件绑定任务/会话身份、序号和必要的快照版本。
- 窗口销毁、任务退出、组件卸载后释放订阅。
- 事件用于失效或更新 Query 缓存；丢失序号时重新读取快照，不猜测缺失事件。
- Token 流、实时日志或浏览器预览有高吞吐需求时另评 MessagePort、背压和取消。

事件化不是 React 切换的阻塞项，避免同时改变 UI 框架和全部 IPC 推送语义。

## 9. 数据、进程与安全兼容

### 9.1 用户数据

本迁移不应产生业务数据库 Schema 变更：

- 原 SQLite 路径、版本和表结构不变。
- Pi JSONL、认证配置、截图和浏览器 Profile 路径不变。
- Task、Session、RequestId、PlanId/revision、ExecutionId 不变。
- 不复制、重编号、清空或重建用户数据来证明前端迁移完成。
- 使用隔离数据库副本验证旧数据读取；不直接在真实用户 Profile 上做首轮试验。

如果 electron-vite、包管理器或打包改变应用路径，只允许调整资源定位适配，不能改变既有数据身份与归属。

### 9.2 进程与执行

- Main 继续拥有 Utility Process 创建、参数、环境与关闭。
- Workbench 继续拥有执行资格、暂停、取消、协作与人工等待。
- PiHost 继续拥有模型设置、认证、驻留进程和子进程集合。
- Python Worker 的固定安装路径、最小环境、输出上限、Profile 和进程组清理不变。
- 前端按钮状态不是权限；非法请求仍须由真实宿主拒绝。

### 9.3 Electron 安全

目标环境继续验证：

- `nodeIntegration: false`、`contextIsolation: true`、`sandbox: true`、CSP。
- 自定义 `goallead://` 协议和生产静态资源白名单。
- 禁止未授权导航和新窗口；外链仍校验 HTTPS 及业务来源。
- 开发服务器只允许明确的开发配置，不把远程页面权限带入生产。
- Vite 动态模块、source map、Worker 和资源路径不能绕过生产 CSP。
- 新依赖的预加载脚本与打包能力必须在 sandbox 的生产构建中实测。

## 10. 构建、包管理与发布

### 10.1 electron-vite 迁移

当前已按入口完成迁移，而不是只让开发服务器可运行：

1. Main：保留 ESM 目标、Electron external 和启动顺序，构建到 `dist/electron/main.mjs`。
2. Preload：生成 sandbox 可加载的 CJS 产物，`GoalLeadApi` 和 contextBridge 边界未变。
3. Pi Worker：保留独立 Utility Process 入口及 Pi 依赖加载方式。
4. Renderer：构建 React/TSX、静态资源、Tailwind 和必要资源。
5. 生产：继续使用自定义协议；`src/electron/main.ts` 只允许明确扩展名并提供 CSP、`nosniff` 和路径包含校验。
6. 旧入口：`scripts/build.mjs`、`web/` 和旧 fixture 已删除；测试不再读取旧 DOM 文件。

开发 HMR 不能代替生产构建验证。当前 `npm run build`、真实 Electron 矩阵和 `npm run package:dir` 已通过；最新未签名 `.app` 的 `npm run package:smoke` 和 DMG 启动 smoke 通过。`npm run dev` 本轮未重新执行，真实 OAuth/账号仍未验证。

### 10.2 包管理器

- 若采用 pnpm，使用仓库 `packageManager` 与 lockfile 固定版本，更新 README 和 CI。
- 核对 postinstall、OAuth 受保护补丁、Pi external dependencies 与 Python 安装流程。
- 不同时提交 npm 与 pnpm 两套活动锁文件。
- 包管理器切换不应改变依赖版本来“顺便升级”；依赖升级单独记录。

### 10.3 发布链

当前采用 electron-builder，已核对项目 Electron、macOS 和原生依赖支持：

- 生成 DMG 及所需其他目标；应用图标、签名、公证和 hardened runtime 明确配置。
- Pi SDK、Pi Worker、OAuth 页面补丁和 Python browser 环境必须存在于实际产物。
- Python 运行时不能默认假设用户机器存在仓库 `.venv`；需另行确定随包运行环境或显式安装器。
- CI 顺序：安装/锁定校验 → 类型检查 → 测试 → 构建 → 打包 → 签名/公证 → 已签名产物冒烟。
- 自动更新单独实现版本清单、签名校验、升级迁移、失败恢复和回退策略。
- 默认验证 macOS；Windows 只有实际测试通过后才声明支持。

发布工程是整体迁移的一部分，但不阻塞每个 Renderer 垂直切片独立验收。

### 10.4 发布链实现记录与剩余限制

这一节记录 2026-11-03 的实际实现结果，不能把“未签名产物可启动”读成“可公开分发”。Renderer 迁移和发布迁移是两个交付面；前者已通过自动回归，后者已完成本地产物链，签名/公证/更新和平台验收仍未完成。

**A. electron-builder 配置已落地**

- 新增 `electron-builder.yml`，输出目录为 `release/`，避免覆盖 electron-vite 的 `dist/`；`files` 只包含 `dist/**/*`，并排除 source map 和类型声明。
- `electronDist` 固定为已安装的 `node_modules/electron/dist`，避免构建机代理/下载状态改变产物；标准 `npm run package:dir` 已用该本地 Electron 分发通过。
- `asar: true`，`asarUnpack` 覆盖原生 `.node`；生产依赖由 electron-builder 自动收集，构建后的 `app.asar` 包含 `/dist/electron/main.mjs`、`preload.cjs`、`pi-worker.mjs` 和 Renderer。
- Pino 及其 `sonic-boom`、`thread-stream` 生产依赖已进入 `app.asar`；`dist/electron/chunks/logging-*.js` 同时被 Main 与 Pi Worker 引用。
- 新增 `package:prepare`、`package:dir`、`package:mac`、`package:smoke`；`package:dir` 与 `package:mac` 都明确关闭签名自动发现，用于本地未签名产物。签名发布必须另立脚本和凭证配置，不能让本机恰好存在的证书把“本地烟测包”静默变成另一类产物。
- 已生成未签名 `release/mac-arm64/GoalLead.app` 和 `release/GoalLead-0.1.0-arm64.dmg`；DMG 约 308MB，应用约 949MB。

**B. Python browser worker 已改为可移动 runtime**

- `src/electron/main.ts` 现在将开发期 `app.getAppPath()` 和打包期 `process.resourcesPath` 分开；`src/pi-session.ts` 用 venv Python 执行项目内 `browser_use_cli.py`，不再依赖 `.venv/bin/browser-use` 的绝对 shebang。
- 包装入口命名为 `browser_use_cli.py`，避免和已安装的 `browser_use` 包同名造成 shadowing；集成测试曾实际暴露这个问题，已修复。
- `scripts/prepare-package-runtime.mjs` 从 uv Python 3.12 复制 runtime、复制现有 venv、改写相对 Python 链接与 `pyvenv.cfg` 的 `home`，并执行 `import browser_use`/`browser_harness` 自检。
- venv 内所有控制台脚本的 shebang 也改写为包内相对解释器的 shell trampoline；修复前实际产物仍保留 `/Users/wangli/CodeLead/.../python` 绝对路径，换机后 `browser`、`browser-harness`、`mcp` 等入口会失效。重建产物扫描旧绝对路径为 0，并实际执行 `browser --help` 通过。
- 当前 `package:prepare` 在 Windows 上明确报错，而不是生成缺少 `python.exe`、`home` 层级错误的坏 venv；Windows 支持仍未实现。
- `extraResources` 同时复制 `work/package-runtime/python` 和 `work/package-runtime/workers/browser`；已验证 venv 的相对链接在产物内指向 `Resources/python`，且 runtime 移到其他目录后仍可 import。

**C. Chromium 已随包交付**

- `scripts/prepare-package-runtime.mjs` 从 Playwright `browsers.json` 解析 `chromium-headless-shell` 版本，复制对应 headless shell 目录到 `workers/browser/chromium/`，并保留许可证、资源和可执行权限。
- `workers/browser/launcher.py` 优先查找随包 `chrome-headless-shell`，找不到才回退开发机安装路径；当前 launcher 在打包产物内实际输出 `GOALLEAD_CDP_URL`。
- 只验证了 macOS arm64 headless shell；Windows/Linux 的包布局和平台验证仍未完成。

**D. 已执行的产物验证**

1. `npm run package:dir` 通过，生成未签名目录包；Pi Worker、Python runtime、Chromium 和 `extraResources` 均进入产物。
2. 最新产物 `npm run package:smoke` 通过：从实际打包应用启动 `goallead://app/index.html`，Preload API 可用，Pi Worker 返回模型目录，随包 Python import 与 headless shell 存在。
3. `hdiutil verify release/GoalLead-0.1.0-arm64.dmg` 通过；从 DMG 复制到临时目录后的应用再次通过 Renderer、Preload 和 Pi Worker smoke。
4. 随包 `launcher.py` 在正常桌面权限下输出 CDP 地址；这证明运行时资源和 Chromium 启动路径可用，不证明真实模型/账号或完整任务链。
5. 修复 venv shebang 后重新生成旧版 `.app`/DMG；该产物 `package:smoke` 再次通过，DMG `hdiutil verify` 校验和有效。
6. 当前修复后重新执行 `npm run package:dir`；`app.asar` 已核对包含 `pino/package.json`、`sonic-boom`、`thread-stream` 和新的 logging chunk，最新 `.app` 的 smoke 通过。

**E. 仍未完成**

- 签名、公证、hardened runtime、自动更新和发布 CI。
- 真实模型/账号、完整执行链、Windows、VoiceOver 和用户人工验收。
- DMG 首次打开的系统提示与未签名分发体验；这属于发布治理，不应从本地 smoke 通过推定。
- venv 控制台脚本已在包内可移动，但 `browser-harness` daemon/`mcp_cli` 路径尚未在干净机器上验证；打包体积也未裁剪（`site-packages` 和全平台原生 `.node` 仍有冗余）。

**可行性判断**：发布迁移收益高（发布分数 9/10），本地产物链已兑现；剩余难点是签名、公证、更新和跨平台，不是 React 代码本身。因此 M8 只能标成“本地产物部分完成”，不能标成“可公开发布”。

## 11. 测试迁移

### 11.1 原则

- 迁移时先保留旧实现的行为断言作为基线，再逐片替换为 React 可观察行为；不保留已无活动实现的 DOM 细节。
- 不重写业务逻辑作为测试 oracle，不为了 React 组件快照而删除宿主拒绝测试。
- 已有失败与 Bug 保持编号和状态，不能借测试迁移关闭。
- 旧测试已经按“原样保留、转为 Vitest、转成真实 Electron 场景、或有证据地删除”处理；后续新增场景继续遵守同一规则。

当前覆盖：

- **Vitest/RTL 38/38（5 个文件）**：应用壳、项目筛选/删除/恢复、陈旧/失败 workspace 刷新、确认与方案显式操作、storage 分键及旧键迁移、Agent 模型清空、含 `/` 模型 ID、延迟及后续刷新后的任务模型保持、设置保存、首次执行确认、任务草稿切换、空回答门禁、菜单和嵌套确认 Escape、设置滚动/快捷键、供应商错误分区、模型/思考等级键盘导航、保存失败恢复、无模型思考状态、OAuth URL 去重和 Renderer 诊断窄通道。
- **Node/Electron 270/270**：存储迁移、Workbench、IPC、安全边界、驻留进程、真实本地 browser-worker、受控 Pi 回放、Python worker 结构化日志、daemon 环境归属和 Chromium 集成。
- **真实 Electron 94 个场景**：两档窗口各 47 个，覆盖核心页面和迟到/失败/焦点/IME/用量状态。
- **Playwright 打包 smoke**：实际 `.app` 的 Renderer、Preload、Pi Worker、随包 Python import 和 headless Chromium 资源。
- **未覆盖**：VoiceOver、Windows、真实模型/账号、完整任务链、签名/公证和自动更新。

### 11.2 目标分层

| 层 | 工具 | 必须覆盖 |
| --- | --- | --- |
| 纯契约/领域 | Vitest | Zod、身份、状态计算、错误和边界 |
| 组件 | Vitest + React Testing Library | 表单、菜单、状态、键盘、焦点和草稿 |
| 数据层 | Vitest + 必要 IPC 替身 | Query key、失效、竞态、失败和未知结果 |
| SQLite/进程 | Vitest + 真实模块/进程 | 迁移、归属、取消、关闭和恢复 |
| Electron 集成 | Playwright Electron | Preload、CSP、窗口、导航和关键用户流程 |
| 系统专项 | macOS/目标平台 + 实际产物 | 权限拒绝、签名、公证、升级、崩溃与原生环境 |
| 人工验收 | 明确版本与操作脚本 | 核心任务、问答、暂停、截图、设置和完整体验 |

### 11.3 重点回归矩阵

- 首次加载、已有数据刷新、空态、错误、重试、禁用。
- 快速项目/任务切换、慢响应、乱序响应、重复响应。
- 新任务与任务内模型选择不影响全局默认。
- 新任务、群聊、介入和人工问答的草稿隔离与提交版本。
- Enter、Shift+Enter、Cmd/Ctrl+Enter、IME 组合输入。
- Dialog、菜单和选择器的 Tab、方向键、Escape、焦点返还。
- 后台刷新不抢焦点、不清空输入、不强制滚动。
- 暂停、取消、退出、删除的真实状态和焦点恢复。
- 截图归属、读取失败、长文、成果空态与回复导出。
- 设置、供应商认证、取消、手动回执、断开和错误状态。
- 用量筛选、时区边界、零/缺失/失败及删除后追溯。
- 未授权 IPC、未知字段、跨对象身份和 CSP 拒绝路径。

### 11.4 审阅后的测试缺口清单

旧 DOM 测试不是逐行搬到 Vitest 就结束；以下缺口按“是否影响当前核心行为”和“能否在 jsdom 稳定证明”区分。

| 优先级 | 缺口 | 当前处置 |
| --- | --- | --- |
| 已关闭 | 空文本/纯空白人工回答仍可提交 | 改为与旧实现相同的有效内容门禁，组件测试覆盖提交按钮禁用与解禁 |
| 已关闭 | 设置分区切换后沿用上一页滚动位置 | 切换前归零 `.settings-body.scrollTop`，组件测试覆盖 |
| 已关闭 | `⌘/Ctrl + ,` 在无弹层时打开设置 | App 级快捷键恢复，并保留“已有 Dialog 时不抢打开”的旧语义 |
| 已关闭 | 菜单 Escape 关闭整个宿主 Dialog | 菜单层阻止冒泡，新增新建任务草稿保留和设置下拉不关闭两条回归 |
| 已关闭 | 供应商认证失败同时出现在页面错误与表单内联错误 | 拆分全局/认证错误状态，表单失败只进 `#provider-auth-inline-error` |
| 已关闭 | 认证 prompt 变化后保留上一轮秘密输入 | 按 prompt 签名清空值和内联错误，并重置 select 默认项 |
| 待补 | 新任务模型/思考菜单的 ArrowUp、Home、Tab、Escape、互斥关闭和焦点返还 | 现有测试覆盖部分方向键和 Enter；补齐后再扩大回归矩阵 |
| 待补 | 新任务/项目选择器的 IME 组合态与特殊字符可访问名称 | React 自动转义降低 XSS 面，但键盘与辅助技术行为仍需断言 |
| 已关闭 | OAuth URL 只自动打开一次，轮询不重复弹窗；重试产生新 URL 时重新打开 | 按“供应商 + URL”去重，组件测试覆盖同 URL 不重复和重试新 URL |
| 待补 | 设置模型“未选择 / 原选择失效 / 单一思考等级禁用”三态 | 目前覆盖无可用模型和保存失败恢复，未覆盖全部状态组合 |
| 待补 | 供应商刷新期间焦点稳定、tooltip 完整文案和两档窗口几何 | 现有真实 Electron 场景覆盖部分 tooltip/搜索；滚动和粘性分组仍需专门场景 |
| 待补 | 已删除任务的用量行不出现失效详情入口 | 需要构造 `available:false` 并断言无链接 |
| 待补 | `<dialog>` 关闭后立即重开的真实焦点时序 | 代码已加 open 状态守卫；jsdom 不模拟 Chromium 的原生焦点语义，需真实 Electron/VoiceOver |
| 待补 | Windows/签名产物、真实 OAuth、完整任务执行链 | 不属于测试 runner 缺口，必须用平台、真实账号或干净机器单独验收 |

## 12. 分阶段迁移路线

每个阶段都形成可运行、可回退、可独立验收的版本。实际执行时拆入 todo，不用本文件的章节代替任务状态。

### 12.0 文件级落点

| 区域 | 迁移前文件 | 当前落点 | 必须保持 |
| --- | --- | --- | --- |
| Main | `src/electron/main.ts` | 保持宿主职责，已适配 electron-vite 产物与静态资源 | 窗口、IPC、协议、CSP、进程生命周期 |
| Preload | `src/electron/preload.ts` | 不动业务 API，验证 CJS 产物可加载 | `GoalLeadApi`、白名单、受信 frame |
| Pi Worker | `src/pi-worker.ts` | electron-vite 独立入口 | 环境、参数、输出上限、退出/崩溃路径 |
| Renderer 入口 | `web/index.html` | `src/renderer/index.html` + `main.tsx` | 页面、键盘、焦点、IME、两档窗口 |
| 应用壳 | `web/task-workspace.js` 的导航/头栏 | `src/renderer/app/` + `features/projects/` | 四页导航、项目选择、新建任务、设置入口 |
| 首页 | `web/task-workspace.js` 的 `renderHome` | `src/renderer/pages/HomePage.tsx` + `features/tasks/TaskCards.tsx` | 待处理、异常、运行中分类 |
| 任务 | `web/task-workspace.js` 的 `renderTasks` | `src/renderer/pages/TasksPage.tsx` + `features/tasks/` | 活跃/历史、卡片打开详情 |
| Agent | `web/task-workspace.js` 的 `renderAgents`/`editDefinition` | `src/renderer/pages/AgentsPage.tsx` | 配置、模型、工具、Skills、归档 |
| 用量 | `web/task-workspace.js` 的 `renderUsage` | `src/renderer/pages/UsagePage.tsx` | 筛选、时区、失败、删除后追溯 |
| 新任务 | `#new-task-dialog` / `#chat-form` | `features/tasks/NewTaskDialog.tsx` | 项目、模型、思考等级、首次确认、未知结果不重试 |
| 任务详情 | `web/task-detail.js` | `features/tasks/TaskDetailDialog.tsx` | 群聊、草稿、定向发送、待办、方案、暂停/介入/退出/删除、截图、导出 |
| 设置 | `web/settings.js`、`web/provider-list.js` | `features/settings/SettingsDialog.tsx` | 通用、外观、供应商、OAuth、API Key、取消、断开 |
| 样式 | `web/style.css` | `src/renderer/styles/base.css` + `app.css` + Tailwind token | 视觉方向、状态文字、焦点、窄窗口 |
| 构建 | `scripts/build.mjs` | `electron.vite.config.ts` | 四入口、OAuth 页面、静态资源、生产协议 |
| 测试 | `test/*.test.js` + `test/fixtures/*` | Vitest/RTL + node:test + React Electron fixture | 真实宿主、SQLite、进程、敏感边界断言 |

### 12.0.1 实施顺序（只考虑收益与可行性）

1. **工程骨架**：已完成 electron-vite、React、TypeScript、Tailwind 和 Provider。
2. **设置与供应商**：已完成 Dialog、焦点、异步认证、取消/断开和失败恢复。
3. **首页与任务列表**：已完成 Query 快照、项目筛选、轮询、任务身份和迟到刷新。
4. **新建任务**：已完成本次模型不回写默认、首次执行确认、未知写入结果不重放。
5. **任务详情**：已完成群聊、人工交互、草稿隔离、暂停/介入、截图和删除/退出。
6. **Agent 与用量**：已完成配置、Skills、筛选、时区和失败恢复。
7. **测试迁移**：已完成 Vitest/RTL、node:test 保留、真实 Electron 94 场景和 Playwright 打包 smoke；完整 Electron E2E 仍可后置。
8. **旧入口清理**：已完成 `web/`、旧 fixture、旧 CSS 和 `scripts/build.mjs` 删除。
9. **日志**：Main/Pi Worker Pino、Python worker 结构化日志、IPC requestId 与 Renderer 错误事件已落地；事件化仍后置。
10. **打包与发布**：**本地产物链已完成**；electron-builder、Python runtime、Chromium、目录包、DMG 和安装后 smoke 已通过。签名/公证、自动更新和发布 CI 未完成。
11. **人工与平台验收**：未完成；真实模型/账号、完整任务链、VoiceOver、Windows 和用户验收必须在发布前后单独记录。

阶段状态：

| 阶段 | 状态 | 说明 |
| --- | --- | --- |
| M0 决策与行为基线 | **已落地** | 保留宿主、数据、安全边界；产品方向和范围未同步 redesign |
| M1 工程骨架 | **已落地** | electron-vite 四入口、React Provider、CSP/Preload/Worker 构建可用 |
| M2 设置与供应商 | **已落地** | Dialog/焦点/认证/失败恢复有组件和真实 Electron 回归 |
| M3 首页与任务档案 | **已落地** | Query、项目筛选、轮询、卡片身份与两档窗口通过 |
| M4 新建任务与 Agent | **已落地** | 本次模型不回写默认、首次确认、草稿和权限披露通过 |
| M5 任务详情与人工交互 | **已落地** | 群聊、待办、方案、暂停/介入、截图、导出和迟到响应已回归 |
| M6 用量与旧 Renderer 清理 | **已落地** | 用量页完成；旧 `web/`、旧 CSS/fixture 和 esbuild 脚本删除 |
| M7 事件化与结构化日志 | **部分完成** | Main/Pi Worker/Python Worker 结构化日志、IPC requestId、脱敏与 Renderer 错误事件已落地；轮询和事件订阅仍未开始 |
| M8 打包发布与整体验收 | **部分完成** | 未签名 `.app`/DMG、Python/Chromium 随包和安装后 smoke 通过；签名、公证、更新、Windows、真实账号和人工验收未覆盖 |

### M0：确认决策与冻结行为基线

**交付物**

- 用户确认核心技术栈、保留边界和默认打包器。
- 记录实施时 HEAD、未提交差异和现有测试/真实运行缺口。
- 建立页面、状态、键盘、焦点、草稿、IPC 和构建资源清单。
- 确定新旧 Renderer 共存与回退方式。

**通过条件**

- 没有“迁移顺便 redesign/改并发/改数据库”的隐含范围。
- 当前有效测试能区分产品行为与旧 DOM 实现细节。
- 用户明确批准本方案或修订后的关键取舍。

### M1：主流工程骨架与最小 React 页面

**交付物**

- electron-vite、React、TypeScript、Tailwind 和基础 Provider。
- 保留 Main/Preload/Pi Worker 行为的生产构建。
- 一个只读、低耦合页面或应用壳，使用真实 GoalLeadApi 类型。
- 新旧 Renderer 可明确切换，默认不删除旧入口。

**验证重点**

- dev、build、真实 Electron 启动、CSP、preload 和 Worker 加载。
- React Strict Mode 不产生重复写入或泄漏订阅。
- 不改动用户数据库和真实账户。

**难度**：高。构建、协议、sandbox 和资源加载必须同时成立。

### M2：供应商设置垂直切片

**交付物**

- 设置 Dialog、通用设置、供应商目录与详情迁入 React。
- 模型选择、OAuth/API Key、手动回执、取消和断开保持等价。
- Radix/shadcn 承接适用的 Dialog/Popover；DESIGN token 完成首轮映射。

**验证重点**

- 供应商加载/空/错/禁用、认证迟到响应和手动输入秘密不进入日志。
- 打开/关闭焦点、Escape、键盘选择、后台刷新与旧窗口状态。
- 不调用真实账号作为默认回归。

**难度**：高。该切片故意提前暴露弹窗、异步和认证风险。

### M3：首页、项目导航与任务档案

**交付物**

- 首页 B、项目筛选、任务分组和任务卡片迁移。
- TanStack Query 管理 WorkspaceSnapshot 与项目列表。
- 保持运行监视与任务档案的不同信息密度。

**验证重点**

- 项目筛选、运行/待办/异常分类、历史成果、空态和长文。
- 1500×960 与 1024×720，刷新不抢焦点。

**难度**：中高。主要风险是轮询与身份归属。

### M4：新建任务与 Agent 配置

**交付物**

- 新任务、项目选择、模型/思考等级、首次执行确认迁移。
- Agent 定义、模型、工具权限、Skills 和归档迁移。
- Zustand 或局部状态只拥有草稿与选择，不替代宿主配置。

**验证重点**

- 本次任务模型不回写全局默认。
- 忙时可编辑、由用户主动提交；重复点击不重复创建。
- 未确认本地执行权限不得创建/执行首任务。

**难度**：高。涉及写操作未知结果、草稿和权限披露。

### M5：任务详情、群聊与人工交互

**交付物**

- 参与者、当前状态、成果、事件、截图、群聊、待办、方案和介入迁移。
- 暂停、取消、退出、删除及回复导出保持原语义。
- 按 RequestId/PlanId/revision 管理动态回答和草稿。

**验证重点**

- 持续澄清、部分回答、方案确认/拒绝、迟到响应与读取失败。
- 暂停实际停止后才介入；关闭详情不取消执行。
- 键盘、IME、焦点、滚动、长文、截图和窄窗口。

**难度**：很高。这是行为最密集、回归风险最高的切片，必须独立审阅。

### M6：用量、剩余设置与旧 Renderer 清理

**交付物**

- 用量筛选、汇总/明细、错误和删除后追溯迁移。
- 所有页面已使用新入口；旧 DOM、CSS、fixture 和构建复制清单完成引用核对。
- 删除已证明无调用者的旧 Renderer，不删除用户数据。

**验证重点**

- 日期/时区、筛选版本、零/缺失/失败、用量去重语义。
- 全仓无仍被引用的旧 HTML/JS/CSS 和双套活动实现。

**难度**：中高。主要风险是筛选竞态和误删共享资源。

### M7：事件化、日志与统一测试链

**交付物**

- 受限事件订阅替代不适用的全量轮询。
- 最小结构化日志与关联 ID，脱敏并可诊断跨进程失败（Main/Pi Worker/Python Worker 与 Renderer 错误事件已完成）。
- Vitest/Playwright 覆盖已迁移，旧 node:test 仅在有明确理由时保留。

**验证重点**

- 事件重复、丢失、乱序、取消、窗口关闭和快照补读。
- 日志不含凭证、完整私有内容或任意环境变量。
- 不用订阅框架变更放松 Main 来源校验。

**难度**：高。该阶段改变跨进程更新协议，必须独立验证。

### M8：打包、发布与整体验收

**交付物**

- electron-builder 未签名产物、DMG 和安装后 smoke（已完成）。
- macOS 签名/公证、自动更新和发布 CI（未完成）。
- Python browser 环境的随包交付与缺环境恢复（macOS 已完成，Windows 未验证）。
- 同一最终版本的自动检查、独立审阅和人工验收步骤。

**验证重点**

- 全新安装、升级、重开、权限拒绝、取消、崩溃和资源清理。
- 生产包不包含开发服务器依赖、秘密或不必要的敏感能力。
- Windows、VoiceOver、真实账户等只有实际执行后才标记覆盖。

**难度**：很高。Python 环境、原生依赖、签名和更新不是前端构建通过可以证明的。

## 13. 回退与共存策略

### 13.1 当前回退方式

- Renderer 迁移阶段已结束，旧 `web/` 不再作为生产回退入口；代码回退使用版本控制中的迁移前提交，不能复活并行旧入口。
- 回退只切换 Renderer 实现，不回滚数据库、不改变任务身份、不停止或重放用户任务。
- 新旧 UI 都读取同一宿主契约，不维护平行 Workbench 或 Mock 业务服务作为生产回退。
- 发生回归时记录版本、页面、状态和数据边界；不得通过删除失败场景恢复绿色。

### 13.2 旧入口删除结果

- 所有产品页面与状态已迁移。
- 构建资源、测试 fixture 和活动文档入口已切换；旧代码仅保留在 Git 历史。
- 自动回归和真实 Electron 矩阵已通过；三份独立审阅已完成，P0/P1 已处置；用户人工验收仍需按范围记录。
- 删除仅限代码和资源，没有删除数据库、历史会话、截图或 Profile。

### 13.3 发布回退

应用发布回退与代码回退不同：若新版本已经写入新数据，不得只换回旧二进制假定安全。当前迁移原则上不写新业务 Schema；若后续阶段需要协议或存储升级，必须另写备份、兼容与回退方案。

## 14. 整体验收标准

### 14.1 技术完成

- [x] Renderer 使用 React + TypeScript，无活动中的旧 DOM 页面实现。
- [x] electron-vite 的 Main、Preload、Renderer、Pi Worker 正式构建可产出。
- [x] Tailwind 与现有 DESIGN token 通过 `@theme inline` 关联，无第二套活动主题；两份 `:root` 已去重。
- [x] Query/Zustand 状态职责明确，宿主快照未复制进全局 store。
- [x] 现有 GoalLeadApi、严格 IPC、安全和宿主权限测试保持有效。
- [x] SQLite、会话文件、截图、配置和进程身份未被迁移改写。
- [x] Vitest/RTL、node:test、真实进程和真实 Electron 的当前适用检查通过。
- [x] Main/Pi Worker/Python Worker 结构化日志、IPC requestId、耗时/错误码、Renderer 错误事件和敏感字段脱敏已落地。
- [x] 未签名 `.app`/DMG 可生成；最新产物 `package:smoke` 验证 Renderer、Preload、Pi Worker、Python 和 Chromium 资源。
- [x] 当前最新产物 `package:smoke` 在正常桌面权限下复验通过。
- [ ] Radix/原生 Dialog 的完整键盘、焦点、IME 与 VoiceOver 在全部页面人工验证。
- [ ] Playwright Electron 或等价正式产物 E2E 接管。
- [ ] 打包产物完成安装、启动、签名、公证及适用升级验证。
- [x] Python Worker 的结构化日志字段、session/executionId 与耗时已落地并有回归。

### 14.2 独立审阅

本轮已完成三份干净上下文审阅，均基于 `2f77e8d` 加当前未提交迁移差异；发现按当前磁盘内容复验。

| 审阅面 | 覆盖范围 | 已处置发现 | 仍未覆盖/保留项 |
| --- | --- | --- | --- |
| Renderer 行为与状态 | 全部 `src/renderer`、Preload 消费面、Vitest 与真实 Electron fixture | 菜单 Escape 冒泡误关新建任务/设置弹窗；陈旧 `aria-activedescendant`；Dialog 关闭后跨周期焦点恢复 | 同会话多 pending 的冲突断言被复核为 key 已含 RequestId/PlanId/revision，未按误报修改；工作区错误同时 Toast + 内联 `alert` 的重复播报仍在，属可访问性打磨 |
| 测试缺口 | 旧测试到 React/Vitest/Electron 的逐项映射 | 空回答门禁、设置分区滚动、标准快捷键、供应商错误分区与 prompt 清空、Escape 菜单隔离、OAuth URL 去重、模型菜单 `Shift+Tab` 已补组件测试；workspace-only 失败文案补到真实 Electron 场景 | 新任务菜单的完整方向键/Home/End/Tab、IME 组合态；设置模型未选/失效/单等级；供应商刷新焦点与几何；长项目名和已删除任务用量入口等仍需后续测试增量 |
| 发布链与运行时 | electron-builder、Python runtime、Chromium、asar、签名、CSP/Preload | venv 控制台脚本绝对 shebang；`package:mac` 可能自动发现本机签名身份；Windows 分支会生成坏 venv | 签名/公证/hardened runtime、自动更新、干净机器 Gatekeeper、干净环境 `browser-harness` daemon、打包体积裁剪仍未完成；Windows 现在明确拒绝而非宣称支持 |

审阅结论直接影响实现，而不是只形成报告：P0/P1 问题均已有代码修复和回归证据；无法在 jsdom 证明的 `<dialog>` 真实焦点时序、VoiceOver、Windows、Gatekeeper 和真实账号链仍列为未验证。自动测试通过、三份审阅通过和用户人工验收仍是三个独立证据面。

### 14.3 人工验收

沿用 [人工参与与验收](human-acceptance.md) 的隔离环境和核心流程，至少覆盖：

1. 新建任务、模型选择、首次权限披露。
2. 首页监视、项目筛选、任务档案与详情。
3. 持续澄清、部分回答、方案确认/拒绝。
4. 暂停、调整并继续、取消、退出和删除。
5. 群聊、成果、真实截图和回复导出。
6. Agent 配置、Skills、用量和供应商设置。
7. 键盘、IME、焦点、长文、1500×960 与 1024×720。
8. 旧数据副本打开、重开及不自动执行。

自动测试通过、Agent 审阅通过或截图存在都不等于人工通过。用户明确反馈前保持“待验收”。

当前 94 个真实 Electron 场景是自动行为证据，不是用户人工验收；人工验收必须使用隔离数据和明确版本重新执行。

## 15. 风险与控制

| 风险 | 影响 | 控制 |
| --- | --- | --- |
| 一次性重写掩盖行为回归 | 核心任务和问答不可用 | 垂直切片、共存、行为基线、逐片审阅 |
| React 状态重复 | 新旧快照互相覆盖 | Query 唯一拥有宿主快照，派生状态不另存 |
| Effect/订阅泄漏 | 重复事件、错误更新和资源占用 | Strict Mode、清理函数、事件身份与序号 |
| 焦点/键盘退化 | 无法完成核心操作 | Radix 原语 + 实际 Electron 键盘/VoiceOver 验证 |
| Tailwind 视觉漂移 | 已确认设计被改变 | DESIGN token 单一来源、同条件前后对比 |
| 组件库权限扩张 | 不安全富文本或外链 | 保持 CSP、转义、URL/IPC 校验 |
| 构建只在 dev 可用 | 生产白屏或 Preload 失败 | 每片验证正式构建和真实 Electron |
| 包管理器破坏 OAuth 补丁 | 供应商认证回归 | 固定补丁守卫、核对 Pi 路径与 SHA-256 |
| Python 环境未随包交付 | 安装后 browser_exec 不可用 | 明确打包/安装方案，实际 DMG 验证 |
| venv 脚本 shebang 指向构建机 | 换机后 CLI/daemon 入口失效 | 复制后统一改写为包内相对解释器，扫描旧绝对路径并实跑入口 |
| 本机证书意外进入本地烟测包 | 产物类型、耗时和分发预期不一致 | `package:dir`/`package:mac` 显式关闭签名自动发现；签名发布另立脚本 |
| 测试迁移降低门槛 | 旧缺陷重新出现 | 测试映射、保留安全断言、独立审阅 |
| 把历史证据当新证据 | 错误宣布完成 | 最终同一快照重新验证，人工结果单列 |

## 16. 实施时需要同步的文档

本轮已同步或需要继续保持一致的入口：

- `docs/architecture.md`：已更新 Renderer、构建和旧入口退场描述。
- `docs/frontend-guidelines.md`：已改为 React/TypeScript、Query、Zustand、组件和异步状态边界。
- `DESIGN.md`：已更新实现载体和样式路径，B·运行监视台仍是视觉来源。
- `PRODUCT.md`：已移除旧 `web/` 源码路径，改为 React/TypeScript。
- `docs/group-workspace-spec.md`：已移除原生 HTML/CSS/JS 与“不引入前端框架”的旧技术约束。
- `README.md`：已补充 React 测试、构建、正式产物和打包 smoke 说明。
- `tasks/todo.md`、`tasks/handoff.md`：已追加本轮迁移状态、产物命令和证据入口。
- `docs/requirements.md`、`docs/human-acceptance.md`：发布/人工验收入口仍需按最终版本补充，不在本迁移快照中虚构通过状态。
- 根/目录 `AGENTS.md`：未因迁移改变协作边界；仅按实际入口更新必要路由。

发布链已确定使用 electron-builder；签名、公证和自动更新策略仍待确认。决策与备选已记录在 [ADR-0005](adr/0005-renderer-stack-migration.md)。

## 17. 待用户确认的关键取舍

以下不是实现者可以默默决定的细节：

> 当前工作区已有完整的 Renderer/工程栈迁移改动，并已通过自动回归、真实 Electron 矩阵和三份独立审阅；这些改动仍属于待用户确认的工作区状态，不能把“可构建/可测试/已审阅”当作“已发布”或“已人工验收”。

1. 是否接受当前 React + electron-vite + Tailwind 混合方案作为正式 Renderer 基线。
2. 是否接受“保留现有产品行为和数据，不做同步 redesign”的边界。
3. electron-builder 已作为当前发布方向；是否接受未签名本地产物与后续签名/公证策略。
4. 是否将 pnpm 作为包管理器；Workspaces 是否仍按真实拆包需求后置。
5. 是否接受当前日志边界（Main/Pi Worker/Python Worker 与 Renderer 错误事件已接入；事件订阅后置）。
6. 人工验收覆盖哪些平台/状态，以及 Windows、VoiceOver、真实模型/账号和发布包何时纳入。

Drizzle、Swift Sidecar、实时浏览器预览和 Agent 进程合并不属于本次默认迁移决定。

## 18. 最终判断

迁移的长期收益已经兑现到本地工程链：Renderer 已使用主流组件和类型系统，复杂 UI 状态有了 Query/Zustand 边界，旧 DOM 和自定义构建退场，组件/真实 Electron 回归比迁移前更细，未签名 `.app`/DMG 和打包 smoke 也已跑通。迁移价值来自这些实际收益，不来自技术名词数量。

最合理的路线是**保留成熟的宿主与执行架构，用 React/electron-vite 完成 Renderer 和工程栈替换，用 electron-builder 完成本地产物链，用 Pino 与 Python 结构化日志完成 Main/Pi Worker/Python Worker/Renderer 错误诊断，再把签名/公证/更新和事件化作为独立工程推进**。任何阶段都不能以框架迁移为由降低数据、权限、可访问性、真实运行或人工验收标准。

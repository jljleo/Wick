# CodeLead 产品约定

<!-- impeccable:product-schema 1 -->

## Platform

Electron 桌面应用。Renderer 使用 React 19、TypeScript、electron-vite、Tailwind 与语义 CSS；宿主持久化使用 SQLite，推理与工具调用由 Pi Agent 驱动，本地浏览器通过 Browser Use CLI 与独立 Chromium Profile 执行。

## Users

个人用户需要在本地发起一组网页任务，观察 Browser Agent 的执行过程，在关键决定上补充信息或确认方案，并随时暂停、取消、继续、归档、取消归档或删除任务。首版面向公开页面与专门准备的测试页面。

## Product Purpose

CodeLead 首版定位为**可监督的 Browser Agent 工作台**：

`创建任务 → Browser Agent 执行 → 用户监督与介入 → 完成或继续 → 归档/取消归档/删除`

产品价值是让用户用自然语言完成网页工作，同时看清真实状态、保留上下文、处理人工待办并安全管理任务。它不是通用 Agent 平台、领域 Agent 市场、项目管理系统或多 Agent 编排器。

## Operating Context

- 用户只创建工作对象 `Task`。每个 Task 原子创建一个固定内置的 `Browser Agent` Session，不选择项目、目录、Agent 模板或角色。
- 左侧导航直接提供新建任务、搜索、状态筛选、当前/活跃/历史任务、已归档任务以及用量/设置入口。打开应用直接进入有效 Task Space；导航恢复不等于恢复执行。
- Task Space 保留统一任务空间的卡片容器。首版按构造只显示一张 Browser Agent 卡片；未来如有新的有效产品理由，可沿 `Task → Session → Run` 身份增加参与者，而不是现在预建模板或项目。
- 任务级对话、计划、人工请求、事件、截图、用量和生命周期都按 `taskId`、`sessionId`、`runId` 或事件身份归属。不同 Task 的上下文、草稿、截图和审批不得混用。
- 模型和 Thinking 可在创建任务时选择；没有选择时使用全局默认。选择只影响新任务，并写入 Browser Agent 创建快照。
- 浏览器画面首版使用已登记的真实静态截图。实时只读预览、人工浏览器接管、Computer Use 和多 Agent 并发不在当前范围。

## Capabilities and Constraints

稳定要求由 [requirements](docs/requirements.md) 管理，当前身份与协议由 [任务工作区规格](docs/group-workspace-spec.md) 维护，模块边界由 [architecture](docs/architecture.md) 维护，当前进度和证据只维护在 [todo](tasks/todo.md) 与 [validation](docs/validation.md)。

- Browser Agent 的工具固定为 `browser_exec`、`submit_plan`、`request_user_input`、`load_skill`。不装配 repository、shell 专用工具、直接文件 API 或自动委派；`browser_exec` 本身仍是完整 Python 执行入口。
- `browser_exec` 执行完整 Python，拥有当前 OS 用户的文件、网络和进程权限，**不是沙箱**。独立 Chromium Profile 与最小环境不等于系统级隔离；真实账号、敏感提交、私有网络及附加文件访问范围或系统级隔离承诺须另行设计并授权。
- 任务支持新建、发送、回答人工请求、确认或拒绝方案、暂停并介入、取消、退出进程、重命名、归档、取消归档和确认删除。
- 活动任务或有未处理待办的任务可以归档。确认后先取消当前执行与待办、等待关联进程停止；只有停止成功才写入归档状态。停止失败时任务保持未归档并显示错误。
- 取消归档只恢复任务入口，不自动执行、恢复旧进程或重放消息/审批。删除活动任务同样先停止并确认进程退出，再删除本地任务记录；已发生用量按快照保留。
- 任务数据库当前 schema v8 不包含项目、Agent Definition、Manager、委派或旧项目表。现有开发任务使用假数据；没有旧任务迁移要求，开发库可在确认后重建。
- 模型、Thinking、供应商配置、`data/pi/settings.json`、`data/pi/auth.json` 与认证状态独立于任务数据库，不能随任务库重建或任务删除而删除。
- 首版不包含项目/任务分组、用户管理 Agent 模板、领域 Agent、Manager、自动委派、多 Agent 并发、Computer Use、实时浏览器预览或人工接管。

## Product Principles

- 先跑通一条真实的 Browser Agent 主路线，再根据使用证据决定是否扩展。扩展必须增加真实价值，不能靠预建通用平台结构。
- Task 是用户身份，Session 是执行身份，Run 是可追溯的单次执行记录；三者保留分离，未来功能沿现有身份生长。
- 项目和任务分组如果未来重新出现，应作为不参与现有身份校验的可选元数据，不要求今天先建项目表。
- 页面、用量和错误必须来自真实数据。静态截图不能伪装成实时画面，`completed` 不能冒充独立业务验证，自动测试不能冒充用户验收。
- 所有可能产生副作用的未知结果都不自动重放。草稿按 Task 与请求隔离，旧响应和迟到事件不能复活已取消、已归档或已删除的对象。
- 用户已明确的信息不重复询问；需要补充信息时优先使用结构化问题、选项与方案确认。

## Evidence and Documentation

- 产品决定：[ADR-0008](docs/adr/0008-supervised-browser-workbench.md) 取代 ADR-0006 中关于项目、Agent Definition 和首版多 Agent 的条款；ADR-0007 的任务空间优先导航继续有效。
- 行为规格：[Browser Agent 首版规格](docs/browser-task-first-spec.md)。
- 当前实现：[架构](docs/architecture.md)、[数据字典](docs/data-dictionary.md)、[Pi Browser Runtime](docs/pi-browser-runtime-spec.md)。
- 证据：[validation](docs/validation.md)；当前状态：[todo](tasks/todo.md)；人工验收：[human acceptance](docs/human-acceptance.md)。
- 视觉方向：[DESIGN](DESIGN.md)。历史原型和 ADR 只用于追溯，不作为当前功能清单。

## Accessibility & Inclusion

中文界面，状态不只依赖颜色。所有操作保留可访问名称、键盘焦点、Escape 路径与稳定草稿；文本框没有拖拽手柄，在内容增长后有界滚动。完整页面与受影响状态须在实际 Electron 中检查 1500×960、1024×720、390×844 与 390×610；VoiceOver、Windows 与打包发布仍按实际覆盖范围单独记录。

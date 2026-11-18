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

## 日常 Chrome 演进目标

[REQ-030](docs/requirements.md#req-030) 正式记录下一阶段目标，**尚未实现或运行，不是已支持声明**。下文既有首版技术与当前范围继续描述现状；本节只替代新模式的对应目标。

- 用户手动运行并授权日常 Chrome。可明确交付已有标签页，也可只输入目标，由 Agent 创建后台任务页从零完成。标签清单展示不授予全部标签正文读取或控制权；共享登录环境不承诺任务间 Cookie 隔离。
- 任务开始、执行、停止、暂停、重连、恢复不得启动、弹出或激活 Chrome；不可用时保留任务等用户手动连接及明确继续。完成、停止、取消、归档、删除与应用退出保留用户 Chrome 和页面。
- Agent 负责规划、观察、行动、验证与有限纠错；日常 Chrome 动作统一经过宿主受控接口，消除任意 Python 旁路。旧完整 Python 路径仍须准确披露；不能仅靠固定工具名宣称收权完成。
- 应用内实时画面只读，人工在真实 Chrome 处理。分别显示停止、业务结果、画面与操作资格；行动记录解释实际行动、依据、结果及错误。连续帧/录像不保存，只保留四类关键截图，已识别敏感阶段采集前抑制；归档保留，删除仅清所属资源，清理失败可查。
- 模型与浏览器共享 Task 累计活动预算；真正静默等待暂停计量，继续/重连不补满，同一步最多自动恢复两次。明确追加只改额度；人工交接停止确认后结束原自动 Run，明确继续在原 Task/Session 创建关联新 Run，先重新观察再规划，未知动作不重放。
- 保持单 Task、单 Browser Agent、全局执行互斥；不扩到多品牌、多 Agent、并发、远程浏览器或 Computer Use。先当前平台单个明确授权配置受控验证，再确定支持矩阵。

目标契约分别由 [Chrome 接入](docs/chrome-access-spec.md)、[任务执行](docs/task-execution-spec.md)、[任务监督](docs/task-supervision-spec.md)、[人工恢复](docs/human-resume-spec.md)拥有；[数据字典](docs/data-dictionary.md#req-030-目标持久化契约尚未迁移)维护拟新增持久化关系，[状态方案](docs/design/browser-supervision-states.md)细化呈现，[六关口](docs/browser-supervision-validation-plan.md)规定取得证据的方法。当前仅文档授权；不迁移真实数据或清理资源，保留现有任务、证据、模型、Thinking、供应商及认证配置。

## Capabilities and Constraints

稳定要求由 [requirements](docs/requirements.md) 管理，当前身份与协议由 [任务工作区规格](docs/group-workspace-spec.md) 维护，模块边界由 [architecture](docs/architecture.md) 维护，当前进度和证据只维护在 [todo](tasks/todo.md) 与 [validation](docs/validation.md)。

- Browser Agent 的工具固定为 `browser_exec`、`submit_plan`、`request_user_input`、`load_skill`。不装配 repository、shell 专用工具、直接文件 API 或自动委派；`browser_exec` 本身仍是完整 Python 执行入口。
- `browser_exec` 执行完整 Python，拥有当前 OS 用户的文件、网络和进程权限，**不是沙箱**。独立 Chromium Profile 与最小环境不等于系统级隔离；真实账号、敏感提交、私有网络及附加文件访问范围或系统级隔离承诺须另行设计并授权。
- 任务支持新建、发送、回答人工请求、确认或拒绝方案、暂停并介入、取消、退出进程、重命名、归档、取消归档和确认删除。
- 活动任务或有未处理待办的任务可以归档。确认后先取消当前执行与待办、等待关联进程停止；只有停止成功才写入归档状态。停止失败时任务保持未归档并显示错误。
- 取消归档只恢复任务入口，不自动执行、恢复旧进程或重放消息/审批。删除活动任务同样先停止并确认进程退出，再删除本地任务记录；已发生用量按快照保留。
- 任务数据库不包含项目、Agent Definition、Manager、委派或旧项目表，实际版本由[数据字典](docs/data-dictionary.md)维护。首版原批准阶段使用开发假数据、没有旧项目任务迁移义务；该历史说明不授权当前重建或删除。REQ-030 的增量迁移保留现有身份、数据和证据，未知历史不当零。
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

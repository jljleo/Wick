# GoalLead 产品约定

<!-- impeccable:product-schema 1 -->

## Platform

web

Electron 桌面应用，Renderer 使用 React 19 + TypeScript + electron-vite + Tailwind/语义 CSS，保留 SQLite、Pi 与系统字体。

## Users

个人用户，需要发起任务、观察执行、补充要求、处理人工决定并追溯成果与用量。浏览器任务先以公开页面或专门准备的测试页面为边界。

## Product Purpose

把一次工作的对话、要求、方案、执行过程与结果组织在同一任务中，让用户看清进展、及时干预并找到交付物。

## Operating Context

产品方向：**任务空间优先的统一任务空间**（[ADR-0007](docs/adr/0007-task-space-first-navigation.md) / [方案](docs/unified-task-space-plan.md)）。原独立首页/任务页和独立「全部工作」页面均属于历史，只在 [ADR-0004](docs/adr/0004-direction-b-live-operations.md) 等历史文档中追溯。

- 应用直接进入当前有效 Task 的 Task Space；左侧导航整合新建任务、任务搜索、项目/状态筛选与当前/活跃/历史 Task，不再设置独立的「全部工作」中间页。设置与用量保持次级入口。
- 启动和任务切换只恢复导航选中状态，不自动启动、恢复或重试 Agent。无有效 Task 时显示新建任务空状态；删除或不可访问的任务安全回退。
- 一项任务拥有一套任务级对话、审批及成果，但可以拥有多个 Browser Agent 卡片；聚焦是卡片操作，不要求 Grid/Canvas/Focus 三选一。
- 通用Agent直接执行简单任务；需要协调时才引入Manager，不强制经过管理中转。
- Research、Review等领域Agent配置可跨任务复用，含职责、模型、固定工具权限和skills；任务参与会话与配置分离。
- 同任务继续原会话，不同任务上下文独立。关键交接、结论和请求标明来源，可定向询问当前任务参与者；长期领域知识显式管理，不默认混用任务历史。
- 用量来自真实SDK会话记录，可追溯日期、项目、任务、Agent配置与模型；未采集明确标注，金额不冒充供应商账单。

## Capabilities and Constraints

需求及验收由 [requirements](docs/requirements.md) 管理，运行协议由 [工作区规格](docs/group-workspace-spec.md) 管理，现有模块及技术边界由 [架构](docs/architecture.md) 管理。旧数据迁移理由见 [历史重构方案](docs/workspace-refactor.md)。本页不保存当前进度或测试数字，分别见 [todo](tasks/todo.md) 和 [validation](docs/validation.md)。

**当前实际实现**仍保持全局一个实际执行任务，任务内受控串行委派；全部等待人工时允许另一任务执行，后续恢复仍须取得资格。**新目标**按分片升级为同任务多 Agent 实例和有界并行，多浏览器预览单独实现，未实现前不展示假状态。提供真实静态截图；此前批准的同一Chromium只读实时预览保留为未完成的Task 12–15，本轮不实施。

本地完整Python拥有当前OS用户的文件、网络和进程权限，不是沙箱。默认独立Chromium Profile，不连接真实Chrome，不转发模型供应商凭证；这些约束不等于已实现网络或文件隔离。真实账号、敏感提交、私有网络和额外宿主文件访问须另行明确设计和授权，不能由skills或Agent配置自行开放。

skills首版来自宿主管理的有限目录，按ID绑定与加载，不支持在线安装、模型传任意路径或运行安装脚本。任务删除须确认并等待该任务全部进程退出，保留其他任务、项目源码与已发生用量统计。

当前实现不具备Computer Use、手机/任意桌面控制、Docker适配、通用worker市场或插件系统、多人/云端/远程调度、定时任务、任务间并行、直接操作实时预览或独立结果验证器。其中有界并行及受控浏览器预览现在属于**后续目标**，仍须独立测试验收。Docker、其他worker类型、真实账号与更完整网络控制属于后续独立规格，不能推定已授权实施。

## Product Principles

- Task 承载完整工作；左侧任务导航负责跨任务索引，Task Space 负责多 Agent 操作，Agent 配置不承担 Task 或浏览器身份。
- 默认单Agent和按需加载skills；只为独立职责、审阅或上下文隔离引入参与者，不机械执行固定研究/审阅流水线。
- 状态、用量、截图与成果可追溯，示例、Agent汇报、独立验证和人工验收明确区分。
- 用户已明确的信息不重复询问；缺口持续澄清，关键方案按已有授权规则确认。
- 重试、取消、继续和恢复保留原任务；不通过删历史或伪造证据表示迁移完成。

## Evidence on Hand

- 当前源码与约束：`src/`（Renderer 在 `src/renderer/`）、[架构](docs/architecture.md)、[前端规范](docs/frontend-guidelines.md)。
- 设计方向：[DESIGN.md](DESIGN.md)。统一任务空间原型提供视觉语言，方案 B 导航以 [ADR-0007](docs/adr/0007-task-space-first-navigation.md) 为准；原型属于示例数据探索材料，不是生产能力或独立验证证据。
- [验证历史](docs/validation.md)保留旧浏览器执行链的明确人工验收；该验收不扩展到新首页、协作或整个产品。
- 自动检查、独立 Agent 审阅和用户人工验收分开记录；以明确版本与范围确认新 Task Space。

## Accessibility & Inclusion

中文界面，状态不只依赖颜色，保留可访问名称、键盘焦点与稳定草稿。所有文本框无拖拽手柄，自动增高后有界滚动。正式实现须在真实Electron的1500×960与1024×720检查完整页面和受影响状态。

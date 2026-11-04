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

2026-11-03，用户最终确认 **B·运行监视台**。方向见 [ADR-0004](docs/adr/0004-direction-b-live-operations.md)，当前实施与验收状态见[接手记录](tasks/handoff.md)和[todo](tasks/todo.md)。

- 首页跨项目展示人工待办、未解决异常和运行中的工作，可按项目筛选。任务页保留全部任务和历史成果；Agent 与用量各有独立入口。
- 任务卡片保留独立页面，每项任务只有一个群聊入口，默认由通用Agent沟通。
- 通用Agent直接执行简单任务；需要协调时才引入Manager，不强制经过管理中转。
- Research、Review等领域Agent配置可跨任务复用，含职责、模型、固定工具权限和skills；任务参与会话与配置分离。
- 同任务继续原会话，不同任务上下文独立。关键交接、结论和请求标明来源，可定向询问当前任务参与者；长期领域知识显式管理，不默认混用任务历史。
- 用量来自真实SDK会话记录，可追溯日期、项目、任务、Agent配置与模型；未采集明确标注，金额不冒充供应商账单。

## Capabilities and Constraints

可验收需求见[稳定需求基线](docs/requirements.md)，协议细节见[工作区规格](docs/group-workspace-spec.md)，技术取舍见[整体重构方案](docs/workspace-refactor.md)。当前完成/缺口只维护[todo](tasks/todo.md)，运行证据按版本保留于[validation](docs/validation.md)。本页不维护实现进度。

本轮保持全局一个实际执行任务，任务内受控串行委派；全部参与者等待人工时允许另一任务执行，响应与父会话恢复仍须取得执行资格。提供真实静态截图；此前批准的同一Chromium只读实时预览保留为未完成的Task 12–15，本轮不实施。

本地完整Python拥有当前OS用户的文件、网络和进程权限，不是沙箱。默认独立Chromium Profile，不连接真实Chrome，不转发模型供应商凭证；这些约束不等于已实现网络或文件隔离。真实账号、敏感提交、私有网络和额外宿主文件访问须另行明确设计和授权，不能由skills或Agent配置自行开放。

skills首版来自宿主管理的有限目录，按ID绑定与加载，不支持在线安装、模型传任意路径或运行安装脚本。任务删除须确认并等待该任务全部进程退出，保留其他任务、项目源码与已发生用量统计。

本轮不做Computer Use、手机/任意桌面控制、Docker适配、通用worker市场或插件系统、多人/云端/远程调度、定时任务、任务间并行、直接操作实时预览或独立结果验证器。Docker、其他worker类型、真实账号与更完整网络控制属于后续独立规格，不能推定已授权实施。

## Product Principles

- 任务承载完整工作，首页负责全局行动入口，配置不承担任务身份。
- 默认单Agent和按需加载skills；只为独立职责、审阅或上下文隔离引入参与者，不机械执行固定研究/审阅流水线。
- 状态、用量、截图与成果可追溯，示例、Agent汇报、独立验证和人工验收明确区分。
- 用户已明确的信息不重复询问；缺口持续澄清，关键方案按已有授权规则确认。
- 重试、取消、继续和恢复保留原任务；不通过删历史或伪造证据表示迁移完成。

## Evidence on Hand

- 当前源码与约束：`src/`（Renderer 在 `src/renderer/`）、[架构](docs/architecture.md)、[前端规范](docs/frontend-guidelines.md)。
- 设计方向：[DESIGN.md](DESIGN.md)。原型属于示例数据探索材料，不是生产能力或独立验证证据。
- [验证历史](docs/validation.md)保留旧浏览器执行链的明确人工验收；该验收不扩展到新首页、协作或整个产品。
- 自动检查、Agent审阅和用户人工验收分开记录；首页A的选择不等于新实现验收。

## Accessibility & Inclusion

中文界面，状态不只依赖颜色，保留可访问名称、键盘焦点与稳定草稿。所有文本框无拖拽手柄，自动增高后有界滚动。正式实现须在真实Electron的1500×960与1024×720检查完整页面和受影响状态。

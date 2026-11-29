# 定义桌面个人助手的核心领域模型与术语表

Type: grilling
Status: resolved

## Question

当 CodeLead 从“单一浏览器任务工作台”升级为“L2 多能力桌面个人助手”后，用户心智与系统边界的核心实体该如何重新定义？需明确决策并产出领域术语表（`GLOSSARY.md` 初稿）：

1. 顶层工作单元：`Task` / `Conversation` / `Workspace` 如何划分与命名（无项目单列表 vs 可选场景/目录空间）？
2. 上下文附件统一抽象：屏幕截图上下文、浏览器标签页、本地文件/文件夹三者在模型与界面中是否统一为 `Context` / `Attachment`？
3. 执行主体与能力模型：是否取消“固定 `Browser Agent`”概念，统一为具备多组可插拔能力（浏览器、本地文件、受控命令、技能/MCP）的单一助手，还是存在多角色/模式切换？
4. 产物（`Artifact`）与人机协作实体：长报告、生成文件、关键节点截图、待审批动作（权限审批 / 验证码介入 / 方案确认）在领域模型中如何分层表达？

## Answer

已通过两轮领域对齐并定稿标准术语表，详见根目录 [GLOSSARY.md](../../../GLOSSARY.md)：

1. **品牌与单一执行主体**：项目与产品正式更名为 **WALLA**（取意踏实温暖的桌边“小弟弟”伙伴）；彻底取消用户可见的 `Browser Agent` 等多角色划分，统一由单一助手 `WALLA` 挂载可组合的 `Capability`。
2. **单层 `Task` + 串行 `Run`**：保持 `Task` 为唯一顶层工作容器（无强制 `Project`/`Workspace` 层级，顶层仅分 `active`/`archived`）；其下每次触发执行建模为 `Run`（单 Task 串行、跨 Task 并发），状态集为 `running` / `waiting_intervention` / `paused` / `needs_review` / `completed` / `stopped` / `failed`。
3. **三层能力术语分工**：明确区分 `Capability`（用户可见/可授权的粗粒度能力域）、`Skill`（可复用方法包）与 `Tool`（纯底层模型原子操作）。
4. **统一 `Context` 与 `Folder Grant`**：屏幕快照、浏览器标签页与本地文件/目录对外统一称 `Context`；权限层单独区分只读参考与可写目录授权 `Folder Grant`。
5. **一等交付与协作实体**：确立 `Artifact`（生成文件、结构化长报告、关键验证截图）与 `Intervention`（`Approval` / `Plan` / `Input`）为 `Task` 下一等实体。
6. **物理改名边界**：规划地图、术语表与后续新规格全面启用 `WALLA`；现有代码包名、IPC 对象、环境变量与安装包名（`goallead` → `walla`）的物理重命名留待规格冻结后的实施阶段统一执行。

# WALLA

WALLA 是一个面向个人用户的受控桌面个人助手，取意踏实、温暖、随时在桌边搭把手的“小弟弟”伙伴。本术语表定义 WALLA 产品与领域层的唯一标准词汇。

## Language

### Assistant & Capabilities

**WALLA**:
唯一面向用户的桌面个人助手与执行主体，集成了多项可授权能力以协助用户完成日常数字事务。
_Avoid_: CodeLead, GoalLead, Browser Agent, File Agent, Bot, 代理角色

**Capability**:
WALLA 面向用户可见、可按需授权或开关的粗粒度能力域，例如日常浏览器、按需看屏、本地文件、受控命令与外部扩展连接。
_Avoid_: Tool, Feature, Plugin, Module

**Skill**:
可复用的做事方法包（由流程说明及可选参考资料或脚本组成），用于指导 WALLA 组合多项 Capability 完成某类常见工作。
_Avoid_: Tool, Prompt, Macro, Command

**Tool**:
仅供底层模型调用的原子操作单位，属于工程实现层概念，不作为面向普通用户管理的对象暴露。
_Avoid_: Capability, Skill

### Work & Lifecycle

**Task**:
WALLA 中唯一顶层的持久工作容器，承载围绕同一目标的多轮对话、上下文、执行轮次与最终产物；顶层仅区分活跃（`active`）与已归档（`archived`）。
_Avoid_: Project, Workspace, Space, Thread, Chat

**Run**:
一次在某个 Task 内实际触发 WALLA 执行工作的完整轮次；同一 Task 内严格串行，跨 Task 可并发，具备明确的执行状态（`running`、`waiting_intervention`、`paused`、`needs_review`、`completed`、`stopped`、`failed`）。
_Avoid_: Turn, Job, Execution, Session

### Context, Artifacts & Collaboration

**Context**:
用户在发起或推进 Task 时向 WALLA 提供的外部参考信息，统一涵盖三种来源：屏幕快照（`Screen`）、浏览器标签页（`Browser Tab`）与本地文件或目录（`Local Path`）。
_Avoid_: Attachment, Input, Reference, Target

**Folder Grant**:
用户显式授予 WALLA 对特定本地文件夹执行写入、修改或整理操作的权限边界，与只读参考 Context 严格区分。
_Avoid_: Workspace, Project Root, Mount

**Artifact**:
某个 Task 交付的有形结果物，包括新生成的本地文件、结构化长报告以及关键节点验证截图，独立于对话过程日志，可供集中预览与打开。
_Avoid_: Output, Message, Log, Evidence

**Intervention**:
Run 执行过程中必须等待用户点头或手动操作后才能继续的阻塞节点，统一归口三类子型：`Approval`（目录授权、废纸篓删除、受控命令或外部写调用等高风险操作审批）、`Plan`（执行方案确认）与 `Input`（补充问答或手动处理登录与验证码）。
_Avoid_: Prompt, Alert, Blocker, Popup

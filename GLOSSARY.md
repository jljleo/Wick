# Wick

Wick 是一个面向个人用户的本地优先受控桌面个人助手，取意“灯芯”：安静守候、微光常在、需要时一点即亮。本术语表定义 Wick 产品与领域层的唯一标准词汇。

## Language

### Assistant & Capabilities

**Wick**:
唯一面向用户的桌面个人助手与执行主体，集成了多项可授权能力以协助用户完成日常数字事务。
_Avoid_: WALLA, CodeLead, GoalLead, Browser Agent, File Agent, Bot, 代理角色

**Capability**:
**Wick** 面向用户可见、可按需授权或开关的粗粒度能力域，例如语音交互、自动感知与桌面操控、公开网页只读获取、可选日常浏览器后台加速、本地文件、受控命令与外部扩展连接。
_Avoid_: Tool, Feature, Plugin, Module

**Controlled Command**:
归后台 **Task** 独享、受全局总开关与三档分级约束的本地命令执行能力（中文界面称「受控命令」）：固定只读白名单免批，其余逐次 **Approval**，在 macOS 上另经 Seatbelt 内核沙箱限定写入、凭据与网络边界。
_Avoid_: Terminal, Shell Access, Script Runner, 脚本执行

**MCP Server**:
归属外部扩展 **Capability**、通过标准 Model Context Protocol 接入 **Wick** 的本地 `stdio` 或远程 `Streamable HTTP` 扩展服务连接；配置或可用能力清单变更时需经用户重新确认，凭据永不回显。
_Avoid_: Plugin, Integration, Remote Tool, Extension, Connector

**Skill**:
可复用的做事方法包（由流程说明及可选参考资料或脚本组成），用于指导 **Wick** 组合多项 **Capability** 完成某类常见工作。
_Avoid_: Tool, Prompt, Macro, Command

**Tool**:
仅供底层模型调用的原子操作单位，属于工程实现层概念，不作为面向普通用户管理的对象暴露。
_Avoid_: Capability, Skill

### Work & Lifecycle

**Home**:
用户与 **Wick** 本人唯一的顶层前台入口（中文界面称「Wick · 专属对话」或「专属对话」，灵动岛窄抽屉简写「对话」），单通道承接语音及文字输入、现场判断与当前桌面及日常浏览器的当面直接操作（不创建 **Task**），并将耗时或成批工作派发给后台 **Task**、汇总其进度与结果。
_Avoid_: Home Task, Stream, Permanent Chat, Lobby, Inbox, Feed

**Task**:
**Wick** 工作空间内的单层扁平后台工作容器，由 **Home** 派发或用户手动新建，专门异步处理耗时、成批且脱离用户当前桌面的事务（不占用用户桌面键鼠或日常浏览器），承载围绕同一目标的多轮交互、上下文、执行轮次与最终产物；顶层仅区分活跃（`active`）与已归档（`archived`），跨 **Task** 可并发执行。
_Avoid_: Project, Workspace, Space, Thread, Chat

**Run**:
一次在 **Home** 或某个 **Task** 内实际触发 **Wick** 执行工作的完整轮次；同一容器内严格串行，跨后台 **Task** 可并发，具备明确的执行状态（`running`、`waiting_intervention`、`paused`、`needs_review`、`completed`、`stopped`、`failed`）。
_Avoid_: Turn, Job, Execution, Session

### Context, Artifacts & Collaboration

**Context**:
用户在发起或推进交互时 **Wick** 获得的外部参考信息，涵盖两类来源：触发交互瞬间自动感知的活跃上下文（前台应用、活跃窗口或选中文本、按需屏幕快照、已连接的前台浏览器标签页）与用户显式附带的本地文件、目录或图片。
_Avoid_: Attachment, Input, Reference, Target

**Folder Grant**:
用户显式授予 **Wick** 对特定本地文件夹执行写入、修改或整理操作的权限边界，与只读参考 **Context** 严格区分。
_Avoid_: Workspace, Project Root, Mount

**Artifact**:
某个 **Task** 交付的有形结果物，包括新生成的本地文件、结构化长报告以及关键节点验证截图，独立于对话过程日志，可供集中预览与打开。
_Avoid_: Output, Message, Log, Evidence

**Intervention**:
**Run** 执行过程中必须等待用户点头或手动操作后才能继续的阻塞节点（中文界面称「待处理事项」，不与任务列表混称「待办」），统一归口三类子型：`Approval`（目录授权、废纸篓删除、受控命令或外部写调用等高风险操作审批）、`Plan`（执行方案确认）与 `Input`（补充问答或手动处理登录与验证码）。
_Avoid_: Prompt, Alert, Blocker, Popup, 待办

### Cognition & Proactivity

**Memory**:
**Wick** 在本地持久维护的精炼个人理解层（含适用范围明确的行为偏好、有期限的活跃关注与防复生撤回界线），用于实现“第二次少解释”；与原始 **Context**、任务事实（**Task** / **Artifact**）及宿主执行授权严格分离，用户在对话与「Wick 眼中的我」中均可查看、修改或撤销。
_Avoid_: Knowledge Base, RAG, Profile, Prompt Memory

**Dreamer**:
**Wick** 在设备清醒且用户空闲窗口内运行的增量离线反思机制，仅消费自上次水位线以来的新增对话，用于归纳隐性纠正、结合反例收窄偏好适用范围与清理过期关注；绝不覆写明确偏好、不复活已撤回项，也不直接触发外部执行。
_Avoid_: Cron, Background Agent, Pre-compute, Auto-trainer

**Commitment**:
用户亲口交办且 **Wick** 确认可履行的一次性条件跟进（如「九点半再查一次，仍冲突再告诉我」），跨重启持久化但不阻塞当前对话；条件已满足则静默归档，因设备休眠超过有效期则静默失效且不补发。
_Avoid_: Schedule, Cron Job, Reminder, Intervention

**Offer**:
**Wick** 基于新事实提出的可忽略主动请缨（含依据、1–2 个具体动作、交付预览与失效条件），不阻塞原 **Task**、未选择绝不自动执行；接受后仅转交 **Home**/**Task** 执行并完整保留原有 `Approval` 授权红线。
_Avoid_: Notification, Toast, Push, Alert, Intervention

**Mute Rule**:
用户为特定类别或限时范围的主动 **Offer** 设定的确定性静音边界（如「今天别提醒评审」或「以后别提醒此类」），到期自动恢复且随时可撤销，永不屏蔽阻塞型 **Intervention**。
_Avoid_: Blacklist, DND, Snooze, Retraction, Blocklist

# 审阅判断准则（Code Review Reference）

本文件仅记录无法由 `npm run check` 或自动化测试直接拦截的审阅判断项；色值（含 rgb/rgba 漂移）、栅格、信任边界、孤立运行时、模型清单校验、核心文档相对链接、打包可移植性与权限三分、未声明裸包导入、核心护栏测试防回归及 `tsconfig.scripts.json` 脚本类型检查统一由 `scripts/check-ui-guardrails.mjs`、`scripts/check-pi-sdk.mjs` 与 `test/pi-worker-runtime.test.js` 自动执行，不在此重复。

1. **极端态 UI 矩阵验证**：改动卡片、流式列表或折叠面板时，审阅真实渲染与测试是否同时覆盖「极短/空内容」（例如仅标题待命卡）、「高数量/长内容」（例如 50+ 条记录或长 Markdown）以及「同容器内双内嵌组件」（如双代码块），并在 `960×640` 视口下核查遮挡、排版跳动与滚动定位保持。
2. **文案删改先核对工单与需求**：精简界面文案前，先对照 [需求基线](docs/requirements.md) 与 `.scratch/` 对应工单验收条件，区分「可删的宣传标语/重复释义」与「不可删的故障排查、恢复指引或安全边界提示」。
3. **持久化契约与数据字典同步**：新增或修改 `data/*.json` 字段、SQLite schema、默认值或保留规则时，同一次变更必须同步更新 [架构与数据](docs/architecture.md) 中的数据字典并核对 Zod 契约；里程碑落地或契约变更时，同步核对 [PRODUCT](PRODUCT.md)、[DESIGN](DESIGN.md)、`docs/adr/` 状态声明及 [架构与数据](docs/architecture.md) 中的符号和路径与当前代码一致。
4. **输入与提交流负面矩阵**：改动输入、跨窗交接或任务创建链路时，核查 IME 组合态 `Enter`、交接或重置是否清理残留 `Context` 与目的地、超长输入是否在落库前拦截，以及首发失败后编辑重试是否复用同一实体与 `requestId`。
5. **流式 Run 与媒体生命周期**：改动时间轴或产物展示时，核查活跃 Run 首个事件前的空窗反馈、失败/中止终态锚点位置、空文本但含截图/产物的事件计数，以及折叠或切换时是否保留已加载媒体缓存。跨挂载缓存仅存成功结果（不缓存临时错误）且对大媒体设字节阈值；Run 中途已 commit 附件但末尾清理失败时，前后端对账不得残留不可删/不可发状态。
6. **单一 Primary 优先级与动态尺寸**：核查前置门禁或未配置态是否将普通发送降级为 secondary；依赖容器宽度的自适应控件须在窗口缩放时重测布局。
7. **异步关闭与失败清理矩阵**：改动资源持有者（Capability adapter、Worker 进程、宿主监听、`HostApp.startFailure()` 或 `HostApp.shutdown()`）时，核查释放失败后仍在 `finally` 中失效陈旧缓存、启动半途失败回滚统一释放已创建的 Helper/热键/运行时/桥接/IPC、关闭流程幂等且失败可重试、暂停/取消对无响应 abort 具备有界升级并在退出未确认时保留 PID 与执行锁返回可重试 409、React 组件卸载对称释放宿主状态锁（如 `setCompanionDraftDirty(false)`），以及全部事件监听对称注销。删除含敏感数据实体时，须覆盖全部落盘副本（含 `browser-tasks/` 与 `sessions/`），并先移入同盘隔离区再提交 DB，DB 失败完整回滚。
8. **阻塞等待与状态机一次性消费**：改动 `Intervention`（`Plan` / `Input` / `Approval`）或等待门禁时，核查应答落库后立即同步注销 live waiter 防止重入、持久化失败保留可重试项、同一会话多等待并存时不提前恢复 Run 计时器，以及暂停/归档态禁止借历史待办隐式重启 Run。
9. **跨版本兼容与热配置传递**：拆分或重命名 Worker 入口、持久化格式或数据库迁移时，核查旧版本进程恢复与空库/旧库事务升级路径；常驻 Worker 须每轮从当前设置读取可变参数（如 `maxTurns`），而非捕获启动快照。
10. **多入口 Composer 一致性与任务级模型隔离**：改动顶部栏或 Composer 控件（如模型选择、Context 芯片、快捷键）时，核查主窗顶栏不与输入区重复，且专属对话（`Home`）、任务详情、新建草稿与灵动岛 `IslandDrawer` 四处行为一致——共享同一套粘贴/拖放、`browserChoices`、`getTaskSubmission` 对账与 `Home` 解析实现；按任务切模型（带 `taskId`）禁止顺带覆盖全局 `data/pi/settings.json`。
11. **无框灵动岛弹层边界与全分辨率截图目检**：灵动岛须保持固定透明画布（状态切换零 `setBounds`）、全部伴侣窗错误兜底（`startupError` / `ErrorBoundary`）与 Dialog 须留在 `.companion-root` 体系内并遵守透明遮罩、命中区放行与 `--island-safe-top` 约束，卸载或外部数据源消失时无条件复位 `draftDirty` 与弹层 `open` 标记，并通过共享 `ISLAND_OVERLAY_SELECTOR` 同步点击穿透与 `Esc` 逐层消费（仅关弹层不收起抽屉）；涉及布局或弹层视觉改动时，须逐张核查 `npm run smoke:ui` 产出的**全分辨率单图**（禁止仅看缩略联系表或凭脚本 `ok: true` 放行；超过 3 张时委派只读子 Agent 审查），并对照 `*-dark.png` 与 `*-light.png` 确认黑曜灵动岛及其挂载在 `document.body` 的 Radix Portal 无浅色主题变量渗透。
12. **状态机多入口对称与焦点/指针分离**：修改灵动岛或窗口状态机字段（如 `previewTaskId`、`dragInWakeZone`、`hovering`、`stealth`）时，逐一核查全部同源入口（`handleSurface`、`summonCommand`、`setStealth`、`handleMainFocus`）防止陈旧状态残留；仅 `hover_peek` 可随指针移出收起，已展开抽屉只响应 `Esc`、真实失焦或主窗聚焦，不得在 `onPointerLeave` 触发自动收起。
13. **`await` 前置抢占、异步代际与跨进程缓存失效**：所有异步状态机或互斥操作（如 `PiHost`、`VoiceService`、`MacosHelperSupervisor`、`BrowserBridge`、`app-store`、音频采集/播报、TCC 权限回调与 `passthroughRef`）必须在第一个 `await` 之前同步抢占锁、递增单调代际并置入过渡态，并在每个 `await` 返回后双向核对 `generation === current && !aborted` 再改写状态或落盘；取消、超时或重试成功时须同步作废在途旧回调与旧失败态，防止迟到回调串扰新任务或覆盖成功结果。
14. **禁止关停能力规避适配缺口**：不得以关闭上游 SDK 核心能力（如 `compaction`、`retry`）或提交占位哈希绕过 schema 与错误处理工作；任何有界降级须显式告知用户、保留恢复路径并附回归测试。
15. **原生能力装包真验门禁**：macOS Hardened Runtime 三分权限与无个人证书可移植性由 `check-ui-guardrails.mjs` 规则 16/21 机械把关；审阅发版与验证改动时，核查 `package:smoke`、`voice-e2e` 与 macOS CI 是否真实驱动 `walla-helper` 就绪握手与 `sherpa-onnx-node` 原生加载，禁止凭惰性 `'idle'` 快照或加载前早退放行。
16. **持久化收紧遵循「严写宽读」并附历史行测试**：收紧 SQLite JSON 文本长度或 Zod schema 字段校验（如 `.strict()`）时，写侧严格拦截超限或越界负载，读侧则须通过默认值补全、`.loose()` 或有界截断兼容升级前遗留历史行，不得因严格解析抛出而打断已有任务读取；同步在 [架构与数据](docs/architecture.md) 登记契约并附带历史行回归测试。
17. **事务后置调度失败必须清理并落终态**：当外部执行调度或子进程启动（如 `#scheduler.start`）安排在数据库事务提交之后时，须核查两段异常路径——事务回滚时清理已暂存缓冲，事务已提交但后置调度抛错时同步清理暂存、写入失败状态事件并将 Run 落为 `failed`，严禁遗留无进程对应的永久 `running` 幽灵态。

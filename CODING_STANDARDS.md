# 审阅判断准则（Code Review Reference）

本文件仅记录无法由 `npm run check` 或自动化测试直接拦截的审阅判断项；UI/架构/打包/安全边界与契约 `.strict()` / 奇偶护栏统一由 `npm run check`（[check-ui-guardrails.mjs](scripts/check-ui-guardrails.mjs)、[check-pi-sdk.mjs](scripts/check-pi-sdk.mjs)、[contracts.test.ts](test/contracts.test.ts)）与 [macos-helper.test.ts](test/macos-helper.test.ts)、[pi-worker-runtime.test.js](test/pi-worker-runtime.test.js) 自动执行，不在此重复。

## 一、信任、存储与数据边界

1. **严写宽读与跨版本兼容**：收紧 SQLite JSON 长度或 Zod `.strict()` 校验、拆分 Worker 入口或演进持久化格式时，写侧严格拦截越界负载，读侧通过默认值、`.loose()` 或有界截断兼容历史行与旧版进程恢复，并附历史行回归测试；常驻 Worker 须每轮读取当前可变设置（如 `maxTurns`），而非捕获启动快照。
2. **禁止关停能力规避适配缺口**：不得关闭上游 SDK 核心能力（如 `compaction`、`retry`）或写入占位哈希绕过适配工作；有界降级须显式告知用户、保留恢复路径并附回归测试。
3. **删除与隔离完整性**：删除含敏感数据的实体时，覆盖全部落盘副本（含 `browser-tasks/` 与 `sessions/`），先移入同盘隔离区再提交 DB，DB 失败完整回滚。

## 二、异步调度、状态机与生命周期

4. **`await` 前置抢占与异步代际**：异步状态机或互斥操作（运行时、语音、Helper 监管、浏览器桥、渲染层同步、权限回调、点击穿透缓存）在首个 `await` 之前同步抢占锁、递增代际并置入过渡态；每次 `await` 返回后双向核对 `generation === current && !aborted` 再改写状态或落盘；取消、超时或重试成功时同步作废在途旧回调与旧失败态。
5. **异步关闭、回滚、安全门禁与事务后置调度**：资源持有者释放失败仍在 `finally` 中失效陈旧缓存；启动半途失败回滚统一释放已创建的 Helper/热键/运行时/桥接/IPC；关闭幂等且失败可重试；暂停/取消对无响应 abort 具备有界升级，退出未确认时保留 PID 与执行锁并返回可重试 409；原生安全门禁（接管哨兵、沙箱与权限探针）必须显式校验返回态并 **fail-closed**，跨层复合持锁（如互斥锁与原生事件监听）必须经单一持有者方法对称释放；所有事件监听与组件卸载对称注销宿主状态锁。外部调度位于 DB 事务提交之后时，核查两段异常：事务回滚清暂存，提交后调度抛错清暂存并将 Run 落为 `failed`（严禁留下永久 `running` 幽灵态）。
6. **阻塞等待与一次性消费**：改动 `Intervention`（`Plan` / `Input` / `Approval`）或等待门禁时，应答落库后立即同步注销 live waiter 防重入，持久化失败保留可重试项；同会话多等待并存时不提前恢复计时器；暂停/归档态禁止借历史待办隐式重启 Run；先登记等待态再触发外部回调（如队列排空）。
7. **状态机多入口对称与焦点/指针分离**：改动窗口或灵动岛状态机字段时，逐一核查全部同源入口防陈旧状态残留；仅 `hover_peek` 可随指针移出收起，已展开抽屉只响应 `Esc`、真实失焦或主窗聚焦，不得在 `onPointerLeave` 自动收起。

## 三、UI、多入口一致性与双窗边界

8. **极端态 UI 矩阵与动态尺寸**：改动卡片、流式列表、折叠面板或自适应控件时，核查渲染与测试是否覆盖「极短/空内容」「高数量/长内容（50+ 条或长 Markdown）」「同容器双内嵌组件」，在 `960×640` 视口下无遮挡、排版跳动或缩放裁切；前置门禁或未配置态须将普通发送降级为 secondary。
9. **输入、流式 Run 与媒体生命周期**：核查 IME 组合态 `Enter`、交接/重置清理残留 `Context` 与目的地、超长输入落库前拦截、首发失败重试复用同一实体与 `requestId`；核查活跃 Run 首事件前空窗反馈、终态锚点位置、纯附件事件计数；跨挂载媒体缓存仅存成功结果并对大图设字节阈值，Run 提交附件但末尾清理失败时前后端对账不留死芯片。
10. **多入口 Composer 一致性与任务级模型隔离**：主窗顶栏不与输入区重复；`Home`、任务详情、新建草稿与灵动岛 `IslandDrawer` 共享同一套粘贴/拖放、提交对账与 `Home` 解析逻辑；按任务切模型（带 `taskId`）不得覆盖全局 `data/pi/settings.json`。
11. **无框灵动岛弹层与全分辨率截图目检**：灵动岛状态变形期禁止 `setBounds` 缩放（仅启动与跨屏迁移允许），错误兜底与 Dialog 留在 `.companion-root` 体系内，遵守透明遮罩、命中区放行、`--island-safe-top` 与 `Esc` 逐层消费，并在卸载或数据源消失时复位 `draftDirty` 与弹层开关；布局或弹层视觉改动须逐张核查 `npm run smoke:ui` **全分辨率单图**（超过 3 张时委派只读子 Agent），对照 `*-dark.png` 与 `*-light.png` 确认黑曜灵动岛与 Radix Portal 无浅色变量渗透。

## 四、测试真实性、文档与发版真验

12. **测试命中真实边界与核销核实**：改动网络传输、调度、权限或 IPC 生产路径时，核查回归测试是否真实驱动生产 seam（禁止只靠注入替身跳过被改代码或空断言放行）；核查工单证据表与 `review-findings.md` 宣称的每条测试在 `git diff <base>..HEAD` 中真实存在；复审多提交修复时按全范围 `git diff <prev-review-head>..HEAD` 核对代码与文档，而非只看最后一个提交。
13. **原生装包真验门禁**：审阅发版与验证改动时，核查 `package:smoke`、`voice-e2e` 与 macOS CI 是否真实驱动 `walla-helper` 就绪握手与 `sherpa-onnx-node` 原生加载，禁止凭惰性 `'idle'` 快照或加载前早退放行。
14. **文案核对与文档/数据字典同步**：精简文案前先对照 [需求基线](docs/requirements.md) 与 `.scratch/` 工单，保留故障排查、恢复指引与安全边界提示；改动 `data/*.json`、SQLite schema、默认规则或里程碑状态时，同一次变更同步更新 [架构与数据](docs/architecture.md)、[PRODUCT](PRODUCT.md)、[DESIGN](DESIGN.md) 与 `docs/adr/`。
15. **门禁与重试矩阵**：由设置开关、角色或权限门控的写路径，必须覆盖关闭/无权限分支；角色工具集用负向断言固定（如后台 Task 不得挂载仅限 Home 的写入 Tool）。任何轮询或重试循环必须覆盖失败预算或退避，禁止失败后按固定间隔无限重调模型。
16. **游标、派生标识与限额边界**：水位/游标只能推进到实际消费的行；删除、rowid 复用或尾部截断必须有回归测试。派生标识（如 topic fingerprint）按其持久化 schema 的上限做边界测试；展示用 `LIMIT` 不得充当正确性或安全门禁，须用索引存在性查询并覆盖第 N+1 条。
17. **新工具契约与来源字段隔离**：新增或修改对话 Tool 时，宿主代填的来源字段（如 `sessionId`、`evidenceCutoffId`）不得暴露给模型，并同步纳入 `test/contracts.test.ts` 的 Zod/TypeBox 奇偶断言。

## Diff-Triggered Checks

- **鉴权与供应商凭据隔离**
  - Trigger：`src/pi/pi-auth.ts`、`src/pi/pi-agent.ts`、`src/electron/profile-paths.ts`、`scripts/install-oauth-page.mjs`、`scripts/oauth-page.mjs` 变更，或任何 `data/pi/auth.json` / `data/pi/settings.json` 路径与读写变更。
  - Check：确认 `data/pi/settings.json`、`data/pi/auth.json`、`models*.json` 不被任务库重建、清理或重新初始化覆盖，Renderer 不接触原始凭据，失败时 fail-closed 且不回显密钥；相关回归须真实驱动该路径。
  - Source：本文件 §一.1–§一.3；[架构与数据](docs/architecture.md)「SQLite 存储结构与用户数据隔离」节。
- **持久化 Schema 与历史行兼容**
  - Trigger：`src/storage/store.ts`（含 `schemaState`/迁移）、`src/storage/workspace-store.ts`、`src/storage/agent-store.ts`、`src/storage/domain.ts`、`src/storage/db-helpers.ts` 变更，或 `CREATE TABLE` / `user_version` 变更。
  - Check：写侧严格、读侧宽容兼容历史行与旧版进程恢复；迁移失败完整回滚、无幽灵态，并附历史行回归测试；同步更新 [架构与数据](docs/architecture.md) 的表结构与版本。
  - Source：本文件 §一.1、§二.5；[架构与数据](docs/architecture.md) SQLite v9 与迁移 seam 说明。
- **IPC/MCP 契约与系统提示词**
  - Trigger：`src/electron/ipc-manifest.ts`、`src/electron/ipc-actions.ts`、`src/electron/preload.ts`、`src/browser/browser-bridge-contract.ts`，或 `src/pi/pi-session.ts`（`HOME_SYSTEM_PROMPT`/`TASK_SYSTEM_PROMPT`）、`src/pi/pi-browser.ts`、`src/pi/pi-desktop.ts`、`src/pi/pi-web-fetch.ts` 变更。
  - Check：确认发送方归属与执行权限由主进程独占（`.strict()` 与越界导入由 `npm run check` 校验）；提示词变更同步核对 Home/Task 分工与安全边界，并跑 `npm run check` 及相关测试。
  - Source：[架构与数据](docs/architecture.md) 声明式 IPC 与能力边界；`scripts/check-pi-sdk.mjs`、`scripts/check-ui-guardrails.mjs`。
- **CI、发版脚本与本标准**
  - Trigger：`.github/workflows/ci.yml`、`.githooks/pre-commit`、`electron-builder.yml`、`package.json` scripts、`scripts/build-macos-helper.mjs`、`scripts/package-smoke.mjs`、`scripts/mac-sign.mjs` 变更，或 `CODING_STANDARDS.md` 本身变更。
  - Check：CI 须真实驱动 `walla-helper` 握手与 `sherpa-onnx-node` 加载、macOS 步骤保持串行，禁止以跳过/休眠/盲重试掩盖失败；本文件只收录 diff 可检且已重复出现的判断规则。
  - Source：`.github/workflows/ci.yml` 的 `verify`/`macos` jobs；本文件 §四.12–§四.14。

# 审阅判断准则（Code Review Reference）

本文件仅记录无法由 `npm run check` 或自动化测试直接拦截的审阅判断项。色值（含 `src/electron/*.ts`）、4px 栅格、命名 Tailwind `group/<name>`、`<ol>` 列表样式、Renderer 跨层信任边界导入、仅 4 个 Electron 进程入口（`main.ts`/`preload.ts`/`pi-control-worker.ts`/`pi-session-worker.ts`）运行时导入 `electron`、`import.meta.url` 使用 `fileURLToPath` 与本机绝对路径检查统一由 `scripts/check-ui-guardrails.mjs` 机械执行；`test/**/*.tsx` 与 `noUnusedLocals` 由 `tsconfig.json` 强制执行；主进程构建产物零 Pi SDK 运行时依赖由 `test/pi-worker-runtime.test.js` 自动断言。

1. **极端态 UI 矩阵验证**：改动卡片、流式列表或折叠面板时，审阅真实渲染与测试是否同时覆盖「极短/空内容」（例如仅标题待命卡）、「高数量/长内容」（例如 50+ 条记录或长 Markdown）以及「同容器内双内嵌组件」（如双代码块），并在 `960×640` 视口下核查遮挡、排版跳动与滚动定位保持。
2. **文案删改先核对工单与需求**：精简界面文案前，先对照 [需求基线](docs/requirements.md) 与 `.scratch/` 对应工单验收条件，区分「可删的宣传标语/重复释义」与「不可删的故障排查、恢复指引或安全边界提示」。
3. **持久化契约与数据字典同步**：新增或修改 `data/*.json` 字段、SQLite schema、默认值或保留规则时，同一次变更必须同步更新 [架构与数据](docs/architecture.md) 中的数据字典并核对 Zod 契约。
4. **输入与提交流负面矩阵**：改动输入、跨窗交接或任务创建链路时，核查 IME 组合态 `Enter`、交接或重置是否清理残留 `Context` 与目的地、超长输入是否在落库前拦截，以及首发失败后编辑重试是否复用同一实体与 `requestId`。
5. **流式 Run 与媒体生命周期**：改动时间轴或产物展示时，核查活跃 Run 首个事件前的空窗反馈、失败/中止终态锚点位置、空文本但含截图/产物的事件计数，以及折叠或切换时是否保留已加载媒体缓存。
6. **单一 Primary 优先级与动态尺寸**：核查前置门禁或未配置态是否将普通发送降级为 secondary；依赖容器宽度的自适应控件须在窗口缩放时重测布局。
7. **异步关闭与失败清理矩阵**：改动资源持有者（Capability adapter、Worker 进程、宿主监听或 `HostApp.shutdown()`）时，核查释放失败后仍在 `finally` 中失效陈旧缓存、关闭流程幂等且失败可重试、暂停/取消对无响应 abort 具备有界升级并在退出未确认时保留 PID 与执行锁返回可重试 409，以及全部事件监听对称注销。
8. **阻塞等待与状态机一次性消费**：改动 `Intervention`（`Plan` / `Input` / `Approval`）或等待门禁时，核查应答落库后立即同步注销 live waiter 防止重入、持久化失败保留可重试项、同一会话多等待并存时不提前恢复 Run 计时器，以及暂停/归档态禁止借历史待办隐式重启 Run。
9. **跨版本兼容与热配置传递**：拆分或重命名 Worker 入口、持久化格式或数据库迁移时，核查旧版本进程恢复与空库/旧库事务升级路径；常驻 Worker 须每轮从当前设置读取可变参数（如 `maxTurns`），而非捕获启动快照。

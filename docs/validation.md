# 本地原型验证记录

## ChatGPT 订阅 OAuth 核对

用户选择 OpenAI/ChatGPT 订阅登录后，核对官方 Sign in with ChatGPT 文档及已安装 Pi 1.3.0 实现，发现通用 SDK 登录缺少 `getDeviceId`。已补上持久 UUID 与 `agentName=CodeLead`，并遮蔽手工回调 URL 输入。

新增 OAuth 测试与其余 5 项 Pi 测试通过；它实际开启本地回调、核对官方授权请求、取消并检查安装标识重用及损坏保护，不访问账号、不换取令牌。类型检查、构建与前端语法检查通过。

用户已完成官方授权，本机 SDK 回调与令牌交换成功。首次使用 gpt-5.4-mini 请求得到 HTTP 400，明确提示该模型不支持当前 ChatGPT 账号。随后通过同一 SDK 认证请求官方账号模型目录，确认可用列表包含 gpt-6.1-sol。已修正模型选择：ChatGPT OAuth 使用账号返回的可见模型及顺序，与 SDK 支持目录取交集；API key 继续使用 SDK 目录。账号目录获取失败时保留明确错误，不把静态目录视为订阅可用列表。

真实工作空间现配置 OpenAI / gpt-6.1-sol。`node scripts/pi-smoke.ts --model gpt-6.1-sol` 已通过真实订阅推理验证：独立合成仓库中的 rule.js 被读取；模型正确回答演示入口对 60 岁返回 true、61 岁返回 false；结构化结果的代码引用通过逐字核对；仓库快照及源码未改变；项目数据库和 SDK 会话重开成功。此验证使用 CodeLead 的 PiHost → 独立 Node 子进程 → Pi SDK 与 Workbench 链路，不等同于 Electron 窗口内发起任务。临时仓库、数据库和会话在验证后清理，用户项目未发送给模型，Codex/Kimi 编码 CLI 未调用。

最新类型检查、构建及 21 项自动测试全部通过（无跳过），新增回归检查防止订阅模型列表混入仅 API key 可用的模型。官方接入依据：[账号模型目录与推理](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)。SDK→编码 CLI→SDK 的完整交付尚未在当前 Pi 接入下实测。

## 2026-10-19 Pi SDK 最小链路

已安装并锁定官方 `@earendil-works/pi-coding-agent` / `pi-ai` 1.3.0 与 TypeBox 1.3.27，依赖安装未运行脚本，也未修改全局 npm 或代理配置。

`npm run check`、`npm run build`、`node --check web/app.js` 和 19 项自动测试通过。新增测试使用真实 SDK 与官方 Faux 测试提供商，覆盖仓库读取、结构化提交、语义无效计划纠正、普通文本拒绝、敏感/越界/符号链接拒绝、未知写入工具拒绝、关闭资源发现、取消、推理轮数上限、项目数据库及 SDK 会话重开。独立 Node 子进程测试验证模型配置保存、临时测试密钥认证、状态不暴露已存密钥和取消。

真实 Electron utilityProcess 已成功加载 Pi SDK 目录。桌面实测选择 OpenAI/GPT-4.1 mini、保存配置，显示待独立认证；打开 API key 流程后出现安全输入框，设置与 CLI 配置被锁定；取消后提示结束并恢复配置。该模型仅用于选择与保存测试，不代表推荐或已验证账号访问。测试使用临时应用目录，没有输入真实凭证、登录个人账号或发起模型推理。

Pi 的真实提供商登录、模型任务和 SDK→CLI→SDK 完整交付仍待目标账号验证。Kimi 无额度，本轮未调用真实 Kimi 模型。动态 DAG 尚未实施。

## 2026-10-19 CLI 管理接入

`npm run check`、`npm run build`、`node --check web/app.js` 通过。13 项自动测试通过，新增覆盖配置持久化和副本隔离、编码路由、检测不调用模型、ACP 权限批准/拒绝、额度错误、取消、认证数据不落盘、登录取消及损坏协议。测试使用本地可执行进程，不等同于真实模型验收。

真实检测找到 Codex CLI `0.163.0-alpha.10.2` 并由其状态命令确认已登录。本机 Kimi CLI `1.49.0` 完成 ACP initialize，未创建 session、未发送 prompt。开发沙箱不允许 Kimi 写入默认日志目录，因此该次握手在临时 `KIMI_SHARE_DIR` 下运行，未读取或修改现有认证配置。Kimi 登录和额度状态保留未核验；没有进行真实模型调用或实际账户登录。

Electron 在临时应用数据目录启动成功，可读取窗口内容，截图呈现正常。桌面控制服务点击没有生效，随后报告 `noWindowsAvailable`，因此 CLI 页点击、文件选择器、登录页面及配置交互仍未构成桌面端验证。核心行为已由进程和持久化测试验证，不能替代该项交互检查。

验证日期：2026-10-18。运行环境：macOS、Node 24.13.1、ChatGPT 应用自带 Codex CLI 0.163.0-alpha.10.2。没有修改全局 CLI 安装或认证配置。

## 自动检查

Electron 迁移前，`npm run check` 通过；当时的九项测试覆盖持久化与记忆确认、版本变化、重复执行、并发限制、取消后的子进程清理、中断恢复、来源路径限制、输入提取、自动修复上限及本地 HTTP 边界。部分测试合并多个相关行为。CLI 进程测试使用本地测试可执行文件，状态测试使用确定性 agent 替身。HTTP 边界测试随旧服务入口移除。

## 首批 CLI 选型核对

2026-10-19，用户确定首批接入 Codex CLI 与 Kimi CLI。本机 `/Users/wangli/.local/bin/kimi --version` 返回 `1.49.0`；`kimi --help`、`kimi login --help` 和 `kimi acp --help` 正常返回，确认该安装提供 ACP、`--print --output-format stream-json` 和 `kimi login --json`。帮助同时声明打印模式自动批准工具调用，不把它当作只读隔离证明。

官方旧 [MoonshotAI/kimi-cli](https://github.com/MoonshotAI/kimi-cli) 仓库已归档并引导至新 [MoonshotAI/kimi-code](https://github.com/MoonshotAI/kimi-code)。本轮仅核对本机帮助与公开资料，没有更换安装、修改配置、发起登录或运行模型任务。新旧实现的认证、权限和协议兼容性，以及 CodeLead 内的真实接入均待 P0 验证。

## 真实 CLI 开发流程

`npm run smoke` 在独立的合成参保规则仓库中完成业务问答、逐字引用核对、计划生成、批准执行、修改代码、新增测试、只读审查和持久化重开。编码与审查实际运行了 `node --test eligibility.test.js`，命令退出码为 0。任务停在 needs_review，未自动标为人工验收通过。原始本地报告在忽略提交的 `work/smoke-report.json`。

该次测试的基线文件未提交，因此只读审查把完整历史变更范围标为待验证。之后测试脚本增加了仅在临时仓库中创建合成基线提交的步骤。此改进尚未另跑完整模型测试，不把它计入已验证结果。

只读权限单独测试要求 CLI 尝试创建测试文件。文件未产生，模型报告被沙箱以 Operation not permitted 拒绝。此结果来自实际 CLI 调用和文件检查；当前标准化事件没有记录该次被拒绝命令的完整事件，不将模型描述当作独立系统调用证明。

## 文档与桌面界面（原型阶段）

真实 DOCX 通过 macOS textutil 转换并提取，真实文字 PDF 通过 pdftotext 提取，均核对了预期文字。未验证扫描件和复杂版式。

Electron 迁移前的浏览器原型曾验证连接 CodeLead 本地仓库、重载恢复项目、导入 Markdown PRD、发起真实业务问答和查看实际 CLI 事件。问答同时引用导入资料和实现代码，13 条引用全部通过原文核对。桌面与窄屏布局已检查。

另一次真实问答生成了 8 个节点、12 条关系的业务决策图，新增两条已核对代码引用。原型阶段已检查展开、放大和完整条件列表。源文档对话框打开了导入文档的实际第 5–6 行。原型浏览器控制台没有捕获到运行错误。

## 尚未构成的证明

合成测试不等于真实用户项目试点。Cursor、Linux、Windows、云端部署、文件级读取排除、正式开源许可及发布均未验证或未实施。代码审查和验收分析仍可能遗漏问题，最终交付需要人工确认。

## Electron 桌面迁移

`npm run check` 与 `npm run build` 通过。Electron 44.9.0 的 Apple Silicon 官方发行包 SHA-256 与依赖内上游校验清单相符。Electron main 进程已启动，旧端口 `127.0.0.1:4310` 无监听。当前 macOS 锁屏，桌面自动化无法检查窗口、选择是否迁移旧 `.codelead` 数据或操作系统文件选择器；这些项目须在解锁后的首次启动中确认。

## 2026-10-19 统一运行时与供应商/模型分离

本次将编码从外部 CLI 移入统一 SDK 运行时，删除 Codex/Kimi CLI 管理器、协议适配、进程探测与登录界面；Provider 管理页负责账号连接，工作台下拉框负责选择任务模型。认证链接绑定当前 provider，避免并行/误操作时打开其他供应商链接。编码 shell 命令仍由 Electron 原生对话框逐条授权。

`npm run check`、`npm run build` 和 `node --check web/app.js` 通过。本次没有运行自动测试，也没有发起模型请求或桌面端人工交互；因此真实编码链路、供应商 UI 交互和端到端任务尚未由本次变更重新验收。此前记录中的 CLI/Pi 组合方案和测试结果属于历史验证。

## 2026-10-19 前端规范与全局设置

新增 `docs/frontend-guidelines.md`，依据 Apple HIG、VS Code、Cursor、Fluent 2 和 WAI 官方资料约定信息归属、文案密度、设计 token、设置弹窗、反馈和可访问性。`web/AGENTS.md` 将它设为前端改动的必读规范。

移除输入框常驻提示、页面口号和重复副标签。模型与思考等级保存成功后直接更新选中值。供应商管理移入全局设置弹窗，按已连接与未连接分组，提供搜索和认证操作。设置、模型和思考菜单只在相关状态变化时更新内容，避免定时轮询重建按钮。

`npm run check`、`npm run build`、前端语法检查和 renderer 元素引用检查通过。在实际 Electron 窗口验证：真实认证配置显示为 2 个已连接、40 个未连接；搜索 Anthropic 后仅显示匹配项；启动 API Key 认证后安全输入框获得焦点，取消后表单收起；Escape 关闭设置并恢复焦点；`⌘,` 打开设置；思考等级 Low → High → Low 均直接更新，无成功通知，已恢复原设置。

本次未填写任何密钥、未发起模型推理，也未重新验证真实令牌或额度。已有认证配置和连接状态不等同于账号可用性证明。

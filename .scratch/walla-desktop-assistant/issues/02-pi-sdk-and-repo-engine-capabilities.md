# 调研 Pi SDK 与现有引擎对多能力工具、扩展与并发的支撑边界

Type: research
Status: resolved

## Question

基于仓库真实代码（`src/pi/`、`src/core/`、`src/storage/`、`package.json`）及本地安装的 `@mariozechner/pi-coding-agent`（`1.6.0`）类型定义与源码，查明现有底座支撑 L2 桌面个人助手的一手事实：

1. Pi SDK 工具与能力机制：`@mariozechner/pi-coding-agent` 原生支持哪些工具/文件/Shell/Extension/MCP/多模态图片输入（截图上下文传入模型）能力，以及 `src/pi/pi-session.ts` 当前如何注册与过滤工具；
2. 技能与扩展体系：`src/pi/agent-skills.ts` 与 `agent-skill-catalog.ts` 当前的加载、声明与安全边界，支持用户自定义本地 Skill 或接入 MCP 时的现状缺口；
3. 并发与进程隔离：`Workbench`（`src/core/workbench.ts`）与 `resident-worker.ts` / `pi-worker.ts` 目前的单任务锁与会话生命周期机制，放开为 2–4 任务并发时的关键瓶颈；
4. 存储与契约耦合：`src/storage/`（SQLite v8 `store.ts` / `agent-store.ts` / `domain.ts`）对「单任务绑定固定 Browser Agent」的硬编码耦合点，以及保留用户认证与历史用量账本的隔离边界。

## Answer

已完成对仓库一手代码及本地安装 `@earendil-works/pi-coding-agent`（`1.6.0`）/ `@earendil-works/pi-ai`（`1.6.0`）声明与源码的核查，详见调研报告 [02-pi-sdk-and-repo-engine-capabilities.md](../research/02-pi-sdk-and-repo-engine-capabilities.md)：

1. **Pi SDK 与工具/多模态现状**：SDK 原生提供 `read`/`bash`/`powershell`/`edit`/`write`/`grep`/`find`/`ls`（均支持自定义 `operations` 代理）、`DefaultResourceLoader` 扩展、`createMcpExtension`（stdio/streamable-http + `codemode`/`deferred`/`direct`/`hidden` 分级暴露）及 `ImageContent` 多模态输入（`session.prompt(..., { images })` 与工具返回 image 块）；但 `src/pi/pi-session.ts` 当前以 `noTools: 'builtin'` + 空 `ResourceLoader` 全屏蔽内置工具、MCP 与本地发现，且浏览器截图仅落盘返回文件名，模型推理侧不可见图像内容。
2. **Skill 与扩展缺口**：`agent-skill-catalog.ts` / `agent-skills.ts` / `workspace-contract.ts` 将技能硬编码为 4 个固定 `SkillId` 与纯文本内联，缺少 `loadSkills` 规范发现、Skill 附属文件/脚本读取通道，以及 `ProjectTrustStore` / MCP 配置与宿主工具审批契约。
3. **2–4 任务并发瓶颈**：`Workbench.#residents` 上限已为 4，核心阻塞在于 `#hasExecuting()`（`#active.size > 0`）的全局单任务锁（连 `waiting` 人工等待态也占锁）、`PiHost`/`Workbench.isBusy()` 对设置的全局锁，以及 `BrowserBridgeServer` 缺少按任务/标签页排他归属导致的共享 `tabId` 断连与焦点争夺。
4. **存储与隔离边界**：`workspace-contract.ts` / `workspace-store.ts` / `domain.ts` 把任务参与者硬编码为 `Browser Agent` 固定快照，且 `store.ts` v8 无增量迁移机制；`data/pi/`（`settings.json`、`auth.json` 等）与无外键的 `usage_records` 账本已形成天然隔离边界，后续 v9+ 迁移须严禁删库并兼容旧快照读取。

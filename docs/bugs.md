# WALLA 未关闭缺陷与延后工程债务台账

> 仅保留当前仍待修复的缺陷与已拍板延后的工程债务；全量明细与定位行号见 [summary.md](../.scratch/walla-full-audit/summary.md)，逐项裁决基线见 [decisions.md](../.scratch/walla-full-audit/decisions.md)，历史已关闭条目（含 `0eba8ad` Pre-Wave 3 四轨修复包）归档于 [tasks/todo.md](../tasks/todo.md) 与 Git 历史。

## 一、已登记延后工程债务（Q1 大模块拆分与 16 项 `P2-C`）

> 以下项已按 Q1/Q5/Q6 明确从 Pre-Wave 3 修复包移出，避免阻塞 Wave 3；后续 Agent 触及对应波次或专项打磨时须按触发时机认领核销。

### 1. 挂靠 Wave 3–7 的结构拆分与跨波次债务（4 项 `P2-C` + 2 项跨平台余项）

- **`[S05-12]`（Wave 3 / Wave 4）**：`src/electron/host-app.ts`（1,328 行职责拆分：抽离语音编排、`Home` 解析、窗口/权限职责）及剩余死代码（`reclampToDisplay`、`getStagedImages`）；死事件 `'escape-hint'`/`handleCompanionEscape` 随 Pre-Wave 3 Track 3 清理。
- **`[S02-14]`（Wave 4 / Wave 5）**：`src/core/workbench.ts`（1,107 行）绕过 `CapabilityHub` 硬耦合 `#screen` 与 `BrowserTargetContext`。
- **`[S03-5]`（Wave 6）**：`src/storage/{workspace-view,agent-store,workspace-store}.ts` 的 `workspace()`/`taskSummary()`/`taskDetail()` N+1 SQLite 查询与重复 `eventsForRun` 批量化。
- **`[S10-8]`（Wave 7）**：`scripts/oauth-page.mjs` 品牌文案 `CodeLead → WALLA` 与 `escapeHtml` 字符串强转（`check-pi-sdk.mjs` 多哈希匹配已修复并加锁）。
- **`[S02-7]` / `[S06-15]` 跨平台余项（Wave 7+）**：Windows/非 POSIX 下的 `recoverAgentProcess` 进程探测与 `ScreenCapability` 路径归一化（macOS/POSIX 部分已进 Pre-Wave 3 Track 1）。
- *注：10 项 `W3+` 架构前置项已按波次直接写入 [tasks/todo.md](../tasks/todo.md) 各 Wave「前置解耦与消债门禁」。*

### 2. 独立打磨 / 重构债务池（12 项 `P2-C`）

- **`[S01-8]`**（`src/pi/{pi-agent,pi-auth}.ts`）：单供应商刷新仍强拉 OpenAI OAuth、`probePiModel` 丢 `error.cause`、`pi-auth` 漏 Anthropic/`EADDRINUSE` 映射 — **触发时机**：Pi 供应商认证/探测改动时。
- **`[S02-10]`**（`src/core/execution-scheduler.ts`）：`resume()` 重置整段 `timeoutMinutes` 而非剩余预算、异常前先设定时器与 abort 后可重装 — **触发时机**：调度器改造或 Wave 6 并发准备时。
- **`[S03-7]`**（`src/storage/workspace-store.ts`）：`usage().byTask` 对已重命名活跃任务仍展示插入时旧 `task_title` — **触发时机**：用量统计或存储层调整时。
- **`[S05-8]`**（`src/electron/{host-app,ipc-actions}.ts`）：`#syncVoiceHotkey()` 冲突高频重试注册、保存伴侣快捷键阻塞等待 2s Helper 权限探针 — **触发时机**：热键/设置交互专项打磨时。
- **`[S08-6]`**（`src/renderer/workbench/TaskSidebar.tsx`）：方向键跨分组越序与抢重命名框、FIFO 未同步、归档搜索缺口与并发风暴、拖拽监听卸载泄漏、重命名缺失 160 字/IME 守卫与删除报错遮挡 — **触发时机**：工作台列表专项打磨或 Wave 3 多任务列表改版前。
- **`[S09-6]`**（`src/renderer/settings/ModelUsageSection.tsx`）：拆分 782 行单文件为供应商目录/默认模型/用量三块，补齐 `testProviderConnection`/`loadUsage` 并发竞态与快捷日期预设禁用 — **触发时机**：设置页重构或 Wave 6 用量账本改版时。
- **`[S09-9]`**（`src/renderer/settings/ScreenSettingsSection.tsx`）：`refresh()` 缺序列/卸载守卫且 `saving` 时可刷新覆盖 — **触发时机**：Wave 4 看屏设置改版前。
- **`[S09-10]`**（`src/renderer/components/{SafeMarkdown,ai-elements/message}.tsx`、`src/renderer/settings/BrowserSection.tsx`）：`navigator.clipboard?.writeText` 守卫与定时器清理、空消息复制按钮禁用 — **触发时机**：Markdown/消息组件打磨时。
- **`[S09-12]`**（`src/renderer/settings/SettingsView.tsx`）：浅色模式图标色（`#8A9BB0`/`#5B93D6`）对比度打磨（漂移色 `rgba(224,138,26,0.16)` 已替换为 `--accent-soft` 并纳入 `DRIFTED_COLOR_RE` 护栏） — **触发时机**：设置页视觉走查或对比度护栏扩展时。
- **`[S09-13]`**（`src/renderer/components/{ui/*,ai-elements/prompt-input.tsx}`）：`ui/*` 15 个未用导出、`Alert` 圆角与 `--danger-border` 一致性、`Progress` ARIA 钳位、`BrowserContextPicker` `focus-visible` 环 — **触发时机**：UI 原语清理专项时。
- **`[S10-7]`**（`package.json`）：移除未用 `@tanstack/react-query`、精确锁定 `playwright` 与 `playwright-core` 小版本、更新产品描述 — **触发时机**：Wave 7 打包收口或依赖升级批。
- **`[S10-11]`**（`scripts/run-headless-tests.mjs`）：`test/` 子目录（如 `test/ui/` 外层若新增非 UI 测试）仍依赖非递归扫描（`scripts/*.mjs` 已接入 `tsconfig.scripts.json` + `npm run check`） — **触发时机**：新增测试子目录或 CI 工具链扩展时。

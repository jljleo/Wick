# WALLA 全仓审计裁决与修复包基线（`0eba8ad`）

- **审计输入**：[summary.md](./summary.md)（全仓 153/153 文件只读审计与跨层合议，[01](./research/01-pi-runtime.md)–[10](./research/10-scripts-build-ci.md)）
- **决策来源**：`/grill-with-docs` Round 1–2 访谈全量确认（`2026-12-08`）
- **核心下游用途**：作为 Pre-Wave 3 修复包 `/to-spec` → `/to-tickets` → `/implement-spec` 的唯一裁决基线，同时将延后项绑定至 [tasks/todo.md](../../tasks/todo.md) 与 [docs/bugs.md](../../docs/bugs.md) 供后续波次 Agent 自动拾取。

---

## 一、Round 1–2 关键裁决冻结（Q1–Q12）

| 议题 | 裁决结论 | 核心影响范围 |
| --- | --- | --- |
| **Q1 治理深度** | **清零全部 47 P1 + 定向抽取 4 处 Composer 共享层**（粘贴/拖放、网页选择、`getTaskSubmission` 对账、`Home` 解析，顺带吸收 `S07-10+S08-11`）；`HostApp`（1,328 行）、`Workbench`（1,107 行）、`ModelUsageSection`（782 行）深层拆分留给 Wave 3–6 / 债务池自然演进。 | Renderer 4 处输入表面；避免提前硬拆与 Wave 3 返工 |
| **Q2 / Q7 `[X-1]` 模型隔离契约** | **严格分离「全局默认」与「单会话切换」**，在 `ipc-manifest.ts` 拆出独立 `selectTaskModel({ taskId, provider, model, thinkingLevel })` IPC（`69 → 70`，`syncScope: 'workspace'`）；带 `taskId`（含已有 `Task` 与 `Home`）只校验目标会话非运行态并更新其自身配置，**绝不写盘 `data/pi/settings.json`**、不受其他运行中任务阻塞；不带 `taskId` 仅由「设置页」与「新建空白草稿」调用 `selectModel` 修改全局默认。 | `ipc-manifest.ts`、`ipc-actions.ts`、`ComposerModelPicker.tsx`、`SettingsView.tsx`、`ModelUsageSection.tsx` |
| **Q3 `Home` 止血策略** | 在 `PermanentChatView` **最小闭环止血**：挂载 `<InterventionPanel>` 与活跃 Run 停止/暂停/浏览器核对控件，并将 `home` 阻塞态纳入 `targetBlocked`（消除 `S08-1` 永久死锁）；同步修 `[X-2]` 语音目标路由与 `S08-10` 术语对齐（`WALLA · 专属对话` / `待处理事项`）。 | `PermanentChatView.tsx`、`host-app.ts`、`IslandDrawer.tsx`、`TaskComposer.tsx` |
| **Q4 47 P1 准入底线** | **47 / 47 项 P1 全数进入本轮修复包**。`S03-3` 保留在 P1 修复；`S02-7` 立刻修复 macOS/POSIX 下的 `--goallead-agent` 匹配、`ps` 逻辑反转与 `ESRCH` 复查，仅将 Windows/非 POSIX 进程探测留给跨平台波次。 | 全部 47 项 P1 |
| **Q5 / Q11 66 P2 三层分割** | 精确切分为 **22 项 P2-A（硬债必带）+ 28 项 P2-B（同文件顺手收口）+ 16 项 P2-C（延后至 Wave 3–7 或独立债务池）= 66 项**。 | 见第二节全量分桶表 |
| **Q6 12 W3+ 与规则/ADR 落点** | **轻量吸纳 2 项**：`S06-15`（将 `ScreenCapability.dispose()` 接入 `Workbench.shutdown()` 清理 30m 定时器）与 `S03-10` 防呆（`Store` 校验 `targetVersion` 正整数 + [docs/architecture.md](../../docs/architecture.md) 明文标红事务外关外键）；其余 10 项作为 **Pre-Wave 3–7 前置门禁**写入 [tasks/todo.md](../../tasks/todo.md)。不新开 ADR-0005；修订 [CODING_STANDARDS.md](../../CODING_STANDARDS.md)、[GLOSSARY.md](../../GLOSSARY.md)、[docs/architecture.md](../../docs/architecture.md) 与 [ADR-0004](../../docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md)。 | 12 项 W3+、核心工程文档与术语表 |
| **Q8 `S01-4(3)` 与 `S01-3+S02-5` 协议细节** | ① 不可恢复 `stopReason === 'length'` 显式标为 `failed`（提示「回复超出单次长度上限已被截断，可让 WALLA 继续」）并**保留已生成部分正文**，不新增自定义 Run 状态枚举。② 在 `agent_turn`（`agent-protocol.ts`）与 `pi-session.ts` 拆出独立受限字段 `contextPrompt: z.string().max(4000).optional()`，保持用户正文 `text` 20,000 字上限不变。 | `agent-protocol.ts`、`workbench.ts`、`pi-session.ts` |
| **Q9 `S05-2` 拖拽迟滞与 `S07-4+S09-11` 透明画布** | ① `S05-2` 采用双态迟滞唤醒区：未唤醒维持 `48px`，进入 `dragInWakeZone = true` 后对当前活跃屏扩至覆盖投放卡片底缘（约 `Math.max(136, safeAreaTop + 100)` px），离开或松手立即缩回 `48px`。② `S07-4+S09-11` 在 `companion.css` 统一 `html:has(.companion-root) [role="dialog"]` 透明遮罩与 `--island-safe-top` 约束；伴侣窗 `startupError` 与 `ErrorBoundary` 留在 `.companion-root.island-root` 顶部紧凑 `.island-shell` 并释放点击穿透。 | `island-machine.ts`、`window-topology.ts`、`companion.css`、`App.tsx`、`ErrorBoundary.tsx` |
| **Q10 `S10-2` 三分最小权限** | 采用**三分 `entitlements` 最小权限方案**（保持本地 `identity: null` 无签名打包不受阻）：① `build/entitlements.mac.plist`（主进程 `.app`）：保留 `device.audio-input`、`allow-jit`、`disable-library-validation`，剥除 `allow-unsigned-executable-memory`；② `build/entitlements.mac.inherit.plist`（Renderer / GPU / UtilityProcess 继承）：仅保留 `allow-jit` + `disable-library-validation`（供 `voice-worker` 加载 `sherpa-onnx`），**严禁 `device.audio-input` 与 `allow-unsigned-executable-memory`**；③ `build/entitlements.helper.plist`（专供 `Contents/Resources/native/walla-helper`）：**仅含 `device.audio-input`**。 | `build/*.plist`、`electron-builder.yml`、`scripts/package-smoke.mjs`、签名钩子/配置 |
| **Q12 文档同步边界** | 严守不把未实现写成已实现：`docs/architecture.md` 仅更正事实偏差（`68 → 69` IPC、`gh-proxy.com` 镜像、`v8→v9` 外键迁移红线）；第 70 通道 `selectTaskModel` 与三分 plist 仅记于本裁决总表（`ADR-0004` 标明 pending implementation），待实施落地后再同步架构文档。 | 7 份文档与 `.scratch/` 账本 |

---

## 二、全量条目裁决分桶清单

### 1. Bucket 1：立刻修 — 47 项 P1（含跨层 `[X-1]`/`[X-2]`）

- **跨层主链路（5 项）**：`[X-1]`、`[X-2]`、`[S01-3 + S02-5]`、`[S02-3 + S06-5]`、`[S03-2 + S01-5(attr)]`
- **Pi 运行时（3 项）**：`S01-1`、`S01-2`、`S01-4`
- **Core 与存储（7 项）**：`S02-1`、`S02-2`、`S02-4`、`S02-7`（POSIX/macOS 立即修；Windows 探测余项入延后）、`S02-8`、`S03-1`、`S03-3`
- **浏览器与扩展（3 项）**：`S04-1`、`S04-2`、`S04-3`
- **Electron 宿主、语音与 Swift Helper（11 项）**：`S05-1`、`S05-2`、`S05-3`、`S05-4`、`S05-5`、`S06-1`、`S06-2`、`S06-3`、`S06-4`、`S06-6`、`S06-7`
- **Renderer 状态、灵动岛、工作台与设置（14 项）**：`S07-1`、`S07-2`、`S07-3`、`[S07-4 + S09-11]`、`[S07-5 + S09-7(unmount)]`、`S08-1`、`S08-2`、`S08-3`、`S08-4`、`S08-5`、`S09-1`、`S09-2`、`S09-3`、`S09-4`
- **工程脚本、打包与权限（4 项）**：`S10-1`、`S10-2`、`S10-3`、`S10-4`

### 2. Bucket 2：66 项 P2 精确归属（`22 P2-A + 28 P2-B + 16 P2-C`）

#### A. P2-A 必带硬债（22 项，强制随修复包关闭）
| 分类 | 条目编号 | 核心处置要点 |
| --- | --- | --- |
| 安全 / 脱敏 / 契约（10） | `S01-10`, `S01-12`, `S02-13`, `S03-9`, `S04-4`, `S04-6`, `S04-7`, `S04-8`, `S05-11`, `S06-14` | Schema `.strict()` 与 `safeUrl` 补全；复用 `redact` 并强化深层日志脱敏与 `0o600`；消除无 `Origin` 绕过、`runtimeEnabling` 泄漏、`Target.disposeBrowserContext` 漏拦、帧上限晚检与 `tar` 预检/嵌套解压缺陷；规整 `GOALLEAD_DEV_CSP_NONCE=""` 与 `syncWorkspace` 节流 |
| 事务 / 语音 / 核心稳定（8） | `S02-6`, `S03-4`, `S03-6`, `S05-9`, `[X-3]`, `S06-8`, `S06-9`, `S06-12` | `!live` 建 Turn 与待办终态原子同事务；`busy_timeout=5000`/`synchronous=NORMAL` 与 `isTransaction` 守卫；`S05-9` 随 `[X-1]` 消解；`transcribing`/粘滞错误保留 `Esc` 与 `activeSttTier === 'native'` 守卫；左右 Option 设备掩码分离；Swift tap 线程去 `stdout` 同步写与尾音刷新；`initStt` 不驱逐 Kokoro TTS |
| 假绿门禁 / 打包（4） | `S10-5`, `S10-6`, `S10-9`, `S10-10` | macOS CI 补跑 `check`/`build`/`voice-worker`/`companion-window`/`package:smoke`；`app.asar` 剔除重复 `walla-helper` 与 `.DS_Store`；补全 `check-ui-guardrails` / `check-pi-sdk` 正则与前缀构建检；`ui-smoke.mjs` `finally` 关 Electron 并全覆盖 7 个设置标签页横向溢出校验 |

#### B. P2-B 同文件顺手收口（28 项，随对应文件改动一并关闭）
- **结构/术语（2 项）**：`S07-10 + S08-11`（4 处 Composer 共享 hook/对账/相对时间抽取 + 清理死事件 `'escape-hint'`/`handleCompanionEscape`、`clearVoiceDraft` 与 4 组死 CSS）、`S08-10`（统一 `WALLA · 专属对话` 与 `待处理事项`）。
- **Pi / Core / Storage / Browser（9 项）**：`S01-5`（`compaction_*`/`auto_retry_*` 状态与 `abort().catch()`）、`S01-6`（`openPromise` 等待与 1000 字截断）、`S01-7`（`dismissAuth` `'cancelling'` 守卫、`wx` 写入与 `shutdown` 监听器）、`S01-9`（工具错误 `isError: true`）、`S02-9`、`S02-11`、`S02-12`、`S03-8`、`S04-5`。
- **Electron / Voice（7 项）**：`S05-6`、`S05-7`、`S05-10`、`S05-13`、`S06-10`、`S06-11`、`S06-13`。
- **Renderer（10 项）**：`S07-6`、`S07-7`、`S07-8`、`S07-9`、`S08-7`、`S08-8`、`S08-9`、`S09-5`、`S09-7`（余项字数拦截）、`S09-8`。

#### C. P2-C 延后债务（16 项，已挂靠 [tasks/todo.md](../../tasks/todo.md) 与 [docs/bugs.md](../../docs/bugs.md)）
- **绑定 Wave 3–7 演进（4 项）**：
  1. `S05-12`（Wave 3/4）：拆分 1,328 行 `HostApp`（语音编排、`Home` 解析）与剩余死代码（`reclampToDisplay`、`getStagedImages`）；死事件 `'escape-hint'`/`handleCompanionEscape` 已由 `S07-10` 顺手清理。
  2. `S02-14`（Wave 4/5）：拆分 1,107 行 `Workbench` 对 `#screen`/`BrowserTargetContext` 的硬耦合，收敛到 `CapabilityHub`。
  3. `S03-5`（Wave 6）：`workspace()` / `taskSummary()` / `taskDetail()` N+1 查询与重复 `eventsForRun` 批量化。
  4. `S10-8`（Wave 7）：`scripts/oauth-page.mjs` 品牌改名 `WALLA`（含 `escapeHtml` 强转与 `check-pi-sdk` 双哈希匹配）。
- **独立打磨/重构债务池（12 项）**：
  - `S01-8`（单供应商刷新跳过强制 OpenAI OAuth 拉取 + `probePiModel` `error.cause` + Anthropic/EADDRINUSE 报错映射）
  - `S02-10`（`ExecutionScheduler.resume()` 剩余时间预算精确计算与防重装守卫）
  - `S03-7`（`usage().byTask` 对已重命名活跃任务同步现行标题）
  - `S05-8`（`#syncVoiceHotkey` 冲突防高频重试 + 设置保存免 2s 权限探针）
  - `S08-6`（`TaskSidebar` 分组键盘顺序、FIFO 队列同步、归档正文搜索/限流并发、卸载清理与删除弹窗错误位置）
  - `S09-6`（拆分 782 行 `ModelUsageSection` + `testProviderConnection`/`loadUsage` 竞态与预设禁用）
  - `S09-9`（`ScreenSettingsSection.refresh()` 序列/卸载守卫与保存期禁用）
  - `S09-10`（`SafeMarkdown`/`BrowserSection` `navigator.clipboard?.writeText` 守卫与清理、`Message` 空消息复制）
  - `S09-12`（`SettingsView` 漂移色 `rgba(224,138,26,0.16)` 与浅色对比度图标微调）
  - `S09-13`（清理 `ui/*` 15 个未使用导出、`Alert`/`Progress`/`BrowserContextPicker` 样式微调）
  - `S10-7`（移除未用 `@tanstack/react-query`、锁死 `playwright` 版本、更新 `package.json` 描述）
  - `S10-11`（`tsconfig.json` `scripts/**/*.ts` 覆盖 `.mjs`/`.js` 类型检查与 `test/` 递归扫描）

---

## 三、Pre-Wave 3 修复包四轨编排（供 `/to-spec` → `/to-tickets` 消费）

1. **Track 1 — Pi / Core / Storage / Browser 底座**
   - **P1**：`[S01-3 + S02-5]`、`[S02-3 + S06-5]`、`[S03-2 + S01-5(attr)]`、`S01-1`、`S01-2`、`S01-4`、`S02-1`、`S02-2`、`S02-4`、`S02-7`（POSIX/macOS）、`S02-8`、`S03-1`、`S03-3`、`S04-1`、`S04-2`、`S04-3`
   - **P2-A/B & W3+ 轻量**：`S01-5..7/9/10/12`、`S02-6/9/11..13`、`S03-4/6/8/9`、`S04-4..8`、`S06-15`（仅 `ScreenCapability.dispose()` 接入 `Workbench.shutdown()`）、`S03-10`（`targetVersion` 正整数校验）
2. **Track 2 — Electron 宿主 / Voice / Swift Helper + 后端模型隔离契约**
   - **P1**：`[X-1]` 后端（`selectTaskModel` 独立第 70 通道 + `selectModel` 纯全局收窄）、`S05-1`、`S05-2`、`S05-3`、`S05-4`、`S05-5`、`S06-1`、`S06-2`、`S06-3`、`S06-4`、`S06-6`、`S06-7`
   - **P2-A/B**：`S05-6/7/9/10/11/13`、`[X-3]`、`S06-8..14`
3. **Track 3 — Renderer 共享 Composer / 灵动岛 / 工作台 / 设置**
   - **架构抽取**：4 套输入表面共享 `useImagePasteDrop`、`useBrowserChoices`、统一提交/创建对账与 `Home` 标题解析（吸收 `S07-10 + S08-11` 与 `S08-10`）
   - **P1**：`[X-1]` 前端、`[X-2]`、`S07-1..3`、`[S07-4 + S09-11]`、`[S07-5 + S09-7(unmount)]`、`S08-1..5`（含 `Home` 止血挂载 `<InterventionPanel>` 与停止/暂停/核对控件）、`S09-1..4`
   - **P2-A/B**：`S07-6..9`、`S08-7..9`、`S09-5/7/8`
4. **Track 4 — 权限三分 / 打包 / 诊断 / 护栏 / CI 与全量验真**
   - **P1**：`S10-1`、`S10-2`（三分 `entitlements` plist）、`S10-3`、`S10-4`
   - **P2-A**：`S10-5`、`S10-6`、`S10-9`、`S10-10`
   - **收口门禁**：新增 `scripts/check-ui-guardrails.mjs` 对应静态护栏 + 串行全量验证（`npm run check`、`npm run build`、`npm test`、双主题 `smoke:ui` 全分辨率截图目检、`npm run smoke:voice`、`npm run package:dir && npm run package:smoke`、`git diff --check`），逐 Track 核销 [docs/bugs.md](../../docs/bugs.md) 与 [tasks/todo.md](../../tasks/todo.md)。

---

## 四、Wave 3–7 前置解耦清单（10 项 `W3+` + 波次余项）

> 本表同步锚定于 [tasks/todo.md](../../tasks/todo.md) 对应 Wave 下方，确保后续波次开工前先完成前置解耦：

- **Wave 3（`Home` 脱离、自动拆 `Task`、浏览器重审）**：
  - `S05-14` + `S08-12` + `S07-11` + `S09-14`：集中 `Home` 创建至 `Workbench`、分离独立 `Home` 模型、将 `HostApp` 单标量语音/Run/上下文槽与 Renderer 单槽 `submitted`/全局 `workspace.busy` 锁改为按会话/Run 关联；持久化 `Home ↔ Task` 引用。
  - `S01-11`：去除 `pi-session.ts` / `agent-skills.ts` 中硬编码的 `Browser Agent` 身份与固定工具列表。
  - `S04-9`（后台扩展部分）：增加后台无焦点打开标签、`WALLA` 标签组选项与 `createdTabIds` 仅清理自建临时标签。
  - `S05-12`（第一阶段）：从 1,328 行 `HostApp` 拆出语音编排与 `Home` 解析。
- **Wave 4（静默看屏、桌面操控与统一审批）**：
  - `S05-15`：建立宿主机统一热键仲裁器（收敛全球 `Escape`、语音热键与 Wave 4 `Option+Esc` 急停条及 `desktopControlActive`）。
  - `S02-14` + `S05-12`（第二阶段）：解除 1,107 行 `Workbench` 对 `#screen`/`BrowserTargetContext` 的直接耦合（收敛至 `CapabilityHub`），继续拆分 `HostApp` 窗口/权限职责。
- **Wave 5（本地文件、`Command`、`Skill` 与共享 `MCP`）**：
  - `S01-11` + `S03-11`：解除 `browserAgentSnapshotSchema` 对 `'Browser Agent'`、20 工具上限与 4 技能元组的写死；实现动态工具与 `Skill` 绑定。
  - `S02-15`（能力部分）：升级 `CapabilityHub.formatContextPrompt` 支持多源 `Context` 拼接、`peerResultSchema` 放行无返回值 `ok: true`、`resolveArtifactPath` 支持多适配器轮询。
- **Wave 6（不限并发调度、排他租约与 SQLite `v8→v9`）**：
  - `S03-10`（迁移执行）：`v8→v9` 重建 `workspace_tasks` / `task_participants` 时**必须在 `BEGIN IMMEDIATE` 事务外关闭 `PRAGMA foreign_keys=OFF`**，建新表迁数据并跑 `PRAGMA foreign_key_check` 后再重开 `ON`，严防 `ON DELETE CASCADE` 静默删历史。
  - `S03-11`（Schema/用量部分）：解除 `recordUsage()` 对 `workspace_tasks` 外键/存在性的强绑定以支持独立 `Home` 记账，消除 `storage ↔ core` 循环类型导入。
  - `S02-15` + `S07-11` + `S08-12` + `S09-14`（并发部分）：解除 `Workbench.#maxResidents = 4` 把等待态占槽的上限、解除工作台/QuickLook/抽屉的全局单锁与单槽 `submitted` 假设。
  - `S04-9`（并发租约部分）：落地 `(browserId, tabId)` 排他租约令牌。
  - `S03-5`：落盘 `workspace()` / `taskSummary()` / `taskDetail()` 批量 SQL 查询消除 N+1。
- **Wave 7（物理品牌重命名、权限引导与发布打包）**：
  - `S10-12`：构建 `universal`（`arm64` + `x86_64`）`walla-helper` 与多架构 `sherpa-onnx-*` 打包路径，按清单一次性迁移 `electron-builder.yml`、`Info.plist` 与 4 个烟测/诊断脚本中的 `GoalLead`/`com.goallead.app`/`window.goallead`。
  - `S04-9`（扩展改名）：扩展 `onInstalled` 清理遗留 `'codelead-bridge-keepalive'` 闹钟。
  - `S10-8`：迁移 `scripts/oauth-page.mjs` 品牌文案至 `WALLA` 并同步白名单哈希。
  - `S02-7` + `S06-15`（跨平台余项）：补齐 Windows/非 POSIX 的 `recoverAgentProcess` 与 `ScreenCapability` 路径归一化。

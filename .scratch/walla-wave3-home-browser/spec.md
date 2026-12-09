# WALLA Wave 3 — `Home`（专属对话）、Agent 自动拆分 `Task` 与浏览器能力重审

Status: ready-for-agent
Related ADRs: ADR-0001 Dual-Window Topology: Ambient Dynamic Island Companion + On-Demand Main Workbench; ADR-0003 Auto-Context, Hybrid Desktop Control, Voice Privacy, and Guardrails; ADR-0004 Zero-Cost Offline Voice Pipeline, Unified Host Audio, and Dual-Hotkey Routing
Domain vocabulary: GLOSSARY.md

## Problem Statement

Wave 1（顶部灵动岛与共用 Swift Helper）、Wave 2（开源零付费语音链路）与 Pre-Wave 3 全仓审计修复包均已落地，但 WALLA 的日常使用主链路仍停留在早期「手动建 `Task` + 重浏览器前台代理」形态，存在六个核心痛点：

1. **`Home` 仍伪装为普通 `Task`，且会被后台任务锁死**：目前 `Home` 只是 `window-state.json` 里记录的一个普通 `workspace_tasks` 行，分散在宿主、主工作台与灵动岛三处懒创建；只要任意后台 `Task` 在执行，全局单锁与 `workspace.busy` 就会连带锁死 `Home` 聊天与语音派单，且 `Home ↔ Task` 的跳转卡片仅存于内存 React 状态，刷新或重启即丢失。
2. **用户仍需手动决定「建不建任务」与管理任务拆分**：`Home` 输入框依赖手动「转为任务」开关或 `/task ` 前缀，无法像真正的桌面个人助手一样在自然对话中自动区分「现场直答 / 轻量快查」「自动拆出 1~N 个后台 `Task`」与「续接近期关联 `Task`」。
3. **系统提示词堆叠冗余且未按前后台角色分离**：当前所有会话共用同一份「`Browser Agent`」巨型系统提示词，规则在系统提示词、工具描述与技能说明中重复三到四遍，既违背领域术语表又拖慢 `Home` 轻对话；若为了支持自动续接而把动态任务列表拼进系统提示词，还会彻底破坏多轮对话的 Prompt Cache 前缀命中。
4. **公开网页只读查询强绑 Chrome 扩展，门槛过高**：未安装或未连接浏览器扩展的用户连读取一条公开网页正文都无法完成；而已连接扩展的 `open_tab` 默认强抢前台焦点、缺乏独立 `WALLA` 标签组视觉隔离，也未追踪自建临时标签。
5. **浏览器存在感过重、界面违背去前台化约定**：顶栏常驻「浏览器连接数」胶囊、四处输入区默认暴露手动「选择浏览器标签页」控件，给非网页任务带来持续视觉噪音，且宿主层未利用已连接 Chrome 的当前活跃标签元数据做静默感知。
6. **宿主与侧栏存在 Wave 3 前置结构债务**：宿主装配模块承担过多语音与 `Home` 编排职责、存在单标量状态槽耦合，工作台侧栏列表（`S08-6`）亦存在跨分组键盘越序、重命名缺少字数/输入法守卫及归档搜索并发问题，必须在 Wave 3 列表与导航改版时一并收口。

## Solution

以 **Wave 3** 完成「**轻前台 `Home` + 自动拆立/续接后台 `Task` + 无扩展公开网页只读 + 后台化 Chrome 扩展加速**」的完整产品闭环，同时完成审计登记的全部 Wave 3 前置解耦门禁（`S05-12`、`S05-14`、`S07-11`、`S08-12`、`S09-14`、`S01-11`、`S04-9`、`S08-6`），严守全部工程红线（零改动 CSP、SQLite 保持 `user_version = 8`、完整保留用户模型配置与历史用量、永不关闭用户浏览器或原有标签页）：

1. **一等公民 `Home` 投影与可持久化 `Home ↔ Task` 卡片**：
   - 将 `Home` 的创建与生命周期集中收归核心工作台引擎，对外输出独立的 `Home` 领域快照（不再混入普通 `Task` 列表、未读计数或待处理队列），底层兼容 SQLite v8 存储结构并完整记录用量；
   - `Home` 孵化或续接 `Task` 时，在同事务中通过向后兼容的结构化事件字段持久化 `Home ↔ Task` 引用，刷新与重启后在主工作台与灵动岛「对话」页完整还原卡片状态、实时进度、暂停/取消与跳转能力。
2. **`Home` 前台通道解耦与后台 `Task` FIFO 自动排队**：
   - 将 `Home` 轻对话通道与后台 `Task` 执行槽解耦：后台有 `Task` 运行时，`Home` 仍可随时问答、快查或继续派发新任务，消除全局 `workspace.busy` 对 `Home` 的锁死；
   - 当一次请求自动拆出多个后台 `Task` 或在已有后台任务执行期间再派新任务时，未获执行槽的后台 `Task` 自动进入宿主 FIFO 队列并投影为 `queued`（中文「排队中」），待前序任务完成、失败、取消、暂停或进入人工等待让槽后自动拉起下一个，支持随时取消排队任务（真正的多任务并行与标签排他租约按路线留至 Wave 6）。
3. **前后台角色拆分、系统提示词瘦身与 Prompt Cache 保护**：
   - 彻底清理 `Browser Agent` 旧称与多处重复堆叠规则，按单一真源将工具参数与重试细则收敛回对应工具描述；
   - 拆出两套 100% 静态冻结的系统提示词与工具集：**`Home`（轻前台伙伴）**仅挂载只读公开网页抓取、任务派发（`dispatch_tasks`）、任务续接（`continue_task`）、按需任务查询（`list_tasks`）及澄清/方案工具，彻底卸载 10 个重交互浏览器工具；**`Task`（后台执行体）**挂载公开网页抓取、浏览器交互工具集、人机协同与技能加载工具；
   - 近期活跃/刚完成 `Task` 摘要（最多 5 条）与已连接 Chrome 前台活跃标签元数据绝不注入系统提示词，也不写进持久化会话历史，而是通过当轮上下文投影钩子仅附加在当前最新一条用户消息尾部，确保系统提示词、工具定义与全部历史轮次稳定命中 Prompt Cache。
4. **一键「改为新任务」纠偏与透明语音回执**：
   - 面对自动续接生成的 `Home` 回执卡，提供一键「改为新任务」纠偏：若刚触发的续接轮次仍在排队或执行中，宿主先取消该轮次，再以原始用户消息与原附带图片/上下文新开独立 `Task` 入队；若旧轮次已结束，则保留历史结果不动并以原请求新开独立 `Task`；
   - 全局语音热键继续路由到 `Home`：现场直答沿用确定性短句播报，派发或续接后台任务仅播报一句极短回执（如「已为你启动 2 个后台任务」）；具体 `Task` 详情页内麦克风仍定向发往该 `Task`。
5. **主进程无扩展公开网页只读能力与 Chrome 扩展后台化**：
   - 在能力中枢新增主进程只读公开网页抓取适配器（纯原生 HTTP 抓取与轻量正文/标题/链接提取，零无头浏览器依赖、零 CSP 放宽），内置严格 `http:`/`https:` 校验、DNS 解析后私网/环回/链路本地/云元数据 IP 拦截、重定向逐跳复检、15 秒超时与 5 MiB 响应上限；遇登录墙、反爬或空壳动态页面返回结构化升级原因；
   - 升级 Chrome 扩展增加最小 `tabGroups` 权限，`open_tab` 支持后台无焦点打开并自动归入独立的彩色 `WALLA` 标签组（不支持时静默降级）；按会话追踪 WALLA 自建及点击衍生的标签页集合，仅在任务正常成功且无需人工核对时按规则清理自建中间临时标签，绝不关闭用户原有标签页或浏览器进程；保留扩展上报的当前聚焦窗口活跃标签元数据供宿主静默感知。
6. **彻底去前台化 UI 收口与侧栏债务核销**：
   - 移除顶栏常驻「浏览器连接数」胶囊、四处输入区的手动「选择浏览器标签页」控件，以及 `Home` 的手动「转为任务」开关与 `/task ` 前缀；保留侧栏低调的「`+` 新建任务」与快捷键手动兜底，保留全输入区看屏与传图；
   - 仅当任务或网页抓取因需要登录态/动态交互受阻且扩展未连接时，展示一次性的温和配对引导入口，平时零打扰；同步修复侧栏列表的全部交互与健壮性缺陷（`S08-6`）。

## User Stories

1. As a user chatting in `Home`（WALLA · 专属对话）with a quick question or on-the-spot judgment, I want WALLA to answer directly in `Home` without creating a background `Task`, so that casual conversations stay fast and clutter-free.
2. As a user asking `Home` to look up a single public web page without installing any Chrome extension, I want WALLA to fetch and summarize that page directly via built-in read-only web fetch, so that public web reading works out of the box on day one.
3. As a user giving `Home` a multi-step, batch, interactive-web, or deliverable-oriented request, I want WALLA to automatically spawn 1~N flat background `Task`s immediately and show trackable status cards inline inside `Home`, so that I do not have to manually create tasks or toggle a mode switch.
4. As a user whose request spawns 2 or more background `Task`s at once, I want the first task to start immediately while the rest enter a visible `queued`（排队中）FIFO queue and start automatically as soon as the active task completes, pauses, fails, cancels, or waits for intervention, so that multi-task batches progress predictably without manual babysitting.
5. As a user with a background `Task` currently running, I want to continue asking questions or dispatching new tasks in `Home` without being blocked by a global busy lock, so that WALLA stays responsive as my foreground companion.
6. As a user viewing a queued task in `Home`, the Main Workbench sidebar, or the Dynamic Island drawer, I want to clearly distinguish `queued`（排队中）from `running`（执行中）and cancel a queued task at any time before it starts, so that I stay in full control of pending work.
7. As a user sending a follow-up in `Home` that clearly relates to a recent active or just-completed `Task`, I want WALLA to automatically route that follow-up into the matching `Task` as a new `Run` and show a concise receipt card in `Home`, so that continuous work stays grouped together naturally.
8. As a user whose follow-up in `Home` was auto-continued into an existing `Task` when I actually wanted a fresh task, I want a one-click「改为新任务」button on the `Home` receipt card that cancels the just-triggered queued/running follow-up `Run` (or preserves an already-finished `Run`) and immediately creates and queues a brand-new `Task` with my original prompt and attachments, so that routing mistakes are effortless to correct.
9. As a user giving `Home` an ambiguous or high-consequence request, I want WALLA to clarify via structured questions or propose a `Plan` before spawning irreversible work, so that automation never runs off with wrong assumptions.
10. As a user restarting WALLA or switching between the Main Workbench `Home` view and the Dynamic Island「对话」tab, I want all previously spawned or continued `Home ↔ Task` status cards to persist and stay live-synced with each task's current status, so that I never lose track of work delegated from `Home`.
11. As a user clicking a `Home ↔ Task` card in either the Main Workbench or the Dynamic Island, I want to jump directly to that `Task` (and pause or cancel it inline when active or queued), so that navigating from conversation to execution is one click.
12. As a user typing inside a specific `Task` detail view in the Main Workbench, I want my message to always stay strictly bound to that `Task` without triggering global `Home` task splitting, so that per-task deep work remains isolated.
13. As a user who still wants to manually create a blank task, I want to keep the understated sidebar「`+` 新建任务」button and `Cmd/Ctrl+N` shortcut without cluttering the `Home` composer with manual task toggles or `/task ` prefixes, so that power-user fallback remains available without cognitive overhead.
14. As a user having a long multi-turn conversation in `Home`, I want dynamic recent task statuses and active Chrome tab summaries to never mutate the static system prompt or pollute persisted conversation history, so that provider prompt caching remains intact and token costs stay low.
15. As a user interacting with WALLA across `Home` and `Task`, I want WALLA to identify itself consistently as WALLA (never `Browser Agent`) with concise, non-repetitive instructions tailored to its role, so that responses are sharper and cheaper.
16. As a user reading public web pages via built-in `web_fetch`, I want the host to block non-HTTP(S) schemes, credentialed URLs, loopback/private/link-local/cloud-metadata IP targets (including across redirects), oversized responses (> 5 MiB), and hung requests (> 15 s), while keeping Renderer CSP `connect-src 'none'` untouched, so that read-only web access cannot become an SSRF or data-exfiltration vector.
17. As a user whose `web_fetch` request hits a login wall, anti-bot challenge, or empty client-rendered SPA shell, I want WALLA to receive a structured escalation signal and automatically route to my connected Chrome extension in the background—or show a single gentle「前往设置配对浏览器扩展」prompt if no extension is connected—so that failures degrade gracefully without nagging.
18. As a user with the Chrome extension paired, I want background `Task`s opening web pages to create non-focused background tabs inside a distinct colored `WALLA` Chrome Tab Group without stealing my active browser tab focus, so that WALLA works invisibly alongside my browsing.
19. As a user running a background browser task on a Chromium browser that does not expose `chrome.tabGroups`, I want background tab creation to degrade silently to normal background tabs without crashing or failing the task, so that compatibility stays solid.
20. As a user finishing a successful background browser task that does not require review, I want WALLA to automatically clean up only the temporary intermediate tabs it created itself—while preserving tabs on stop/cancel/failure/`needs_review` and never closing my own tabs or browser process—so that my browser stays tidy and safe.
21. As a user with the Chrome extension connected and an active web page open in my focused Chrome window, I want WALLA to silently sense that active tab's URL and title when relevant without requiring me to manually pick a tab from a dropdown, so that context feels automatic.
22. As a user opening the Main Workbench or Dynamic Island drawer, I want the persistent top-bar browser connection pill and the manual browser tab pickers in all four composers removed, while keeping look-screen, image paste/drop, and browser settings management intact, so that the UI stays calm and uncluttered.
23. As a user using the global voice hotkey (Right `Option`) to speak to WALLA, I want casual voice replies in `Home` to keep short spoken feedback ("echo voice with voice") while voice requests that dispatch or continue background tasks speak only a crisp confirmation receipt, so that voice interaction stays concise.
24. As a user speaking via the microphone button inside a specific `Task` detail composer, I want my spoken prompt to target that exact `Task` without interfering with concurrent `Home` voice or text activity, so that per-task voice and global voice never cross wires.
25. As a user navigating the Main Workbench task sidebar with keyboard arrows, renaming tasks with CJK IME input, searching archived tasks, or deleting tasks, I want arrow navigation to respect visual grouping without hijacking rename inputs, rename to enforce the 160-character limit and IME composition safety, archive search to bound concurrency cleanly, drag listeners to clean up on unmount, and delete errors to display visibly without occlusion (`S08-6`), so that task list management is rock-solid.
26. As an existing user upgrading from Wave 2, I want my SQLite v8 database, `data/pi/*` model/provider settings and credentials, historical `usage_records`, voice settings, and existing tasks (including prior `Home` history) to migrate seamlessly with zero data loss, so that upgrading is completely safe.

## Implementation Decisions

### 1. Host Orchestration Split & Per-Session Isolation (`S05-12`, `S05-14`, `S07-11`, `S08-12`, `S09-14`)
- **Host coordinator decomposition**: Extract dedicated voice-orchestration and `Home`-routing coordinators out of the monolithic host assembly module so the top-level host app remains a thin lifecycle/wiring coordinator. Remove confirmed dead host helpers (`reclampToDisplay`, unused `getStagedImages` wrapper if unreferenced).
- **Centralized `Home` ownership**: Move `Home` creation, recovery, and migration of any legacy persisted `homeTaskId` strictly into the core `Workbench` layer. Remove the three scattered lazy-creation paths from host voice handling, workbench Home view, and island drawer.
- **First-class `Home` projection (SQLite v8 compatible)**:
  - Keep `SCHEMA_VERSION = 8` with zero DDL migrations.
  - Internally store `Home` using a dedicated underlying session/record managed exclusively by `Workbench` (preserving existing `usage_records` attribution and session JSONL integrity), anchored via a dedicated stable marker or migrated pointer without exposing `Home` inside ordinary `workspace.tasks`, active task counts, unread delivery counts, or background FIFO queues.
  - Expose a dedicated `HomeSnapshot` / `HomeDetail` contract (messages, events, active `Run`, pending `Intervention`, persisted `Home ↔ Task` reference cards, model selection) alongside `WorkspaceSnapshot` (which now contains only real work `Task`s plus explicit `home` metadata or dedicated `getHome` IPC).
- **Per-session / per-run state tracking**:
  - Replace single-scalar host voice/run/context tracking slots with keyed per-session/per-run state so a `Home` voice turn and a background `Task` turn never overwrite each other's routing, pending navigation, or image-submission attribution.
  - In the renderer store, replace global `workspace.busy` gating on `Home` and single-slot `submitted` tracking with per-scope / per-run tracking (`Home` busy state derived solely from `Home`'s own active `Run`; background `Task` cards/composers track their own `status` and `queued` state independently).

### 2. Decoupled `Home` Lane & Background `Task` FIFO Scheduler (Q1 = A, Q6)
- **Two-lane execution policy in `ExecutionScheduler` & `Workbench`**:
  - **`Home` foreground lane**: Independent single-concurrency lane reserved exclusively for `Home`. A running background `Task` never blocks `Home` from executing a reply, `web_fetch`, `dispatch_tasks`, `continue_task`, or `list_tasks`; conversely, a running `Home` turn never blocks a background `Task`.
  - **Background `Task` lane with FIFO queue**: Preserves Wave 3's single active background execution slot (deferring multi-task parallelism and `(browserId, tabId)` exclusive leases to Wave 6). When a background `Task` is triggered (via `Home` `dispatch_tasks`, `continue_task`, manual task send, or「改为新任务」) while another background `Task` currently holds the slot, `Workbench` enqueues the request in an in-host FIFO queue (preserving text, staged image IDs, context, and submission metadata) and projects `TaskSummary.status = 'queued'`.
  - **Automatic queue drain**: Whenever the active background `Task` exits the active slot—whether via `succeeded`, `failed`, `cancelled`, `paused`, or entering `waiting_intervention` (blocking on `Plan`/`Input`)—the scheduler automatically dequeues and starts the head of the FIFO queue.
  - **Queued task cancellation & cleanup**: Cancelling or deleting a queued `Task` immediately removes its queued entry, restores or cleans up any unconsumed staged images according to existing image invariants, and marks the task idle/cancelled without touching the currently running background `Task`.
  - **Model & auth locking**: Respect the existing `[X-1]` model isolation contract (`selectTaskModel` for specific `Task` or `Home` checks only that target session's active/queued state; `selectModel` modifies global defaults without being blocked by idle/unrelated sessions).

### 3. Persisted `Home ↔ Task` References & 「改为新任务」Override (Q2 = A, Q6)
- **Event-backed v8 persistence**: Persist `Home ↔ Task` links as an optional backwards-compatible structured field on `Home`'s `agent_events` (e.g. `taskDispatch: { kind: 'spawned' | 'continued' | 'reassigned', taskIds: string[], sourceMessageText?: string, targetTaskId?: string, runId?: string, supersededByTaskId?: string }`), strictly validated on write and loosely parsed on historical read (following Phase 2A `screenAttachments` precedent).
- **Live projection**: When constructing `Home` detail/summary for both Main Workbench and Dynamic Island, join persisted `taskDispatch` events against live `TaskSummary` records (falling back gracefully to a tombstone/archived indicator if a referenced `Task` was later archived or deleted).
- **「改为新任务」IPC & atomic semantics**:
  - Add a Zod `.strict()` IPC action (e.g. `reassignContinuedTask`) referencing the `Home` dispatch event / original continued `{ taskId, runId }` (reusing the persisted original prompt text and any still-available/copied staged context).
  - If the continued `Run` is still `queued` or `running`, cancel that `Run` first (respecting bounded abort rules), then create and enqueue a brand-new standalone `Task` with the original user message and attachments, and append/update a `reassigned` reference event in `Home` pointing to the new `Task`.
  - If the continued `Run` has already reached a terminal state (`succeeded` / `failed` / `cancelled`), preserve that historical `Run` untouched and create + enqueue the new standalone `Task` from the original prompt.

### 4. Role-Split Static Prompts, Prompt Slimming & Cache-Friendly Runtime Projection (`S01-11`, Q3 = A)
- **Eliminate legacy `Browser Agent` hardcoding**:
  - Replace hardcoded `Browser Agent` identity in session setup and planning skill wording with role-based WALLA identity (`Home` vs `Task`), while keeping storage read compatibility for historical SQLite v8 `task_participants` rows containing `'Browser Agent'` (strict write, tolerant read per coding standard #16).
  - Delete redundant system-prompt repetitions: remove tool name lists already conveyed by tool schemas, remove `JSON.stringify(input.instructions)` wrapping when instructions duplicate base rules, remove duplicated 500-word clarification liturgy (keep concise rule in `request_user_input` tool description only), and remove 4× repeated browser ref/observe instructions (keep concise workflow in browser tool descriptions / minimal capability note only).
- **Two 100% static, cache-friendly role configurations**:
  - **`Home` session role**: Compact static system prompt (~200–300 CJK chars) establishing WALLA's foreground companion identity and routing principle (answer or single-page read directly on the spot; dispatch multi-step, batch, interactive-web, or deliverable goals to background `Task`s via `dispatch_tasks`; continue recent related `Task`s via `continue_task`; clarify or propose a `Plan` when genuinely ambiguous or high-risk). Toolset limited to `web_fetch`, `dispatch_tasks`, `continue_task`, `list_tasks`, `request_user_input`, `submit_plan` — **zero interactive browser tools**.
  - **`Task` session role**: Compact static system prompt (~250–350 CJK chars) establishing WALLA's background task executor identity, capability routing hierarchy (`web_fetch` for public read-only pages > connected Chrome extension background `WALLA` tab group for logged-in/interactive pages), and non-negotiable safety boundaries (never close user browser/tabs, request human help on login/captcha/sensitive actions, report only verified tool facts). Toolset includes `web_fetch`, the 10 browser tools, `submit_plan`, `request_user_input`, and `load_skill`.
- **Cache-friendly dynamic context via `transformContext`**:
  - Neither `Home` nor `Task` ever mutates its system prompt after session creation.
  - Per-turn dynamic runtime state—for `Home`: up to 5 most recent active/queued/recently-completed `Task` one-liners (`id | title | status | updatedAt`) plus connected Chrome foreground active tab one-liner (`title | url`) when available; for `Task`: connected Chrome active tab metadata when relevant—is injected solely in `session.agent.transformContext` as a non-persisted `<runtime_context>` block appended to the **current turn's latest user message**.
  - This block is never persisted to `session.jsonl` (mirroring Phase 2A ephemeral image projection), keeping `[system + tools + all prior turns]` byte-identical across turns for maximum KV Prompt Cache hit rate and zero stale-state history bloat.

### 5. `WebFetchCapability` — Host-Side Read-Only Public Web Fetch (Q4 = A)
- **CapabilityHub adapter**: Register a new `web_fetch` capability adapter inside `CapabilityHub` (host main process only; zero Renderer network access; `csp.mjs` completely untouched; zero headless browser or Playwright runtime dependency).
- **Injectable transport seam**: Accept an injectable `{ lookup, fetch }` transport port (defaulting to Node DNS lookup + native `fetch`) so all SSRF, redirect, timeout, and body-cap cases are tested deterministically offline.
- **Hard security & resource boundaries**:
  - Validate input URL via strict Zod schema: only `http:` and `https:` schemes, reject embedded `username`/`password` credentials, cap URL length.
  - Before every network hop (initial URL and every `3xx` redirect up to max 5 hops, using `redirect: 'manual'`), resolve host DNS (`lookup(..., { all: true })`) and reject if any resolved IP falls into loopback (`127.0.0.0/8`, `::1`), RFC1918 private (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), CGNAT (`100.64.0.0/10`), link-local / cloud metadata (`169.254.0.0/16`, `fe80::/10`), unique-local IPv6 (`fc00::/7`), unspecified (`0.0.0.0/8`, `::`), or IPv4-mapped IPv6 equivalents.
  - Enforce 15-second hard request timeout via `AbortSignal` and 5 MiB streamed response byte cap (aborting stream immediately when exceeded).
  - Accept text/HTML/JSON/XML/plain-text content types; reject binary payloads cleanly with structured metadata.
  - Lightweight HTML parser/extractor strips `<script>`, `<style>`, `<noscript>`, `<svg>`, extracts `<title>`, canonical/final URL, clean readable text (bounded to a safe character budget, e.g. 24,000 chars), and top relevant links.
  - Detect and return structured escalation hints (`escalationHint: 'login_required' | 'anti_bot' | 'dynamic_spa_empty' | 'unsupported_content'`) for HTTP `401`/`403` auth walls, known challenge pages, or near-empty script-heavy HTML shells so the Agent knows when to upgrade to Chrome Extension background execution (or surface the gentle pairing prompt if disconnected).

### 6. Chrome Extension Background Execution, `WALLA` Tab Group & Temp Tab Cleanup (`S04-9`, Q7)
- **Minimal manifest extension**: Add `"tabGroups"` permission to the Chromium MV3 extension manifest (no additional host permissions).
- **Non-focus-stealing background tabs & `WALLA` Tab Group**:
  - Extend the bridge/browser `open_tab` contract with optional `background?: boolean` (defaulting to `true` for background `Task` execution). Extension calls `chrome.tabs.create({ url, active: !background })`.
  - When `background` is true and `chrome.tabGroups` is available, group the newly created tab into the window's shared colored `WALLA` tab group (reusing an existing `WALLA` group in that window or creating one titled `WALLA` with amber/orange color). If `chrome.tabGroups` is missing or throws, silently fall back to keeping the plain background tab.
- **Active foreground tab preservation**:
  - Preserve `focusedWindowId` from extension snapshots/events through the browser bridge and expose a host-level helper returning the currently active `http(s)` tab in the focused Chrome window (title + URL + browserId + tabId) without stripping `focusedWindowId` prematurely.
- **Strict `createdTabIds` tracking & safe cleanup**:
  - Track `(browserId, tabId)` pairs created by each task session via `open_tab` and via `click`-derived `openedTab` (and extend bridge protocol with a tightly scoped `close_tab` command that only ever accepts tab IDs verified against the session's own `createdTabIds` set in host memory).
  - On background `Task` completion: ONLY when the run ends in `succeeded` AND `browserOutcomeUncertain` / `needs_review` is `false`, automatically close tracked intermediate temporary tabs in `createdTabIds` (detaching debugger cleanly first).
  - On `stopped`, `cancelled`, `failed`, `paused`, `waiting_intervention`, `needs_review`, task deletion, or app shutdown: **never** close those tabs automatically (only detach debugger sessions), and under all circumstances **never** close any tab not in `createdTabIds` or close the user's browser process.

### 7. UI De-Foregrounding, `Home` Cards, Voice Receipts & Sidebar Polish (`S08-6`, Q5, Q8)
- **De-foreground browser controls**:
  - Remove the persistent top-bar browser connection count pill from the Main Workbench header.
  - Remove `BrowserContextPicker` / `BrowserContextChip` from `PermanentChatView`, new-task draft composer, and `TaskComposer`, and remove the inline `<Select aria-label="网页标签">` from `IslandDrawer`.
  - Keep browser pairing, connected list, and bridge restart controls in「设置 → 浏览器」.
  - Surface a single calm, non-blocking「前往设置配对浏览器扩展」action button inside a task's result/intervention area only when `web_fetch` or browser routing signals that logged-in/interactive browser access is required and no extension is connected.
- **`Home` & Dynamic Island UX**:
  - Remove the manual「转为任务」toggle and `/task ` prefix handling from `Home`; keep the sidebar「`+` 新建任务」button and `Cmd/Ctrl+N` shortcut for explicit manual task creation.
  - Render persisted `Home ↔ Task` cards in both Main Workbench `Home` and Dynamic Island「对话」tab, showing live task title, status (`排队中` / `执行中` / `待处理` / `已完成` / `已取消` / `失败`), inline jump/pause/cancel controls, and the one-click「改为新任务」button on auto-continued task receipts.
  - Update global voice completion receipt in `Home`: direct answers keep existing deterministic short TTS summary; turns that dispatched or continued background tasks speak only a brief receipt (e.g.「已为你启动 2 个后台任务」/「已续接到任务：…」).
- **Sidebar debt resolution (`S08-6`)**:
  - Fix keyboard arrow navigation in `TaskSidebar` to follow rendered visual group order and ignore arrow keys while an inline rename input is focused;
  - Align sidebar waiting/queue badges with FIFO order;
  - Fix archived-task body search coverage and cap concurrent detail-fetch requests with cancellation/sequence guards;
  - Remove window drag/pointer listeners cleanly on unmount;
  - Enforce 160-character max length and IME `isComposing` guards on inline task rename;
  - Render task-delete errors in a visible, non-occluded location inside the confirmation flow.
- **IPC manifest & guardrails**:
  - Register all new/updated IPC methods (`getHome`, `sendHomeMessage`, `reassignContinuedTask`, etc.) strictly in the single declarative IPC manifest with Zod `.strict()` validation and exact preload/handler bijection.
  - Update UI guardrails and smoke assertions to verify the removed browser pill/pickers, new `Home` cards, `queued` state, and zero horizontal overflow across both themes.

## Testing Decisions

Good tests in this repo assert **external observable behavior and invariants** through the highest practical seams—never mocking internal private helpers or asserting internal implementation layout. Existing seams are preferred over new ones:

1. **Core Domain, `Home` Persistence & FIFO Queue Seam** (prior art: existing `Workbench` + SQLite v8 lifecycle test suites):
   - Exercise `Workbench` directly against real temporary SQLite v8 databases and fake Pi runtimes to verify: centralized `Home` creation and legacy `homeTaskId` migration without polluting `workspace.tasks`, `usage_records` retention for `Home` and deleted `Task`s, non-blocking `Home` execution while a background `Task` runs, FIFO `'queued'` auto-drain on completion/pause/intervention/failure, queued task cancellation with image restoration, persisted `Home ↔ Task` card recovery across restart, and「改为新任务」override for both in-flight (`queued`/`running`) and already-finished `Run`s.
2. **Pi Session Role Split & Prompt Cache Invariant Seam** (prior art: existing real Pi SDK + `fauxProvider` session suite):
   - Exercise `openPiSession` directly with real Pi SDK `1.6.0` and `fauxProvider` to assert: static `Home` vs `Task` system prompts contain zero `Browser Agent` references and zero dynamic state mutation across turns, `Home` exposes only light tools (zero interactive browser tools), `transformContext` appends `<runtime_context>` solely to the latest user message in flight without writing `<runtime_context>` into `session.jsonl`, and prior turn prefix remains byte-identical across consecutive turns.
3. **Host Coordinator Split, Voice Receipts & IPC Bijection Seam** (prior art: existing `createHostApp` + memory `HostOsAdapter` and IPC channel bijection suites):
   - Verify extracted voice and `Home` coordinators preserve exact `IPC_MANIFEST` bijection and Zod `.strict()` rejection, per-session isolation between `Home` voice and per-task voice, deterministic short TTS receipt when `Home` dispatches/continues tasks, and silent active Chrome tab metadata injection when connected.
4. **`WebFetchCapability` Transport Seam (sole new thin seam)** (through `CapabilityHub`):
   - Inject `{ lookup, fetch }` into `WebFetchCapability` and assert offline: scheme/credential rejection, IPv4/IPv6 loopback/private/link-local/metadata SSRF blocking on initial URL and every redirect hop, max-redirect cap, 15s timeout abort, 5 MiB stream cap, clean HTML text/title extraction, and structured escalation hints for auth walls and empty SPA shells.
5. **Chrome Extension Backgrounding & Temp Tab Cleanup Seam** (prior art: existing `BrowserBridgeServer` / `BrowserPeerSession` and MV3 fake `chrome.*` suites):
   - Verify `manifest.json` includes `"tabGroups"`, `open_tab({ background: true })` creates inactive tabs and groups them into `WALLA` tab group (plus graceful fallback when `chrome.tabGroups` is absent), `focusedWindowId` active tab is preserved for host sensing, `createdTabIds` tracks `open_tab` and `click`-derived `openedTab`, successful non-review runs close only tracked temp tabs, and stop/cancel/fail/`needs_review`/user tabs are never closed.
6. **Renderer UI, `S08-6` & Real Electron Smoke Seam** (prior art: existing jsdom UI suites + `smoke:ui` + `check:ui` guardrails):
   - Assert removal of top-bar browser pill, 4 manual browser tab pickers, and `Home` manual task toggle; assert persisted `Home ↔ Task` cards, `queued` badges,「改为新任务」flow, gentle disconnected-extension pairing CTA, and all `S08-6` `TaskSidebar` behaviors; finish with full serial `npm run check`, `npm run build`, `npm test`, dual-theme `npm run smoke:ui`, and `npm run smoke:voice`.

## Out of Scope

- **True multi-task concurrent background execution & `(browserId, tabId)` exclusive leases** (scheduled for Wave 6; Wave 3 deliberately keeps background tasks on a single execution slot with a FIFO queue while freeing `Home`).
- **SQLite `v8 → v9` schema migration** (scheduled for Wave 6; Wave 3 stays strictly compatible with `SCHEMA_VERSION = 8`).
- **Trigger-time silent `ScreenCaptureKit` auto-capture, L2.5 `AXUIElement` / L3 `CGEvent` desktop control, Foreground Desktop Mutex, 2-tier `Approval` UI, and `Option+Esc` kill-switch** (scheduled for Wave 4).
- **Local file sandbox, `Folder Grant`, controlled `Command`, dynamic `Skill` directory loading, and `@modelcontextprotocol/sdk` MCP pooling** (scheduled for Wave 5).
- **Physical brand rename (`CodeLead`/`goallead` → `WALLA`/`walla`), universal `walla-helper` packaging, and multi-permission onboarding wizard** (scheduled for Wave 7).
- **Headless browser rendering for `web_fetch` or adding new third-party runtime dependencies**.
- **Modifying `src/electron/csp.mjs`**.

## Further Notes

- **Audit traceability**: This spec directly resolves Wave 3 pre-work gates `S05-12` (Phase 1: voice & `Home` extraction from `HostApp`), `S05-14`, `S07-11`, `S08-12`, `S09-14`, `S01-11`, `S04-9` (background tab / `WALLA` group / `createdTabIds`), plus deferred polish item `S08-6` (`TaskSidebar`).
- **Deferred items kept untouched for later waves**: `S05-12` Phase 2 (window/permission extraction) and `S02-14` (`Workbench` screen/browser decoupling) remain scoped to Wave 4/5; `S03-5` / `S03-10` / `S03-11` remain scoped to Wave 6.
- **Branch hygiene**: Before implementing tickets, cut a dedicated Wave 3 branch (or merge Wave 2 first) and commit each verified ticket slice cleanly before running `/code-review`, per `docs/agents/issue-tracker.md`.

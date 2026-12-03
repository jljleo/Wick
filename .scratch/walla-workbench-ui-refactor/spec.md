# WALLA 工作台信息架构、Composer 与桌面视觉重构

Status: ready-for-agent
Related ADRs: [ADR-0001 Dual-Window Companion Topology](../../docs/adr/0001-dual-window-companion-topology.md)
Domain vocabulary: [GLOSSARY.md](../../GLOSSARY.md)

## Problem Statement

WALLA 用户当前在常驻对话中面对所有未归档 Task 的完整卡片，同时又在右侧任务栏管理同一批 Task，导致对话、执行进度与任务导航互相重复。新建 Task 先进入带标题表单和空白内容区的草稿页，Composer 常驻字符计数并占行展示网页下拉框，使高频输入看起来像填写工程表单。

在 Task 详情中，执行记录集中堆在对话底部，无法直接对应某一次 Run；运行进度使用伪 42% 闪烁条，截图与其执行上下文分离。顶栏、详情操作、审批门禁和发送动作争夺视觉注意力，零散字号、危险色、圆角与阴影削弱了一致性。用户需要达到成熟桌面 AI 产品的信息清晰度与操作质感，同时继续支持深色、浅色主题和 960×640 窄视口。

## Solution

将工作台恢复为经典左栏导航：顶部固定常驻对话入口，下方为可搜索、分组和归档的 Task 列表，右侧主工作区只承担当前对话或 Task。常驻对话不再混排全部完整 Task 卡片；用户从该对话创建独立 Task 时，仅看到可点击的单行引用条。

新建 Task 直接进入居中聚焦的 Composer，首条消息发送时才通过现有创建与发送边界落库，并从首条消息生成标题。空态使用既有 WALLA 几何品牌资产、具体快捷场景和前置 Browser Tab Context 入口。

三个 Composer 统一为轻量输入体验：自动增高、超过 80% 才显示计数、Browser Tab 通过图标弹层附加并显示可关闭 Chip、Task 目的地通过一个弹层选择。Task 详情按 Run 将执行过程嵌回对应回复上方，运行中展示实时摘要，完成后折叠为步数与 Artifact 截图数。

视觉上每页只保留一个实心琥珀主动作，Intervention 优先于发送。统一五档字号、语义危险色、圆角、四档阴影、主内容左基线、双主题文字对比度、轻量浮层动效、按压反馈、任务骨架屏和安全代码语法高亮。全部变更只作用于 Renderer 呈现与交互，不改变 IPC、store、宿主、存储或业务规则。

## User Stories

1. As a WALLA user, I want Task navigation on the left, so that I can scan and switch work using familiar desktop ergonomics.
2. As a WALLA user, I want a fixed 常驻对话 entry above the Task groups, so that I can always return to WALLA without searching the Task list.
3. As a WALLA user, I want the current navigation destination to be visibly and programmatically selected, so that I know whether I am in 常驻对话, new Task composition, or an existing Task.
4. As a WALLA user, I want to collapse and resize the Task sidebar, so that I can give the main workspace more room when needed.
5. As a WALLA user, I want the left sidebar resize direction to match its geometry, so that dragging right naturally widens it.
6. As a WALLA user, I want Task groups separated by calm whitespace rather than repeated model metadata, so that the list remains readable at high density.
7. As a WALLA user, I want search, active/archive filters, keyboard navigation and context menus to keep working after navigation moves, so that visual refinement never removes established controls.
8. As a WALLA user, I want 常驻对话 to contain only its own messages and relevant Task references, so that it reads as a conversation rather than a duplicate dashboard.
9. As a WALLA user, I want an independent Task created from 常驻对话 to leave a compact title and live status reference, so that I can follow or open it without a full card interrupting the conversation.
10. As a WALLA user, I want all historical Tasks to remain available in the left sidebar, so that removing full cards never removes access to work.
11. As a WALLA user, I want new Task composition to start in a focused central Composer, so that I can express intent before managing titles or metadata.
12. As a WALLA user, I want no persistent empty Task before I send the first message, so that cancelled exploration does not create empty records.
13. As a WALLA user, I want the first message to provide the initial Task title automatically, so that setup remains lightweight without a new naming service.
14. As a WALLA user, I want existing request identities and draft recovery to survive Composer restructuring, so that retries cannot silently duplicate messages or lose text.
15. As a WALLA user, I want the empty state to use WALLA's actual geometric brand character, so that the first screen belongs to this product rather than a generic icon set.
16. As a WALLA user, I want quick starters to name concrete information, web research and planning examples, so that I can recognize which starting point fits my goal.
17. As a WALLA user, I want Browser Tab Context easy to attach from the empty state and Composer, so that a common web task does not require opening a form dropdown.
18. As a WALLA user, I want the textarea to grow with my draft and eventually scroll within a bounded height, so that long input remains editable without consuming the whole window.
19. As a WALLA user, I want character counts hidden until I exceed 80% of the applicable limit, so that ordinary writing has no unnecessary instrumentation.
20. As a WALLA user, I want paused Intervention input to retain its distinct 4000-character limit, so that UI simplification never weakens validation.
21. As a WALLA user, I want Enter, Shift+Enter and IME composition behavior to remain predictable, so that I never send accidentally while composing text.
22. As a WALLA user, I want a selected Browser Tab shown as a removable Chip, so that I can verify and revise Context before sending.
23. As a WALLA user, I want closed or disconnected Browser Tab Context to remain visible as stale with a recovery action, so that sending never fails from an invisible selection.
24. As a WALLA user, I want the existing focus-tab action near the selected Context, so that I can inspect the exact page WALLA will receive.
25. As a WALLA user, I want one destination picker for a new independent Task or an existing Task, so that I do not need to interpret two competing mode buttons.
26. As a WALLA user, I want @ filtering, keyboard selection, /task compatibility and paused Task routing to remain intact, so that simpler visuals do not reduce routing capability.
27. As a WALLA user, I want execution feedback attached to the Run it describes, so that I can understand multi-round work in chronological context.
28. As a WALLA user, I want the active Run to show its latest meaningful step, so that I know what WALLA is doing without expanding engineering logs.
29. As a WALLA user, I want a completed Run to collapse to its step and screenshot counts, so that history stays compact by default.
30. As a WALLA user, I want to expand a Run without losing my reading position, so that inspecting execution never disrupts the conversation.
31. As a WALLA user, I want screenshots shown beside the relevant Run and still available collectively in Quick Look, so that visual evidence retains context without losing preview convenience.
32. As a WALLA user, I want legacy events without runId retained in a historical execution summary, so that UI improvements never hide old records.
33. As a WALLA user, I want indeterminate progress to move smoothly only while work is active, so that completed, failed and stopped Tasks never appear falsely active.
34. As a WALLA user, I want reduced-motion preferences to stop nonessential movement, so that status remains understandable without animation.
35. As a WALLA user, I want the current Intervention to own the primary action when blocked, so that the next safe decision is visually unambiguous.
36. As a WALLA user, I want sending to own the primary action when no Intervention blocks the Task, so that the main workflow remains obvious.
37. As a WALLA user, I want detail actions reduced to ghost controls or a persistent overflow menu, so that preview, archive, session release and deletion do not compete with the conversation.
38. As a WALLA user, I want destructive color reserved for the delete confirmation action, so that a low-emphasis delete entry does not feel like an immediate destructive operation.
39. As a WALLA user, I want Intervention panels to use hierarchy and spacing instead of nested boxes, so that complex questions remain readable.
40. As a WALLA user, I want secondary copy on amber review surfaces to use an accessible hue-matched tone, so that it neither clashes nor disappears.
41. As a WALLA user, I want muted text to meet WCAG 4.5:1 on cards and sidebars in both themes, so that timestamps and metadata remain legible.
42. As a WALLA user, I want five fixed type sizes across the Renderer, so that hierarchy comes from deliberate scale rather than arbitrary half-pixel values.
43. As a WALLA user, I want semantic danger colors, four shadow levels and consistent control/surface/pill radii, so that every view responds to the same visual language.
44. As a WALLA user, I want subtle top inner highlights on dark cards, composers and primary buttons, so that dark surfaces feel crisp without decorative glow.
45. As a WALLA user, I want Task header, messages, Intervention and Composer to share a 768px maximum-width alignment baseline, so that scanning does not require horizontal reorientation.
46. As a WALLA user, I want the default model visible in the topbar and the actual Task model visible near input, so that I know which execution context will receive my message.
47. As a WALLA user, I want long model names truncated with a full-value Tooltip, so that model visibility does not break the 960px layout.
48. As a WALLA user, I want the summon-command icon to represent input rather than generic layout, so that its purpose is easier to learn.
49. As a WALLA user, I want Quick Look prompt and error content presented as semantic label/value regions rather than colon-joined strings, so that long Chinese text wraps cleanly.
50. As a WALLA user, I want Dialog and Popover transitions, button press feedback and Task loading skeletons to make state changes feel continuous, so that the app feels like a polished desktop tool.
51. As a WALLA user, I want keyboard focus, Escape behavior, focus restoration and reduced-motion support to remain reliable, so that animation never compromises accessibility.
52. As a WALLA user, I want fenced code to receive safe syntax highlighting while copy retains the complete source, so that technical responses are easier to read and reuse.
53. As a WALLA user, I want raw HTML, scripts and unsafe links to remain blocked after highlighting, so that rendering model output never expands the Renderer trust boundary.
54. As a WALLA user, I want Settings and Companion to inherit the shared token cleanup without changing their information architecture or window behavior, so that global consistency does not become unrelated product redesign.
55. As a WALLA user, I want the complete workbench verified in dark and light themes at 960×640 and a regular desktop size, so that empty, running, completed, approval, long-text and overlay states remain usable.

## Implementation Decisions

- Modify only the Renderer shell, workbench, shared UI primitives, Markdown rendering, associated UI tests and the existing Electron UI smoke harness. IPC schemas, preload APIs, Zustand state shape/actions, Workbench/Core, storage and SQLite remain untouched.
- Preserve ADR-0001: Main Window owns Task management, long Artifact reading and complex Intervention; Companion behavior is not redesigned.
- The left Task sidebar keeps the existing visibility preference and keyboard shortcut. Its resize handle moves to the right edge and rightward dragging increases width.
- A fixed 常驻对话 navigation item calls the existing null Task selection path. New Task composition is a distinct UI mode, so neither navigation state is falsely selected.
- New Task creation keeps the existing operationId/requestId sequence. No Task record is created before submit; the initial title derives from the first message, with existing validation and error recovery retained.
- Compact Task references are generated only for independent Tasks actually created by the current 常驻对话 session. No persistent Home Task ↔ work Task relationship is invented. After reload, historical work is accessed through the left Task list.
- The existing Task status metadata becomes the single source for idle/running/waiting/paused/succeeded/failed/cancelled/interrupted labels. Browser outcome review uses the same explicit override everywhere. The retired full Task card is removed once its callers migrate.
- Composer auto-sizing and character threshold are shared presentation behavior; submission, routing, request reconciliation and validation stay in their current owners.
- The user-approved Composer reference establishes one lightweight rounded input surface: no textarea inner border or toolbar divider, contextual Chips only when selected, attachment/destination controls at bottom-left, and the actual model plus a circular icon send action at bottom-right. WALLA amber and both themes remain authoritative; reference-only voice and branding are not copied.
- Browser Context continues to use the existing BrowserTarget value and send/intervene parameters. Selection, staleness and removal are UI state only. Current-tab attachment chooses an available active tab or opens the existing choice set when ambiguity exists.
- The Task destination picker combines new-independent-Task and existing-Task selection. Existing @ parsing, /task parsing, IME protection and keyboard behavior remain supported.
- Run timelines are derived from existing detail.runs, messages.runId and events.runId. The active Run without an assistant response appears after its user instruction. Null-runId legacy events fall back to a historical summary rather than being discarded.
- Artifact loading retains task/session/event/path ownership checks, cache behavior, per-image failure isolation and keyboard navigation. Quick Look continues to receive all Artifact screenshots.
- Indeterminate progress uses transform-based movement only for active work. Terminal states do not animate; reduced-motion produces a static status presentation.
- Primary-action precedence is unconfigured-model setup, then the current blocking Intervention/review, then message send. Disabled or blocked send does not compete as a second solid amber action.
- The muted color targets are #948E84 in dark and #635B50 in light. The accepted contrast targets exceed 4.5:1 on card/sidebar backgrounds in both themes.
- Typography is limited to 12/14/16/20/24 across Renderer. Settings and Companion receive mechanical migration only; their product structure remains unchanged.
- Controls use 8px radii, large surfaces and composers 12px, badges pills. Four semantic shadow levels cover controls, cards, composers and overlays. Dark surfaces use the approved subtle inset top highlight.
- Main workbench content uses a shared 768px maximum width. Model labels truncate with accessible full-value tooltips.
- Dialog, Popover and press feedback last 120–150ms and honor reduced motion. Loading skeletons reserve stable geometry and expose a nonvisual loading status.
- Syntax highlighting uses rehype-highlight as an explicit direct dependency, approved with this breakdown. The transitive highlight.js copy belonging to Pi is not imported directly. Safe Markdown continues to skip raw HTML and restrict links to HTTP(S).
- Implementation follows tickets 01–18. Each implementation task owns at most five files and roughly 200–300 added lines; any required test or contract glue is declared in the ticket. Every user-facing phase stops for confirmation after verification.

## Testing Decisions

- Good tests assert user-visible behavior and exact existing bridge calls, not component-private state, styling implementation or copied business logic.
- The primary existing seam is WorkbenchView mounted with the real Zustand store and FakeGoalLeadBridge. It covers navigation, creation, routing, Context, Composer validation, Run presentation, Intervention, Artifact and recovery behavior.
- Existing App, QuickLookView and SafeMarkdown suites remain the seams for topbar, preview and Markdown behavior. A second WorkbenchView-level suite may be added for Run timelines to avoid parallel file ownership conflicts; this does not introduce a lower-level component test seam.
- Existing status, search/archive, request identity, ambiguous submission, IME, Intervention, screenshot failure and Quick Look draft-protection assertions remain effective. Obsolete full-card assertions are replaced by stronger compact-reference and sidebar-access assertions rather than simply removed.
- The UI guardrail suite is expanded where useful for frozen tokens, off-scale typography and semantic color drift without deleting existing assertions.
- The existing real Electron smoke harness covers dark/light themes, 960×640 and a regular desktop viewport, including empty, new-composer, running, completed, Intervention, long-content, skeleton and overlay states. Console errors, page errors and horizontal overflow remain failures.
- Per-ticket checks are listed in each ticket. Phase gates and final integration run npm run check, npm run build and npm test, followed by the real Electron smoke command.
- Automated checks, real rendered self-review and user acceptance are reported separately. Real provider calls and real daily-Chrome pairing are not claimed unless actually executed.

## Out of Scope

- IPC, preload, Zustand store, host trust boundaries, Core/Workbench behavior, storage contracts, SQLite migrations and historical user data changes.
- New persistent relationships between 常驻对话 and independently created Tasks, backend delegation or automatic Task splitting.
- Model-based automatic naming services, concurrency scheduling changes, new capabilities or provider behavior changes.
- Settings information-architecture redesign and Companion window topology, focus, draft or interaction redesign.
- Phase 2 Screen/Folder Grant/Command/Skill/MCP capabilities and Phase 3/4 engine or physical rename work.
- Real supplier model calls, OAuth reconnection, daily Chrome pairing or macOS fullscreen/manual acceptance unless separately performed and reported.
- Copying competitor branding, proprietary assets or product copy into WALLA.

## Further Notes

- The current 960×640 dark/light Electron workbench was rendered before planning; the existing build and smoke harness completed with no console or page errors. This is baseline evidence, not acceptance of the refactor.
- The nonpersistent compact-reference rule and the direct rehype-highlight dependency were explicitly approved with the ticket breakdown.
- Detailed implementation ownership and acceptance boundaries live in issues 01–18 under this feature directory.

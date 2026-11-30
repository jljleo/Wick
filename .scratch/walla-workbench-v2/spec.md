# WALLA v2: Permanent Workbench, Desktop Delivery & Settings Polish

Status: ready-for-agent  
Prototype: [walla-v2-prototype.html](prototype/walla-v2-prototype.html)  
Related ADRs: [ADR-0001 Dual-Window Companion Topology](../../docs/adr/0001-dual-window-companion-topology.md)

## Problem Statement

1. **The current Main Window UI feels like an unstyled browser form**: Global settings styles bleed into workbench controls, default 16px typography makes buttons and topbars bloated, raw native HTML checkboxes and `<select>` dropdowns clash with WALLA's solar-amber dark/light palette, delete confirmation buttons look like plain floating text without destructive red hierarchy, 43 uncollapsed model providers bury the Usage view off-screen, and model responses render as plain unformatted text without Markdown tables or copyable code blocks.
2. **A traditional multi-chat left sidebar adds unnecessary friction**: Users naturally treat WALLA as one continuous desktop partner rather than dozens of isolated chat threads. Having to manually create, name, and switch between chat threads just to ask quick questions—or to send a follow-up adjustment to an active `Task`—breaks flow.
3. **Deliverables cannot be inspected comfortably without pulling up the Main Window**: When the Main Window is closed/hidden into the background and a background `Task` completes an `Artifact` (such as a comparison table, report, or browser screenshot), the current companion glance bubble leaves blank dead space, provides no miniature artifact preview, and forces the user to open the full heavy Workbench just to read results or request one small tweak.

## Solution

Upgrade WALLA into the verified v2 desktop assistant experience on top of the existing dual-window Electron architecture (`ADR-0001`), built cleanly with mature UI primitives (Radix UI + `reicon-react` + safe Markdown rendering):

1. **Permanent WALLA + Right Task Todo Panel + `@Task` Routing (Main Window Workbench)**:
   - **Minimal `44px` Topbar**: Traffic-light breathing room, WALLA cube emblem, cohesive segmented mode switch (`工作台 | 设置`), semantic green-dot browser status pill, Sun/Moon theme icon button, and Right Todo Panel collapse toggle—removing duplicated onboarding CTAs.
   - **Permanent WALLA Main Stage (Default View)**: Centered spacious conversation stream on a subtle dot-matrix canvas. Everyday quick questions stay in Permanent WALLA Chat without cluttering the `Task` list; complex or delegated work lives inline as warm sand/amber **Todo Progress Cards** (live step checklist + progress bar) and **Delivery Summary Cards** (executive summary + miniature artifact thumbnail + `直接预览` / `完整报告与对话`), plus a ready UI slot for future proactive suggestions.
   - **Inline `@Task` Mention Routing**: Typing `@` (or clicking `@ 指定任务`) in Permanent WALLA's composer opens a keyboard-navigable `Task` picker. Selecting a `Task` attaches an `@Task` chip; sending routes that instruction straight into the target `Task`'s isolated execution context while echoing both the tagged prompt and updated inline delivery card inside Permanent WALLA Chat—keeping both views strictly in sync.
   - **Lightweight Todo Creation & Inline Unconfigured Onboarding**: Users can spawn an independent work `Task` via a compact `立项为任务 Todo` toggle, `/task ` command, Right Todo Panel `+ 新建`, or the floating `⌥ Space` Command Bar. When no default model is configured, the center stage guides the user straight to Model & Usage settings instead of hiding plain-text errors in the sidebar.
   - **Right Collapsible Task Todo Panel + Spacious Single-Task Report View**: The right-hand Todo panel groups active vs. archived work `Task`s (`等你点头` / `进行中` / `已完成`) with a left 3px amber active stripe and search filter. Clicking any Todo switches the center stage into a dedicated, wide **Report + Task Conversation View** (`← 返回 WALLA`, step checklist, inline `Intervention` approval and browser-outcome review gates, safe Markdown + GFM tables + code blocks, `Artifact` screenshot gallery, proper `AlertDialog` delete confirmation with destructive red CTA, and dedicated follow-up composer).

2. **Desktop Delivery Without Opening Workbench (`NSPanel` Companion)**:
   - **Compact Delivery Card (`bubble` mode)**: When a background `Task` finishes (or awaits an `Intervention`), the frameless WALLA little cube buddy pops a non-activating (`showInactive()`) card directly above its head—preserving a single unified desktop anchor. Completed deliverables show a green `已完成` pill, 2-line conclusion, clickable miniature `Artifact` thumbnail, `直接预览`, and `进工作台`.
   - **Centered Lightweight Quick Look Preview (`preview` mode) + Inline Follow-Up**: Clicking `直接预览` from the buddy card (or anywhere without the Main Window) opens a clean `680×560` centered floating preview over any macOS Space—zero sidebars, zero topbar clutter—displaying the summary callout, full safe Markdown report & tables, `Artifact` screenshots, copy button, `在工作台展开`, and a bottom single-line follow-up input (`继续微调`) that updates results in place and syncs back to the `Task`. Pressing `Esc` closes Quick Look cleanly (respecting non-empty follow-up drafts).

3. **Grouped Settings Polish Across All 7 Sections**:
   - Replace every raw HTML checkbox and `<select>` with styled Radix Toggle Switches (`#D98416` solar amber) and Radix Selects; unify `reicon-react` linear icons and 5-color soft nav icon badges; fix the oversized `保存模型设置` button into a compact card-footer primary CTA; add live search + collapsible unconfigured providers so Usage tables are immediately visible; format macOS shortcuts cleanly (`⌥ Space`, `⌘ ⇧ Space`); consolidate Daily Browser cards with a green live-port dot; align Built-in Skills rows for effortless scanning; and calibrate Dark Graphite and Warm Paper Light themes with zero startup flash.

## User Stories

1. As a WALLA user, I want the Main Window to open directly into a single Permanent WALLA conversation rather than an empty generic thread list, so that I can talk to WALLA naturally without managing chat tabs.
2. As a WALLA user, I want everyday casual questions in Permanent WALLA Chat not to pollute my Task Todo list, so that my Todo panel stays focused on real actionable deliverables.
3. As a WALLA user, I want to promote any prompt into a trackable `Task` Todo via a one-click `立项为任务 Todo` toggle, `/task ` prefix, `+ 新建`, or the `⌥ Space` Command Bar, so that work `Task`s remain isolated without extra setup steps.
4. As a WALLA user, I want to type `@` (or click `@ 指定任务`) inside Permanent WALLA Chat to pick any active `Task` via arrow keys or mouse, so that I can steer a specific background `Task` without leaving the main conversation.
5. As a WALLA user, I want messages sent with `@Task` to run strictly inside that `Task`'s own context while displaying my tagged instruction and updated result inline in Permanent WALLA Chat, so that cross-`Task` context never leaks while both views stay synchronized.
6. As a WALLA user, I want active and finished `Task`s to appear in Permanent WALLA Chat as warm sand/amber Todo progress cards (showing step progress) and delivery summary cards (showing a miniature artifact thumbnail), so that I can monitor progress at a glance.
7. As a WALLA user, I want a collapsible Right Task Todo Panel grouped by `等你点头`, `进行中`, and `已完成` plus `活跃 | 已归档` tabs and search, so that I can triage unlimited concurrent `Task`s cleanly.
8. As a WALLA user, I want the currently selected Todo item to have a crisp 3px amber left indicator and elevated card contrast in both Dark Graphite and Warm Paper Light themes, so that I immediately know which `Task` is open.
9. As a WALLA user, I want clicking any Todo item to open a spacious single-`Task` Report & Conversation View with a `← 返回 WALLA` header button, so that I have generous room to read tables, reports, and `Artifact` screenshots while continuing to converse on that specific `Task`.
10. As a WALLA user, I want follow-up messages typed inside a single `Task` view to synchronize seamlessly back to Permanent WALLA Chat and update the right-hand Todo status, so that there is never stale split state.
11. As a WALLA user, I want headings, bullet lists, GFM comparison tables, links, and code blocks inside Permanent WALLA Chat, Task Detail, and Quick Look to render as clean, safe Markdown with one-click code copy (and zero raw HTML execution), so that structured reports are pleasant and safe to read.
12. As a WALLA user, I want unconfigured-model prompts to show a clear inline action right in the center stage that jumps straight to Model & Usage settings instead of dumping plain unstyled errors into the sidebar, so that first-run onboarding is obvious and friction-free.
13. As a WALLA user, I want the `Task` delete confirmation dialog to show a properly styled bordered Cancel button and destructive red Confirm Delete button, so that accidental deletion is prevented.
14. As a WALLA user, I want legacy developer jargon such as "结束常驻会话" replaced with clear WALLA terminology in the Task header, so that UI language stays consistent and friendly.
15. As a WALLA user, I want background `Task` completion to pop a non-activating (`showInactive()`) Compact Delivery Card directly above the bottom-right WALLA buddy when the Main Window is hidden, so that I am notified without interrupting my active app or stealing keyboard focus.
16. As a WALLA user, I want the Buddy Delivery Card to display the `Task` title, green `已完成` pill, 2-line conclusion summary, miniature artifact thumbnail, `直接预览`, and `进工作台`, so that I can decide in one second whether to glance or dive deeper.
17. As a WALLA user, I want clicking `直接预览` on the Buddy Delivery Card (or any inline delivery card) to open a centered lightweight `680×560` Quick Look Preview without raising the heavy Workbench window, so that I can inspect full tables and screenshots effortlessly over any macOS Space.
18. As a WALLA user, I want Quick Look Preview to offer a `复制摘要` button (with clear confirmation), a `在工作台展开` button, `Esc` dismissal, and a single-line follow-up bar at the bottom to request small tweaks in place without opening the Workbench, so that quick delivery iterations take seconds.
19. As a WALLA user, I want pressing `Esc` in Quick Look to collapse back to the buddy only when the follow-up input is empty (protecting unsent follow-up text across `blur` and `Esc`), so that I never lose a typed tweak.
20. As a WALLA user, I want the Main Window topbar to remain compact (`44px`), avoid overflowing at the `960×640` minimum size, use Radix segmented tabs for `工作台 | 设置`, display a semantic green status dot for paired browsers, and toggle themes via a crisp Sun/Moon icon button, so that navigation never competes with content.
21. As a WALLA user, I want disabled primary buttons (`发送`, `交给 WALLA`, `发送追问`) in both dark and light themes to have clean neutral contrast rather than muddy washed-out tan/amber, so that interactive states are unmistakable and accessible.
22. As a WALLA user, I want `'Geist Variable'` typography to load cleanly across all windows and light-mode startup to paint directly in the persisted light palette without flashing dark on launch, so that the desktop app feels crisp and native.
23. As a WALLA user, I want all checkboxes and `<select>` dropdowns in Settings replaced with amber macOS-style Toggle Switches and Radix Select menus, and `思考强度` choices presented cleanly, so that forms feel cohesive across all 7 sections.
24. As a WALLA user, I want the `保存模型设置` button compactly placed in the card footer and the 43-provider catalog searchable with configured/popular providers pinned at the top and the rest collapsible, so that the Usage dashboard is reachable without scrolling past 43 tall cards.
25. As a WALLA user, I want Hotkey & Companion settings to display macOS symbols (`⌥ Space`, `⌘ ⇧ Space`), Daily Browser settings to highlight running port status with a green dot and consolidate empty states, Built-in Skills rows to keep title and description comfortably aligned together, and Settings nav badges to carry distinct soft category colors, so that every Settings page matches WALLA's visual craft.

## Implementation Decisions

1. **Home `Task` Mapping Without Database Schema Migration**:
   - Permanent WALLA Chat binds lazily on first plain-text message to a reserved Home `Task` whose `homeTaskId` UUID is persisted optionally inside the existing v2 window-state store (`window-state.json`, strictly backward compatible when omitted).
   - If `homeTaskId` does not yet exist or was cleared externally, sending a plain message in Permanent WALLA creates the Home `Task`, saves `homeTaskId`, and sends the message through existing `Workbench` execution/storage/usage boundaries—preserving all existing `usage_records` and Pi runtime invariants with zero SQLite schema changes.
   - The Home `Task` is excluded from the Right Task Todo Panel, `SelectPendingInterventions` / Todo counters, and cannot be archived or deleted from the Todo panel. Work `Task`s (`Task.id !== homeTaskId`) populate the Right Todo Panel and `@Task` picker.
   - `@Task` routing sends directly to the selected work `Task` ID via existing `sendTaskMessage` or `interveneTask` IPC methods without polluting the Home `Task`'s Pi session history. Permanent WALLA Chat synthesizes its timeline chronologically from Home `Task` messages interleaved with work `Task` progress/delivery cards derived from shared `WorkspaceSnapshot` + cached `TaskDetail` records, plus a UI-only proactive suggestion card slot ready for Phase 3 Coordinator integration.

2. **Quick Look (`preview` Mode) Within `ADR-0001` Dual-Window Topology**:
   - Extend the companion controller state rather than creating a third `BrowserWindow`:
     ```ts
     export const COMPANION_MODES = ['buddy', 'command', 'bubble', 'preview'] as const;
     // preview window bounds: { width: 680, height: 560 }, centered on active cursor display
     // CompanionWindowState & setCompanionModeInputSchema add optional previewTaskId (UUID | null)
     ```
   - `bubble` mode transforms into the high-density **Compact Delivery / Intervention Card** (`400×244`, anchored above the buddy anchor). When `bubble` holds a completed `Task` with deliverables, clicking `直接预览` transitions the Companion `NSPanel` cleanly to `mode: 'preview', focus: true, previewTaskId`.
   - `preview` mode centers (`680×560`, clamped to cursor display work area) and renders the shared Quick Look Preview component (header + copy summary + expand to Workbench + safe Markdown report/table + screenshots + single-line inline follow-up bar). `Esc` closes `preview` back to `buddy` unless the inline follow-up input has unsaved text (`draftDirty === true`), and `blur` preserves `preview` while open so users can switch to another app and back while reading an `Artifact` (dismiss via `Esc` or `×`).
   - Clicking `直接预览` from inside the Main Window opens the exact same shared Quick Look Preview component inside an accessible `@radix-ui/react-dialog` overlay, keeping Main Window and Companion Window behavior identical.

3. **Mature Component Stack & Safe Markdown Rendering**:
   - Reuse installed `@radix-ui/react-tabs` (topbar mode switch & active/archived filter), `@radix-ui/react-select` (all selects in Workbench & Settings), `@radix-ui/react-popover` (`@Task` mention list & context/filter popovers), `@radix-ui/react-dialog` (in-window Quick Look & screenshot preview), `@radix-ui/react-alert-dialog` (destructive `Task` delete confirmation), `@radix-ui/react-checkbox` (custom amber macOS-style toggle switches), `@radix-ui/react-tooltip`, and `reicon-react` (linear icons; retire unused hand-drawn icon exports).
   - Add `react-markdown` + `remark-gfm` (zero raw HTML plugins) so all model replies, reports, GFM tables, lists, and fenced code blocks render safely under Electron's strict CSP (`style` / `script` nonce preserved) with a clean copy-code action.

4. **Scoped CSS Architecture, Typography & Zero Light-Mode Launch Flash**:
   - Load base design tokens, `'Geist Variable'` font rules, and reusable button/form primitives before view imports; isolate Settings layout rules from Workbench layout rules so Settings selectors never alter Workbench buttons or task items.
   - Adopt an explicit desktop type ramp (`11px` micro badges/timestamps, `12px` controls/metadata, `13px` standard UI & inputs, `14px` prose, `18px–22px` headings) and enforce accessible contrast for enabled, hovered, active, and disabled states in both Dark Graphite and Warm Paper Light themes.
   - Pass the persisted initial theme from the Electron main process into the window URL search parameters (or early preload bootstrap) and apply `data-theme` synchronously before React mounts so Light theme launches without a dark flash.

5. **Workbench & Settings Polish Details**:
   - **Workbench**: Remove visible bottom-right textarea resize handles across composers; fix task title alignment with its metadata row; replace developer-only session termination copy with plain WALLA terminology; auto-resize/compact the composer when idle; keep `Send` disabled contrast clean; reserve visible error banners for contextual inline feedback with direct recovery actions.
   - **Settings (7 Sections)**: Restore 5 distinct soft badge colors in Settings navigation; fix `模型与用量` layout (2-column grid cleanly aligned, compact `保存模型设置` button in card footer, localized thinking levels, searchable/collapsible 43-provider catalog pinning configured & primary providers first, Usage dashboard directly accessible); format macOS shortcuts with `⌥` / `⌘` / `⇧` glyphs alongside accelerator values; unify Daily Browser live green indicator and consolidated cards; align Built-in Skills title + description into calm left-aligned stacked or tabular rows.

## Testing Decisions

Keep tests at the two highest existing boundaries (no brittle CSS-class or internal state-shape assertions):

1. **Renderer / Store & UI Behavior Seam (Vitest + JSDOM + Fake Bridge)**:
   - Update and expand existing UI integration suites (`app`, `workbench`, `companion`, `settings`, `app-store` tests) against the typed bridge mock (`FakeGoalLeadBridge` extended with `homeTaskId` support if stored via preferences/bridge or local controller state and `'preview'` mode support):
     - **Permanent WALLA + `@Task`**: Plain messages bind to Home `Task` and stay out of Right Todo Panel; typing `@` or clicking `@ 指定任务` picks a work `Task`, sends directly to that `Task`'s `sendTaskMessage`/`interveneTask` with its `taskId`, and displays synced result inline in both Permanent WALLA Chat and Task Detail.
     - **Todo Panel + Single-Task Report + Safe Markdown**: Grouping (`等你点头` / `进行中` / `已完成`), search, `活跃 | 已归档` Radix tabs, collapse/expand, `← 返回 WALLA`, inline `Intervention` & browser-review gates, safe Markdown table rendering (verifying raw `<script>` / `onerror` HTML tags do not execute or inject elements), `AlertDialog` delete flow, and unconfigured onboarding redirect.
     - **Buddy Delivery Card & Quick Look**: Delivery card triggers Quick Look (`preview` mode) or opens Workbench; Quick Look displays summary/table/screenshots, copies summary, submits inline follow-up to the exact `taskId`, protects non-empty follow-up drafts across `Esc`, and collapses cleanly when empty.
     - **Settings**: Provider search/collapse filtering, valid limit bounds & locked state, Radix Select / Toggle Switch interactions, macOS shortcut labels, and theme switching.
2. **Host Topology & Real Electron Dual-Window Seam (Node Test Runner + Live Electron E2E)**:
   - Extend `DualWindowController`, `electron-ipc`, and `companion-window` Electron tests to cover: `'preview'` mode bounds/centering/clamping on cursor display, optional `previewTaskId` & `homeTaskId` strict Zod validation and v2 `window-state.json` backward-compatible persistence, non-activating `showInactive()` delivery discipline, `Esc` draft protection in `'preview'` mode, and light-theme initial paint without flash.
   - Run full automated gates (`npm run check`, `npm run build`, `npm run test:ui`, `node --test --test-concurrency=1 test/*.test.ts test/*.test.js`) plus a live macOS Electron E2E screenshot & DOM audit covering dark/light themes, Permanent WALLA + `@Task`, Task Report view, Quick Look over hidden Workbench, all 7 Settings sections, and `960×640` narrow viewport.

## Out of Scope

- Phase 2 capabilities: On-demand `Screen` capture tools, `~/Documents/WALLA/` `Folder Grant` file-write sandboxing, Trash deletion, and 3-tier `Command`/user `Skill`/lazy MCP execution.
- Phase 3 multi-`Task` concurrency engine overhaul: Removing `Workbench` single-execution lock, LRU worker sleep, `(browserId, tabId)` lease locking, SQLite v8→v9 migration, backend Coordinator `delegate_task` auto-splitting, and live backend proactive task generation.
- Phase 4 physical brand/scheme rename (`goallead://`, `window.goallead`, `GOALLEAD_*` env vars, `data/pi/*`, `scripts/oauth-page.mjs`).
- Live voice/speech-to-text controls.

## Further Notes

- **Execution Sequencing**: Implement in two focused code batches (no rework):
  - **Batch A (Workbench v2 + Desktop Delivery + CSS Isolation + Safe Markdown)**: `homeTaskId` + `'preview'` host/IPC support, typography/theme/CSS isolation + zero launch flash, `44px` Topbar, Permanent WALLA + `@Task` + Right Todo Panel + Single-Task Report + safe Markdown (`react-markdown` + `remark-gfm`), Buddy Delivery Card + shared Quick Look Preview.
  - **Batch B (Settings 7-Section Polish)**: Radix Selects & amber Toggle Switches, searchable/collapsible 43-provider list, footer-aligned save action, localized labels, macOS shortcut symbols, green browser status dot, aligned Skills rows, 5-color nav icon badges, followed by comprehensive live Electron dark/light/`960×640` visual E2E verification.
- **Strict Hygiene**: Never write third-party desktop-companion competitor brand names in specs, tickets, source code, comments, or tests.

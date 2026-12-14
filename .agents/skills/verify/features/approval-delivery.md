# Approval, delivery, and desktop emergency

Pending items surface where the user cannot miss them: the island shows a single approval card (plan, desktop action, or Stage B local-file/command/MCP action, with target/risk/detail rows), a delivery card when a run finishes, and the desktop-control emergency banner until the user stops it; the workbench task page carries the same decisions as `批准执行`/`批准本次`.

## Sub-features

- `approval-island-plan` shows the plan-approval card on the island with its summary text.
- `approval-island-desktop` shows the desktop-action card with target app, element, risk, and `批准本次`.
- `approval-workbench` shows the workbench `批准执行` primary action (accent-solid) with `发送` demoted.
- `approval-stage-b-card` renders optional `detailLines`, `sandboxWarning` (`role=note`), and a Folder-Grant scope switch defaulting to `仅本次任务`; ordinary risky approvals keep exactly `拒绝` + `批准本次`.
- `delivery-card` shows the delivery surface after live runs finish and clears its unread state on dismiss.
- `desktop-emergency-stop` shows the `桌面操控` banner with a fully visible `急停` control that collapses the banner when activated.

## How to get to it (user POV)

- Island: when a task waits on approval, the companion island switches to its approval surface with one card (`data-testid=island-approval-card`); when a run delivers, it switches to the delivery surface (`data-testid=island-delivery-card`).
- Workbench: open the waiting task from the task sidebar; its page shows `批准执行`.
- Desktop emergency: during desktop control, the island shows the `桌面操控` banner naming the current action; the `急停…` button stops it.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Preset is `workbench` or `all`. Approval and delivery fixtures are seeded by the harness; the desktop emergency banner is injected once at startup via `GOALLEAD_DESKTOP_SMOKE_MOCK=1`.

- **Emergency stop (first theme only).** The `desktop_control` surface appears, the banner contains `点击「导出」并选择 PDF`, and the stop button's rect is fully inside the viewport (`companion-desktop-control-<theme>.png`). Activating stop removes `[data-surface="desktop_control"]` entirely. The banner is injected once, so this is asserted only on the first theme.
- **Island plan approval.** A seeded plan event (`整理并输出报告`) puts exactly one `[data-testid=island-approval-card]` on screen with that summary; there is no `待处理队列切换` control (`island-approval-<theme>.png`). The harness then archives that task to clear the single-card surface.
- **Island desktop approval.** A seeded desktop approval shows `目标应用：备忘录`, `风险：会修改你的文档内容`, and exactly one `批准本次` button (`companion-approval-<theme>.png`); the fixture task is archived afterwards.
- **Stage B Folder-Grant approval (island).** A seeded pending `local_files` approval (`phase: 'requested'`) shows `文件夹：granted-folder`, `文件：plan.md`, the amber `role=note` sandbox warning, and `授权范围` with `仅本次任务` pressed by default. Clicking `长期授权` flips `aria-pressed`; `拒绝` and `批准本次` are both present (`island-stage-b-approval-<theme>.png`); the fixture task is archived afterwards.
- **Stage B Folder-Grant approval (workbench).** A second pending task renders the same detail rows/warning/scope in `InterventionPanel`; the harness scrolls `批准本次` into view and asserts it plus `拒绝` (`workbench-stage-b-approval-<theme>.png`).
- **Command + MCP approvals.** Two more pending tasks show the same two-button card with command/MCP detail rows/warning but no `授权范围` group; screenshots `island-command-approval-<theme>.png` and `island-mcp-approval-<theme>.png`.
- **Delivery.** After the seeded live runs finish, the `delivery` surface shows exactly one `[data-testid=island-delivery-card]` (`island-delivery-<theme>.png`), unread task ids are non-empty, and dismissing delivery clears them.
- **Workbench approval.** Create/seed `工作台方案确认`, open it from the sidebar: `批准执行` is visible with the accent-solid class while `发送` carries the demoted elevated-background class (`workbench-approval-<theme>.png`).
- **Proof.** Exit code 0, stdout JSON `ok: true` with the approval/delivery screenshots in `shots`, empty `consoleErrors`/`pageErrors`, artifacts retained after cleanup.

## Gotchas

- The island renders a **single** pending card: seed/archiving order matters — a second pending item before archiving the first breaks the count assertions. The harness archives each fixture task right after its screenshot; keep that order.
- The emergency banner exists only once per launch (startup mock injection); expecting it again on the second theme fails by design.
- Delivery proof requires the unread-clearing step: a visible delivery card with uncleared unread ids is an incomplete journey.
- Approving from these fixtures is not driven end-to-end here; the observable end state is the rendered decision surface (and, for the emergency banner, its disappearance after stop).
- The task-detail Folder-Grant event is `phase: 'approved'` history; the pending card is a separate seeded task. Don't confuse the two.
- `detailLines` has an `审批详情` aria-label but no visible heading; assert the row text, not a heading.
- The island scope buttons are distinguishable by `aria-pressed` + styling; the harness clicks `长期授权` before the screenshot, so a screenshot alone proves the persistent selection, not the initial task default. Assert the default first.
- Command/MCP cards have distinct detail rows but share the same two-button/no-scope contract; the smoke seeds one of each capability, not every possible tool/server name.

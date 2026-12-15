# Home Owns Foreground Desktop Actions; Background Tasks Run Concurrently Without Foreground Tools

**Wick** separates work by execution boundary rather than layering concurrency locks onto a single monolithic `Task` role: **`Home`** exclusively owns live, single-lane foreground actions on the user's active desktop and daily browser (Desktop Control and Browser Use, completing immediate on-screen work directly without creating a `Task`), while **`Task`** is strictly an asynchronous background workspace container (`web_fetch`, local files / `Folder Grant`, `Controlled Command`, `MCP Server`, `Skill`, and `Artifact`) that never touches the user's foreground desktop or browser and therefore runs concurrently across distinct `Task`s without a global single-task slot.

## Considered Options

- **Concurrent browser `Task`s with dedicated Chrome working windows and `(browserId, tabId)` leases (earlier roadmap, dropped)**: Required multi-window browser lifecycle management, cross-task tab contention errors, and complex lease retention across `Intervention` waits, while still mismatching how users actually delegate live on-screen help vs background batch work.
- **Dual `Task` modes (`foreground` single-slot vs `background` concurrent)**: Forced quick on-screen actions (checking an open page, clicking a button, pointing out a failure) to leave behind persistent `Task` records and required foreground-queue promotion semantics whenever a background `Task` hit a browser wall.
- **Global single `Task` slot with `#maxResidents = 4` and global settings lock (prior implementation, dropped)**: Serialized independent background work (`web_fetch`, file organization, controlled commands, MCP) behind one lane and blocked global model/provider edits whenever any `Run` was active.

## Consequences

- `Home` gains Desktop Control and Browser Use capabilities while keeping the exact same host safety boundaries: `Approval` confirmations for high-risk actions, `Option+Esc` / island emergency stop / human input takeover pauses, and the rule against closing the user's browser or existing tabs (see [ADR-0003](./0003-auto-context-and-desktop-control-boundary.md)).
- `Task` no longer receives Browser Use or Desktop Control tools; cross-`Task` resource arbitration simplifies to a shared path-prefix read/write lock over `Folder Grant` paths and writable `Controlled Command` roots, plus arrival-order FIFO `Intervention` projection so concurrent tasks cannot steal focus mid-click.
- Global `workspace.busy`, cross-task `queued` status, and global configuration locks are retired; same-container concurrent sends (`Home` or an individual active `Task`) return `409`, and worker eviction applies only to idle processes via LRU hibernation.

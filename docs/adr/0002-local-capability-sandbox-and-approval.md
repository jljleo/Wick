---
status: accepted
---

# Host-Enforced Local Capability Boundary: Folder Grants, Trash-Only Deletion, and Tiered Approvals

WALLA enables L2 local files, controlled commands, `Skill`s, and MCP servers through host-enforced proxies rather than exposing raw filesystem or unguarded shell access to the model. All local paths are gated by a managed default `Artifact` directory plus explicit user `Folder Grant`s (with canonical realpath validation and hard-blocked sensitive paths), destructive deletion is replaced with approval-gated system Trash, and mutating commands, `Skill` scripts, and non-read-only MCP calls all funnel through one unified `Approval` gate.

## Considered Options

- **Implicit home-directory read access / unguarded shell (rejected)**: Too broad a privacy and blast radius for general productivity users; one errant command could expose credentials or wipe user files.
- **No local shell or MCP at all (rejected)**: Caps WALLA below real L2 workflows such as batch spreadsheet/PDF processing and user-configured integrations, even though the underlying Pi SDK already provides injectable `operations` proxies and MCP hooks.

## Consequences

- **Filesystem proxy**: Built-in file `Tool`s must wrap `operations` in host-enforced checks against `Folder Grant` (per-`Task` or persistent trust) and the default `Artifact` directory; single dropped files remain read-only `Context`; overwriting existing files requires `Approval` (optionally allowed for the remainder of the `Task`), while deletion must use OS Trash (`shell.trashItem`) and always require per-action `Approval`.
- **Three-tier command gate**: `Command` `Capability` is enabled by default (toggleable in Settings) with read-only allowlisted commands auto-approved inside granted folders, mutating/script/network commands gated by plain-language `Approval` cards (once or per-`Task`, never permanent global bypass), and privilege escalation / recursive `rm` / credential paths (`~/.ssh`, `Keychain`, `data/pi/auth.json`, `.env`) hard-blocked.
- **Extensions under one trust roof**: Local `SKILL.md` directories can read `references/`, but bundled scripts still pass through the command `Approval` gate; MCP servers (`stdio` / `streamable-http`) start at zero pre-installed, require explicit trust confirmation, load `Tool`s lazily (`deferred`), and route non-read-only or `destructiveHint` calls through `Approval`.

# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in `.scratch/`.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file
- Codebase audit research slices live under `.scratch/<feature-slug>/research/<NN>-<slice>.md`, synthesized in `.scratch/<feature-slug>/summary.md`
- Triage and design rulings are recorded in `.scratch/<feature-slug>/decisions.md`
- Pre-merge code review findings and remediation logs live in `.scratch/<feature-slug>/review-findings.md`
- Triage state is recorded as a `Status:` line near the top of each issue file (see `triage-labels.md` for the role strings)
- Comments and conversation history append to the bottom of the file under a `## Comments` heading

## When a skill says "publish to the issue tracker"

Create a new file under `.scratch/<feature-slug>/` (creating the directory if needed).

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will normally pass the path or the issue number directly.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a file with one **child** file per ticket.

- **Map**: `.scratch/<effort>/map.md` (the Notes / Decisions-so-far / Fog body).
- **Child ticket**: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); a `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `.scratch/<effort>/issues/` for files that are open, unblocked, and unclaimed; first by number wins.
- **Claim**: set `Status: claimed` and save before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, then append a context pointer (gist + link) to the map's Decisions-so-far in `map.md`.

## Ticket quality bar (cross-agent handoff)

- Write acceptance criteria as checkable boundary conditions (invalid inputs/error codes, failure fallbacks, invariants, and exact verification commands).
- Map every file in `Owned files` and every `Item ID` to at least one standalone `- [ ]` acceptance checkbox (never bundle multiple requirements into one compound bullet); before marking a ticket `Status: done`, append an `ID → automated test / verification evidence` table.
- Remediation logs in `review-findings.md` follow the same bar: every closed finding cites `finding ID → test file:test name` present in the actual `git diff`, and any re-review inspects the full `git diff <prev-review-head>..HEAD` (never only the final docs commit).
- Inline shared cross-ticket contracts (core types, Zod/IPC schemas, exported signatures, and file ownership) so independent or parallel execution agents never drift; omit internal implementation code.
- For multi-track or multi-ticket specs, run one fresh session per ticket or track and commit each verified slice before `/code-review`, rather than accumulating 100+ uncommitted files in a single diff.
- Commit frozen planning/ADR docs (`docs/adr/`, `.scratch/<pivot>/`) separately from feature-wave branches and commit completed slices before `$code-review`, so `git diff <base>...HEAD` cleanly bounds the reviewed diff.

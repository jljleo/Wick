# WALLA Wave 3 双轴初审任务（Codex）

## Target

Review the complete Wave 3 change set on branch `feat/walla-wave3-home-browser`, base `main` at `0d484d6`. Review range: `git diff main...HEAD` and `git log --oneline main..HEAD`. Do not modify product code, tests, docs, or configuration. The only file you may create/write is:

`/Users/wangli/CodeLead/.scratch/walla-wave3-home-browser/review-findings.md`

Write all findings there in Chinese, then report a concise summary with counts by severity and the highest-risk items.

## Required inputs

Read these files before judging:

- Spec: `.scratch/walla-wave3-home-browser/spec.md`
- Tickets 01–07: `.scratch/walla-wave3-home-browser/issues/01-web-fetch-capability-and-ssrf-guard.md` through `07-wave3-guardrails-smoke-verification-and-docs.md`
- Standards: `AGENTS.md`, `CODING_STANDARDS.md`, `GLOSSARY.md`
- Architecture: `docs/architecture.md`
- Diff: `git diff main...HEAD`

## Axis A — Standards review

Review the code against this repo's documented standards, not generic taste. Cover at minimum:

- Trust boundaries: every IPC/external input validated with strict Zod at the host boundary; renderer never touches fs/raw debug protocol/unauthorized execution.
- User data isolation: `data/pi/settings.json`, `data/pi/auth.json`, model/provider auth, `usage_records`, and user workspaces untouched by Home migration/task deletion.
- Browser safety: never close the user's daily browser process or pre-existing tabs; temp-tab cleanup only closes tabs created by WALLA and only on `succeeded && !uncertain`.
- Strict write / loose read compatibility; backwards compatibility for legacy `Browser Agent` snapshots and `homeTaskId`.
- Async correctness: generation guards, cancellation, AbortSignal propagation, queue draining, no lost images/drafts or double dispatch.
- Error handling and data-loss boundaries; transaction/cleanup ordering.
- Security of `web_fetch`: SSRF checks on every redirect, DNS multi-record, size/time limits, no credential leakage.
- Test quality: behavior-level assertions, no weakened thresholds, real seams.
- `src/electron/csp.mjs` zero diff, `SCHEMA_VERSION = 8` unchanged, no new dependencies.

For each finding include: severity (`P0` blocker / `P1` must-fix / `P2` should-fix / `P3` nit), `path:line`, what is wrong, user impact, and a concrete fix. Do not report style preferences that the repo standards do not require.

## Axis B — Spec review

For every ticket 01–07, verify the implementation against its acceptance criteria and canonical contracts. Flag:

- Missing or partially implemented behavior.
- Implemented behavior that contradicts the spec/ticket.
- Acceptance claims in evidence tables that the code/tests do not actually support.
- Gaps between unit tests and the real user scenario (Home dispatch/continue/reassign, FIFO queue, background tabs, runtime context, voice routing, temp-tab cleanup, UI de-foregrounding).
- Any place where a claim of "done" is unsupported, or a required verification command was not actually run/passing.

Use a ticket-by-ticket table: ticket, verdict (`pass` / `partial` / `fail`), evidence, gaps.

## Output format

Create `.scratch/walla-wave3-home-browser/review-findings.md` with:

1. `# WALLA Wave 3 初审发现`
2. Review metadata: commit range, date, axes, commands the reviewer actually ran.
3. `## 结论` — overall verdict and counts (P0/P1/P2/P3).
4. `## Standards` — findings ordered by severity, each with path:line and concrete fix.
5. `## Spec` — ticket-by-ticket table and gaps.
6. `## 未覆盖 / 风险` — residual risks and what was not verified.

Do not edit anything else. Do not commit. If you find no issue in an axis, say so explicitly and cite the evidence you checked.

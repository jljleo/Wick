# Codex receipts and briefs

Run after rebuilding and checking the host with `npm run doctor`. Keep this profile separate from `all` because it starts connected. The temporary CLI handles fixture requests locally without opening a real account. Seeded SQLite receipts test the presentation and host actions, not actual delivery.

```sh
npm run --silent smoke:ui -- --preset codex --theme both --size 960x640 --out "work/verify-evidence/$(date +%Y%m%d-%H%M%S)-codex"
```

- Open Wick · 专属对话 and island tasks. Check 本轮已收到 and 已排入下一轮 in details. Open the login task and verify its project and original request. 打开原会话 appears only on an eligible completed brief.
- For the unconfirmed receipt choose 重新投递. The original image is unavailable in a fresh process. Both windows must warn about duplicate execution, offer 仅重投原话 and return to the retry action after 取消. Inspect `codex-{main,island}-<theme>.png`.
- During evidence follow-up, confirm 正在核对证据 in the task drawer without an early brief or the private follow-up text. Stop following from the workbench. The receipt should keep its completed state and lose the checking label. Resume through the host and verify the label returns until the evidence is finalized. Inspect `codex-{checking,stopped}-<theme>.png`.
- A separate completed turn appears in 工作简报 and the island delivery card. Check all four lines for Codex's report, Wick's evidence, missing mobile verification and the pending supplement. Inspect `codex-brief-{main,island}-<theme>.png`.
- Keep logs out of the initial view. Expand 完整报告 and then all 50 command records. Check the footer hit targets, read-only material, focus and per-turn read state in both windows.
- Use the fixture CLI to request an answer. Check that mock dictation fills only the initiating question and never auto-sends. Choose 输入框下方 on the island, submit and verify the exact native answer. Approve one MCP confirmation on the island and assert that only the once value is sent. For a file request without scope both windows must offer only refusal. Decline in the workbench and check the native response. Never launch an external app from smoke.
- Inspect both confirmation surfaces for the exact command prefix and the session expiry notice. Confirm the proposed rule in the island and the file session grant in the workbench. Check the exact native responses and absence of unsupported scopes.
- Check that parallel running sessions have distinct labels in the closed island. Reopen the most recently read brief in the drawer without creating a new unread delivery.
- Open the login task from its brief title. With a draft present, click 也测下手机端. Assert one fixed text request reaches the same fixture thread, the draft and task title survive, and no verification is claimed. Check `codex-deck` and `codex-followup`. Require 26 screenshots per theme, exit zero, `ok: true` and empty console/page errors. The CLI is a fixture, so this does not prove a mobile test ran.

## Other boundaries

- The [settings](settings.md) journey exercises consent and priority. The normal [approval](approval-delivery.md) fixtures are internal. Run `npm run test:ui -- test/ui/m1-external-approval.test.tsx test/ui/home-task-ref-card.test.tsx test/ui/island-drawer.test.tsx` for external approval identity, original-context confirmation and terminal fallback. These tests use a bridge double.
- Run `node --test --test-concurrency=1 test/m1-main-dispatch.test.ts test/m1-observation-approval.test.ts` for directory choice, native default cwd, expired approvals, disconnect recovery, late receipts, five-minute expiry and stale confirmation rejection.
- A real microphone, screen capture, foreground focus, CLI history and opening the correct native thread require the separate #9 journey. Never point this fixture at a user's profile or treat its seeded evidence as proof of model execution.

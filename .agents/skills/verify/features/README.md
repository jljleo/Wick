# Wick verification map

Choose the app generation before driving. Use the V2 paths below for current development. The preset recipes farther down cover V1.

## V2 acceptance

On a developer Mac, run `npm run smoke:v2` for source changes or `npm run smoke:package:v2` for an existing build. Use `npm run verify:v2 -- voice` for cross-app input focus, `home` for conversation, `errors` for failure notices and `interrupt` for steering. These journeys run in Tart. Follow the [isolation rules](../SKILL.md#v2-preview-and-standalone-package) even when a journey fails.

Use the [V2 launch and evidence steps](../SKILL.md#v2-preview-and-standalone-package). Pick the affected journeys and start at the entry point a user sees. A seeded state or direct IPC call can arrange a scenario. Show the visible action and its effect before marking the path covered.

- **Continue from where the previous step left the user.** Avoid resetting scroll position, focus or selection in the test between actions. Check active input and passive updates separately. For example, send a follow-up from the first screen of a long answer without scrolling to the bottom. Separately, check that an incoming answer preserves the reader’s place while they browse history.
- **Check overlapping states.** Verify which turn each message belongs to, which notice takes priority and which actions remain available. For example, if a new request fails during playback of an earlier answer, users should see the new failure and still be able to stop the earlier audio. Test both orders of completion and check that ending one state leaves the other intact.

| Journey | What to observe |
| --- | --- |
| Island → settings → provider | Reach the requested control from the island. For model availability, change a checkbox, save, inspect the picker, then reopen. Separately dismiss an uncommitted edit and verify the prior choice survives. |
| Permission guide → system window | Check the guide and target together, including after moving the target or reducing available space. Keep the target row, switch and drag path usable. A cropped guide cannot establish this. If only simulated geometry is available, record that limit and leave real placement for manual verification. |
| Connection → directory refresh | Exercise success followed by a downstream failure. For example, save a connection, fail directory loading, then retry just the directory. Confirm the saved connection remains visible and the recovery action addresses the failed step. |
| Settings → exit → reopen | Reuse only the test profile for this journey. Verify persisted choices through the reopened UI and distinguish them from transient drafts. |

Review full-window captures against [Wick design guidance](../../../../DESIGN.md#v2-操作与反馈). At the intended size, identify the primary action, flag duplicate instructions or competing controls, and inspect crowded lists with scrolling active. Compare idle, busy and result states for obscured targets or layout shifts. Check keyboard access and preserve essential cost, privacy and recovery cues.

### Interaction coverage

For each fixed action, cover every applicable state, focus location and input method. Include transitions where the target changes. For example, try Esc inside the island and in another app, both while holding the voice shortcut and after releasing it. Check single modifiers, modifier combinations and shortcuts with a main key. Exercise click cancellation where available.

Use the [interruption rules](../../../../v2/SPEC.md#回答字幕与播报) to identify what one press should affect. Check the outcome against the same message or run. Silence alone cannot establish that input was cancelled.

| Action | Evidence for a pass |
| --- | --- |
| Cancel input | After key release and any late recognition result, Home has no new user message. Cancelling a spoken follow-up leaves the original request running. |
| Stop execution | Home retains the submitted message and marks its run stopped. No late answer appears or plays. |
| Stop playback | The full published answer remains in Home. Speech and answer captions stop and stay stopped through the next sentence. |

### Screen evidence

Use distinct test cards. Ask for the earlier card in ordinary language before giving its screenshot ID. Reserve a different, undisclosed detail for each lookup so the model cannot answer from prior text. Record each stage separately. Leave unobserved stages unverified.

| Stage | What to check |
| --- | --- |
| Capture | Check the marker on the display under the pointer when the user releases the voice shortcut or sends new text. |
| Message binding | Match each screenshot ID to its original user message, including follow-ups. The recall question may have its own screenshot. |
| Tool retrieval | Request an available ID with `view_screen` and verify the matching card. For an unavailable ID, verify that the tool reports it without substituting another image. |
| Model selection | Compare the model's choice on the ordinary-language request with the intended ID. Distinguish an ID quoted in the answer from an observed tool argument. A successful explicit lookup proves only retrieval. |
| Answer | Check the requested details against each original card, including which card supplied each value. |

Use synthetic images for request inspection. Never save private screen contents or raw user requests to fill an evidence gap.

### Visual and interaction review

- **Compare one visual change at a time.** When judging alternatives, keep the content, window size and UI state identical. For example, compare bubble fills with the same conversation and spacing. If several details changed together, record the preference for the whole variant and leave the cause open.
- **Check what each status implies.** Read success, warning and error cues together before hovering. Compare what a user could infer with what the app actually verified. Flag reused symbols that suggest a stronger result, such as a saved connection appearing to prove that a model answered.
- **Follow the next step through to completion.** At each step, use the visible cues to decide what to do next. Flag any point where the route requires guessing. If the picker says all models are disabled, follow its guidance to enable one, return and select it.

### Model call evidence

Report each layer separately as passed, failed or untested. Link the observation for each result and identify any substitutions. Leave unauthorized calls untested. A local-only run must stay on loopback with synthetic credentials.

| Layer | Evidence for a pass |
| --- | --- |
| Request contract | Inspect the SDK payload for the selected model and reasoning level. Distinguish the reply allowance from any shared reasoning and output limit. Record which responses the test supplied. |
| Network transport | Keep Electron’s real network send. Verify that the receiving server observed the intended request and that Pi consumed its streamed response. A stub at the send boundary skips this check. |
| Local inference | For changes to model requests, streaming or restart recovery, run [the local inference check](../../../../v2/README.md#本地真实模型回归) on the target package with `npm run test:local-model:v2` when local weights are available. Identify the actual model and any substituted provider or model ID. Check the generated text and Wick’s visible result. |
| Live provider | With explicit authorization for the account and any cost, verify a reply from the selected provider and model. Record the authentication method. For restart coverage, quit normally, reopen the same isolated profile and test again. Report the second result separately. |

## V1 regression map

Frozen V1 preconditions, driving conventions, proof rules and the 11 V1 feature files live in [v1-map.md](v1-map.md).

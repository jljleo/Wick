# Trigger-Time Ephemeral Auto-Context, Tiered Desktop Control, and Kill-Switch

WALLA avoids continuous screen recording and brittle pixel-first automation by combining **trigger-time ephemeral auto-context** (single-shot capture only at Dynamic Island submit or global voice release, never inside Main Workbench), **least-intrusive capability routing** (`web_fetch` > connected Chrome Extension isolated `WALLA` Tab Group > L2.5 `AXUIElement`/URL > L3 `CGEvent`) behind a **Foreground Desktop Mutex**, and a **3-layer kill-switch/takeover stop** (Priority-1 island stop strip, `Option+Esc` fallback hotkey, and physical human input takeover pausing into `needs_review`).

## Considered Options

- **Always-on screen recording / OCR daemon**: Wastes battery/CPU, creates continuous privacy risk, and conflicts with macOS Screen Recording expectations.
- **Pure L3 pixel-coordinate clicking for all web and app tasks**: Brittle across DPI/layout changes and unnecessarily steals foreground focus when `web_fetch` or background Chrome Extension tabs suffice.
- **Allowing desktop control directly from `Home`**: Risks unintended foreground hijacking during casual chat; desktop control tools are restricted to background `Task` runs.
- **Mixed vision + text-only model catalog**: Dropped in favor of exposing only vision-capable models (`supportsImage === true`) so auto-context and L3 desktop control behave uniformly without degraded text-only UX.

## Consequences

- Cleanup/stop closes only WALLA-created temporary tabs in the `WALLA` Tab Group and never closes user tabs or the browser process.
- **Known trade-offs**:
  - Auto-captured frames are strictly ephemeral locally (stripped before `session.jsonl`, never written to disk), but are still transmitted to the configured model API without a custom sensitive-app blocklist or persistent island indicator (relying on the Settings toggle and macOS native window protections).
  - High-consequence desktop actions rely on `requiresApproval` declared by the model rather than host-enforced app/action rules, which leaves a prompt-injection gap until host-side guardrails are tightened.
  - Exposing only vision-capable models excludes text-only models even when auto-context and desktop control are disabled.
- Voice pipeline decisions originally drafted alongside this ADR are owned by [ADR-0004](./0004-zero-cost-voice-pipeline-and-audio-privacy.md).

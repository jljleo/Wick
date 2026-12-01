# 05: Quick Look 可拖移与完整上下文、安全外链打开、`CodeBlock` 与 `TaskCard` 精度修复

**Wave:** Wave 2  
**Covers:** `UX-15`, `UX-16`, `UX-17`  
**Blocked by:** 04  
**Status:** ready-for-agent

**What to build:** Upgrade Quick Look, SafeMarkdown, CodeBlock, Message, and TaskCard so reading reports, inspecting screenshots, opening links, and scanning task cards feel accurate and effortless:
1. **Quick Look Context, Dragging & Esc Isolation (`UX-15`)**:
   - Make Companion `'preview'` mode draggable from `.quick-look-header` (set `-webkit-app-region: drag` on the header and `no-drag` on interactive buttons/badges inside it).
   - Display a compact prompt/error/status strip above the deliverable (showing user's latest question, `task.error` if failed, and explicit reason banner whenever `blocked` disables the follow-up input—with a quick `"去处理"` action for pending/review states).
   - Fix `ArtifactGallery` lightbox `Escape` double-handling inside Companion `'preview'` mode: prevent `Escape` on the inner Dialog from bubbling to `CompanionRoot`'s window `keydown` handler so pressing `Escape` closes *only* the screenshot modal.
   - Auto-reset `"复制摘要"` `copied` state after 2 seconds; make Main Window `QuickLook` Dialog respect draft protection symmetrically across `Escape` and backdrop clicks (or preserve QuickLook drafts per `taskId` in store/App).
2. **`SafeMarkdown` Safe External Links, Image Fallback & Wide Table Scroll (`UX-16`)**:
   - Add `openExternalUrl` IPC (`window:open-external`, 45 -> 46 invoke channels), strictly allowing `^https?:\/\/` URLs with no embedded credentials via `shell.openExternal`.
   - Clicking an `https://` link in `SafeMarkdown` offers a sleek inline/popover action (`打开链接` / `复制链接` + displays the actual target URL/hostname) with an auto-clearing `2s` toast positioned visibly instead of permanently pinned below the fold; replace `img: () => null` with a calm `[图片: {alt || '已隐藏外部图片'}]` placeholder badge; wrap Markdown `<table>` in `<div className="my-2 overflow-x-auto">`.
3. **`CodeBlock`, `Message` & `TaskCard` Precision (`UX-16`, `UX-17`)**:
   - `CodeBlock` + `SafeMarkdown.tsx`: recursively extract all nested text nodes from `node` (never copying `""` on highlighted spans), disable Copy button when text is empty, reset `copied` after 2s, and show `"复制失败"` on clipboard rejection.
   - `Message`: add `min-w-0` to content wrappers and a subtle hover copy button per message.
   - `TaskCard` + `progress.tsx`: only play `animate-pulse` indeterminate progress when `task.status === 'running'`; show clean stopped/failed states on progress bar & step icons (`AlertCircle`/`X` on failure instead of amber `<Clock>`); cap card preview height with ellipsis/fade, show `"还有 N 条历史消息"` when earlier turns exist, and surface `task.error` + direct pending indicator badge.

**Scope & file ownership:**
- **Owned files:**
  - `src/electron/contract.ts`
  - `src/electron/ipc-channels.ts` (45 -> 46 invoke channels: add `openExternalUrl`)
  - `src/electron/ipc-actions.ts`
  - `src/electron/preload.ts`
  - `src/electron/main.ts`
  - `src/renderer/App.tsx` (symmetric QuickLook draft guard/persistence)
  - `src/renderer/companion/CompanionRoot.tsx`
  - `src/renderer/companion/companion.css`
  - `src/renderer/components/QuickLookView.tsx`
  - `src/renderer/components/SafeMarkdown.tsx`
  - `src/renderer/components/ui/progress.tsx`
  - `src/renderer/components/ai-elements/code-block.tsx`
  - `src/renderer/components/ai-elements/message.tsx`
  - `src/renderer/components/ai-elements/task-card.tsx`
  - `src/renderer/workbench/ArtifactGallery.tsx` (stop Escape propagation on inner screenshot Dialog + Prev/Next keyboard/button navigation)
  - `test/electron-ipc-channels.test.ts`
  - `test/electron-ipc.test.ts`
  - `test/ui/safe-markdown.test.tsx`
  - `test/ui/quick-look.test.tsx`
  - `test/ui/workbench.test.tsx`
  - `test/ui/companion.test.tsx`
  - `test/ui/helpers/fake-bridge.ts`
- **Untouched areas:** `src/storage/*`, `src/core/*`, `src/pi/*`, `src/renderer/settings/*`.

**Canonical contracts:**
```ts
// src/electron/contract.ts & ipc-actions.ts
export const openExternalUrlInputSchema = z.object({
  url: z.string().trim().min(1).max(2048).refine(value => {
    try {
      const parsed = new URL(value);
      return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password;
    } catch { return false; }
  }, '仅支持打开安全的 HTTP/HTTPS 外部链接。'),
}).strict();

// ipc-channels.ts: openExternalUrl: 'window:open-external' (total invoke channels = 46)
```

**Requirements & edge cases:**
- **XSS / Protocol security**: `openExternalUrl` must reject `javascript:`, `file:`, `data:`, and credentialed URLs (`https://user:pass@...`) at Zod validation on the host boundary; tests in `test/electron-ipc.test.ts` must verify rejection.
- **No `img` HTML execution**: Markdown `<img>` fallback renders plain text/badge only (still zero `<img>` tags in `SafeMarkdown`, keeping `test/ui/safe-markdown.test.tsx:34` `querySelector('script, img') === null` passing).
- **ArtifactGallery keyboard UX (`UX-29` overlap)**: Include Prev/Next arrows + `1 / N` counter + `ArrowLeft`/`ArrowRight` in `ArtifactGallery` preview modal, and stop `Escape` propagation (`event.stopPropagation()` / `onEscapeKeyDown`) so Companion `preview` stays open when closing the image zoom.

**Acceptance criteria:**
- Failed/cancelled/idle `TaskCard`s never pulse with the 42% progress bar.
- Clicking an `https://` link shows the URL clearly and lets users open it in default browser (`openExternalUrl`) or copy it (with 2s auto-clear notice).
- Opening a zoomed screenshot in Companion `preview` and pressing `Escape` closes *only* the image modal, leaving Quick Look intact.
- `QuickLookView` explains why `继续微调…` is disabled when `blocked` (archived/running/pending/busy).

**Verification commands:**
- `npm run check && npm run build`
- `npm run test:ui -- test/ui/safe-markdown.test.tsx test/ui/quick-look.test.tsx test/ui/companion.test.tsx test/ui/workbench.test.tsx`
- `node --test test/electron-ipc-channels.test.ts test/electron-ipc.test.ts`

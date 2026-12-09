# Slice 07: Renderer App, Store & Companion Island
Revision: 0eba8ad

## File Coverage
| File | Total Lines Read | Status | Brief Note |
| --- | --- | --- | --- |
| `src/renderer/App.tsx` | 396 | 3 findings | Companion `startupError` renders opaque non-hit-tested box; `resetTask` leaves QuickLook open; voice-error `Esc` & modal hotkey guards incomplete |
| `src/renderer/main.tsx` | 15 | OK | Theme initialization and CSP nonce propagation clean |
| `src/renderer/index.html` | 12 | OK | Minimal HTML shell (`lang="zh-CN"`, title `WALLA`) |
| `src/renderer/vite-env.d.ts` | 7 | OK | `window.goallead` typing matches `preload.ts` (physical rename deferred to Wave 7) |
| `src/renderer/store/app-store.ts` | 625 | 4 findings | Async races (`reloadAll`/`refreshTask`/`reconcileImageSubmissions`), `inspectedArchivedId` clobber, 404 zombie chips, `lastErrorScope` drift, unbounded `taskDetails`, dead `clearVoiceDraft` |
| `src/renderer/lib/bridge.ts` | 11 | OK | Bridge lookup and document theme/motion attributes clean |
| `src/renderer/lib/cn.ts` | 6 | OK | `clsx` + `tailwind-merge` helper clean |
| `src/renderer/lib/errors.ts` | 7 | OK | Safe UI error extraction clean |
| `src/renderer/lib/screenshot-cache.ts` | 15 | 1 finding | FIFO cap (40×2MiB); never invalidated when tasks are deleted |
| `src/renderer/lib/thinking-levels.ts` | 11 | OK | Label map matches `ThinkingLevel` union |
| `src/renderer/lib/window-role.ts` | 5 | OK | Query param role parser clean |
| `src/renderer/hooks/use-copy-feedback.ts` | 55 | 1 finding | `copy()` can arm `setTimeout` after unmount if clipboard promise settles late |
| `src/renderer/styles/app.css` | 409 | 1 finding | `html[data-theme="light"]:has(.companion-root)` fallback leaks opaque light/dark body background when `.companion-root` unmounts |
| `src/renderer/companion/CompanionRoot.tsx` | 362 | 2 findings | `hoveringRef` desyncs from host after `voice_listening`/drawer transitions; `tasks` passed unsorted to `IslandLiveWings` |
| `src/renderer/companion/IslandApprovalCard.tsx` | 393 | 1 finding | Redundant `refreshTask` populating unused `taskDetails`; form `<input>` lacks IME `isComposing` `Enter` guard |
| `src/renderer/companion/IslandDeliveryCard.tsx` | 153 | OK | Unread priority, Markdown stripping, screenshot cache reuse & `Esc` handling clean |
| `src/renderer/companion/IslandDrawer.tsx` | 1113 | 5 findings | Missing `dirty` unmount cleanup & post-send zombie chips; voice draft head-of-line blocking; unreachable `staleTarget` warning; 409 misattribution; stale `blurTimer` closure; 1,113-line God component, dead `escape-hint` listener & duplicated paste/drop |
| `src/renderer/companion/IslandDropZone.tsx` | 55 | 1 finding | Accepts non-supported `image/*` subtypes and counts attempted `images.length` as staged in mixed-drop notice |
| `src/renderer/companion/IslandHoverPeek.tsx` | 35 | 1 finding | Silently swallows `startVoiceCapture` errors via `.catch(() => {})` |
| `src/renderer/companion/IslandLiveWings.tsx` | 65 | 1 finding | Left wing uses green pulse dot even for `waiting`; pill 2-col `auto` grid lets right wing squeeze left wing |
| `src/renderer/companion/IslandQuickLook.tsx` | 93 | 2 findings | `Esc` deadlock & stuck `draftDirty` when previewed task becomes invalid/archived while dirty; `escapeHint` clips composer bottom |
| `src/renderer/companion/IslandReservedSlots.tsx` | 31 | OK | Wave 4 `desktop_control` placeholder intentionally deferred |
| `src/renderer/companion/IslandVoiceListening.tsx` | 133 | 1 finding | `staticBars` ignores OS `prefers-reduced-motion`; `停止并识别` enabled during `starting` phase |
| `src/renderer/companion/WallaBuddySvg.tsx` | 71 | 1 finding | Global `mousemove` updates state when hidden (`display: none`); unused non-idle `Mood` variants |
| `src/renderer/companion/companion.css` | 772 | 4 findings | `ImageContextBar` Dialog overlay/position not covered by `.workbench-overlay`/`.artifact-dialog`; `.island-quicklook-body` clips Esc hint; `.buddy-eye-lid` missing `transform-box: fill-box`; `.island-voice-meter i` missing from `@media` reduced-motion; dead `.command-model` / `.island-voice-bars` CSS |
| `src/renderer/companion/island-cards.css` | 345 | OK | Card layout, truncation, focus rings, and reduced-motion rules clean |
| `src/renderer/companion/island-drawer.css` | 640 | 2 findings | Pill-mode `.island-drawer` `max-height` + shell chrome (`100vh + 8px`) clips bottom 8px; dead `.island-target-identity` & `.island-drawer-hint` rules |
| `src/renderer/companion/island-selectors.ts` | 4 | OK | Shared `ISLAND_OVERLAY_SELECTOR` and `ISLAND_HIT_SELECTOR` clean |

## Findings

### [S07-1] [P1] [编码与生命周期] `app-store.ts` 存在异步乱序覆盖、`inspectedArchivedId` 误清与对账竞态
- **Location**: `src/renderer/store/app-store.ts:L226-L326`, `L399-L432`, `L447-L457` (verified-static)
- **Evidence**:
  - `reloadAll()` (`L399-L432`) 无 `active` / `changed` / 单调代际保护，也不调用 `reconcileImageSubmissions(workspace)`；并发推送到达时会直接以旧快照覆盖较新的 `companionState`/`workspace`/`agentState`。
  - `runScopeSync('workspace')` (`L250-L263`) 在 `await reconcileImageSubmissions` 后绕过 `inFlightTasks` 直接调用 `api.getTask`，并在 `L258` 合并回 `state.taskDetails`，可把已删除/已归档任务写回或用旧详情覆盖更新的 `refreshTask` 结果；同理旧 `refreshTask` 在任务删除后完成也会回填 `taskDetails`。
  - `refreshTask` (`L451`) 执行 `inspectedArchivedId = detail.task.archivedAt !== null ? detail.task.id : null;`，任意活跃任务刷新（如 `CompanionRoot` / `PermanentChatView` 拉取 `homeTaskId`）都会把正在查看的归档任务 ID 清空，导致下一次 `workspace` 同步 (`L242`) 将其从 `taskDetails` 裁剪。
  - `reconcileImageSubmissions` (`L306, L319-L324`) 在任务被删除 (`!task`) 时因 `!run` 永远 `continue` 残留 `submitted`；且 `await getTask` 返回后无条件写 `submitted: undefined`，未校验 `current.submitted?.runId === submitted.runId`。
- **Impact**: 多窗同步、恢复重连或连续刷新时，任务详情/归档视图可能回退或丢失，且已提交图片的跟踪状态会永久残留或误清较新提交的跟踪记录。
- **Recommendation**: 为 `reloadAll` 与 per-task `refreshTask` 引入单调代际号并复用 `inFlightTasks`（在 `runScopeSync` 合并前核对任务仍存在于最新 `workspace`）；将 `inspectedArchivedId` 改为仅在查看归档任务时设置、不因刷新普通任务清零；在 `reconcileImageSubmissions` 中对已删除任务清理 `submitted` 并在写入前比对 `runId`。

### [S07-2] [P1] [编码与生命周期] 发送带图消息后 Run 运行期间暂存芯片变成“不可删僵尸”，且 `IslandDrawer` 卸载未对称清零 `draftDirty`
- **Location**: `src/renderer/companion/IslandDrawer.tsx:L196, L400-L403, L448-L459, L1091`, `src/renderer/store/app-store.ts:L555-L566` (verified-static)
- **Evidence**:
  ```ts
  // IslandDrawer.tsx:L196 & L400-L403
  const dirty = Boolean(draft.length || target || stagedImages.length);
  useEffect(() => {
    void getDesktopApi().setCompanionDraftDirty({ dirty })
      .catch(() => setError({ message: '无法保护草稿，请重试。', settings: false }));
  }, [dirty]);
  ```
  - 后端 `ScreenCapability.consumeForRun` 在 Run 启动即从 `#staged` 移出图片，而 `reconcileImageSubmissions` 刻意保留 `stagedImages` 直到 `run.status !== 'running'`。在 `IslandDrawer.finishSubmission()` (`L448-L459`) 清空 `draft`/`target` 并发送 `setCompanionDraftDirty({ dirty: false })` 后，`stagedImages.length > 0` 令 `dirty` 仍为 `true` 并再次触发 `L401` 上报 `{ dirty: true }`。
  - `IslandDrawer` 的 `L400-L403` 缺少卸载清理（对比 `IslandApprovalCard.tsx:L51-L54` 与 `CompanionRoot.tsx:L196-L201`），当其因语音热键/投放区/交付卡或 `collapse` 卸载时，宿主 `draftDirty` 可被锁死为 `true`，阻断多屏 `followCursor` / `setDragState` / `summonCommand` 与失焦收起。
  - 运行期间重新打开 `IslandDrawer`（或在 `PermanentChatView` / `TaskComposer`），已提交图片仍显示在 `ImageContextBar` 中；点击移除触发 `discardStagedImage` 时后端返回 `GOALLEAD_404`（已被消费或过期），而 `app-store.ts:L555-L566` 仅报错不移除芯片，导致芯片既不可删也不可重发（`IslandDrawer` 发送按钮在 `workspace.busy` 时也未禁用，重发/跨窗交接即报 404）。
- **Impact**: 违反 `CODING_STANDARDS.md` #5 与 #7：图片提交中若切出/关闭抽屉会污染宿主草稿锁并锁死多屏跟随，且一旦图片已被消费或 TTL 过期，前端芯片无法删除也无法再次发送。
- **Recommendation**: 在 `IslandDrawer` 卸载时对称调用 `setCompanionDraftDirty({ dirty: false })`；在 `dirty` 计算及渲染芯片时区分“编辑中暂存图”与“已提交运行中 (`submitted`) 图片”；在 `discardStagedImage` 收到 `GOALLEAD_404` 时同步从对应 `screenContexts[scope]` 清理失效芯片。

### [S07-3] [P1] [编码与交互] `IslandDrawer` 语音草稿队头阻塞、失活网页提示不可达、409 误归因及 `blurTimer` 陈旧闭包
- **Location**: `src/renderer/companion/IslandDrawer.tsx:L214, L238-L260, L304-L315, L548-L557, L930-L1002` (verified-static)
- **Evidence**:
  - `L239-L245`: `const nextDraft = voiceDrafts[0]; ... if (!tasks.some(task => task.id === draftTarget.taskId)) return;` —— 只检查队头第 0 项，若队头是已归档/已删除/未同步任务的草稿，会永久阻塞队列后续所有有效任务或 `home` 语音草稿（与 `PermanentChatView.tsx:L182` / `TaskComposer.tsx:L84` 不一致）。
  - `L930-L1002`: 只要 `tabs.length > 0` 就进入 `L931` 分支，`selectValue` 回落为 `NO_TAB_VALUE`（显示「不附加网页」），导致 `L994-L1001` 的 `staleTarget`（「原附加网页已关闭」）提示在用户仍开着其他标签页时完全不可达，直到点击发送才被拦截。
  - `L548-L557`: `tasks` 已过滤掉 `homeTask`，当 `homeTask` 正在执行引发 `409` 时 `runningTask` 为 `undefined`，丢失「打开工作台」恢复入口；相反只要任意工作任务处于 `waiting`（非运行中），另一任务的 `409`（如待核对浏览器结果或认证锁）会被覆盖为 `'已有任务正在执行，请在工作台查看。'`。
  - `L304-L315`: `scheduleBlurCollapse` 定时器闭包捕获了失焦瞬间的 `dirty`；若在 120ms 延迟内因语音填词/选网页变脏，旧定时器未取消，仍会按 `dirty = false` 错误收起抽屉。
- **Impact**: 语音草稿卡死、原网页关闭后提示缺失、409 报错误导至无关任务或丢失跳转按钮、快速输入时抽屉意外闪退。
- **Recommendation**: 使用 `voiceDrafts.findIndex(...)` 匹配可消费草稿；将 `staleTarget` 警告置于 `tabs.length > 0` 分支之上或并行展示；409 判定改为扫描含 `homeTask` 的全量活跃任务且仅针对 `status === 'running'` 覆盖文案；用 `dirtyRef` 在定时器回调中读取最新脏状态并在 `dirty` 变 `true` 时清除 `blurTimer`。

### [S07-4] [P1] [窗口命中与透明画布] `CompanionRoot` `hoveringRef` 状态漂移，且错误态/图览弹层破坏 720×560 透明画布与穿透边界
- **Location**: `src/renderer/companion/CompanionRoot.tsx:L129-L154`, `src/renderer/App.tsx:L161-L170`, `src/renderer/styles/app.css:L7, L110`, `src/renderer/companion/companion.css:L1-L4, L53-L80` (verified-static)
- **Evidence**:
  - `CompanionRoot.tsx:L129-L154`: `hoveringRef.current` 在触发 `hover_peek` 后置为 `true`，但当表面切到 `voice_listening` / `input` / `idle` 时未重置 `hoveringRef.current = false`（且宿主机 `window-topology.ts:L567-582, L835` 在 `open_drawer`/`open_preview`/`handleMainFocus` 也未清 `hovering`）；从 `voice_listening` 按 `Esc` 回到 `idle` 且指针未移出时，`hoveringRef.current` 卡在 `true` 导致悬停预览失灵。
  - `App.tsx:L161-L170`（以及 `ErrorBoundary.tsx:L14-L31`）在伴侣窗渲染错误页时未挂载 `<CompanionRoot />`：不仅 `App.tsx:L163` 直接用 `h-full w-full bg-[var(--bg-card)]` 铺满整个 `720×560` 透明窗体且缺少 `data-island-hit="true"` 与穿透释放（导致「重连」按钮点击穿透失效），更因 `.companion-root` 消失使 `companion.css:L1` 与 `app.css:L7` 失效，在浅色主题下整个顶区画布瞬间变为不透明纸白 `#FAF8F4`。
  - `companion.css:L53-L80` 仅将 `.workbench-overlay` 置为透明并避开 `--island-safe-top` 定位 `.artifact-dialog`；但 `IslandDrawer.tsx:L917` 内嵌 `ImageContextBar.tsx:L221-L225` 打开大图预览时使用的是未带 `.workbench-overlay`/`.artifact-dialog` 的普通 `<DialogOverlay />` 与 `<DialogContent />`，在 `720×560` 伴侣窗中会铺满半透明黑底矩形并居中压入物理刘海区域。
- **Impact**: 违反 `DESIGN.md` §2 与 `CODING_STANDARDS.md` #10/#11：悬停预览卡死、错误态下顶栏出现巨大不透明方盒且按钮不可点、岛内预览图片时黑底遮罩污染透明窗体。
- **Recommendation**: 在 `CompanionRoot` 监听 `renderedSurface` 离开 `idle`/`hover_peek` 时复位 `hoveringRef.current = false`（并同步主机 `open_drawer` 清 `hovering`）；在 `App.tsx` 伴侣窗启动错误与 `ErrorBoundary` 中保留 `.companion-root.island-root` + 顶部紧凑 `.island-shell` 定位与 `setCompanionMousePassthrough({ ignore: false })`；在 `companion.css` 中对 `html:has(.companion-root) [role="dialog"]` 及其遮罩统一透明遮罩与 safe-top 约束。

### [S07-5] [P1] [交互与视口裁剪] `IslandQuickLook` 归档回退态 `Esc` 死锁、`escapeHint` 裁剪输入框，且胶囊模式抽屉高度溢出 8px
- **Location**: `src/renderer/companion/IslandQuickLook.tsx:L44, L61-L89`, `src/renderer/companion/companion.css:L234-L237, L327-L331, L717-L724`, `src/renderer/companion/island-drawer.css:L22` (verified-static)
- **Evidence**:
  - `IslandQuickLook.tsx:L44, L61-L75`: 若正在预览的任务在用户已输入微调草稿（`draftDirty === true`）时被归档或删除，`valid` 变为 `false` 并卸载 `QuickLookView`；此时既无处重置 `onDraftDirtyChange(false)` 通知 `CompanionRoot`（`previewDraftDirty` 锁死为 `true`），`L44` 又因 `!valid` 跳过 `Esc` 监听，导致 `Esc` 在回退页面彻底失效且宿主 `draftDirty` 无法复位。
  - `companion.css:L717-L724` + `IslandQuickLook.tsx:L79-89`: `.island-quicklook-body` 为固定高度、非 flex 且 `overflow: hidden` 的块容器，而 `QuickLookView` 为 `h-full`；当 `escapeHint` 渲染在 `QuickLookView` 上方时，会把底部微调输入框推出溢出边界裁剪掉。
  - `island-drawer.css:L22` + `companion.css:L235, L330`: 无刘海 `pill` 模式下 `--island-safe-top` 为 `0px`，`.island-form-pill`（`margin-top: 6px`）+ `.island-surface-input`（`padding: 8px 12px 12px`、上下边框 `2px`）占 `28px`，加上 `.island-drawer` 的 `max-height: calc(100vh - 20px)`，总高 `100vh + 8px`（`568px`），超出 `560px` 固定画布并被 `.island-root { overflow: hidden }` 裁剪底部 `8px`。
- **Impact**: 预览归档任务时键盘 `Esc` 卡死；Esc 草稿提示出现时微调发送栏被裁切；外接/无刘海屏抽屉内容撑满时底部发送栏下缘被截断 8px。
- **Recommendation**: 在 `IslandQuickLook` 中当 `!valid` 时同步触发 `onDraftDirtyChange(false)` 并允许单次 `Esc` 收起；将 `.island-quicklook-body` 改为 `display: flex; flex-direction: column;` 且令子视图 `min-height: 0; flex: 1;`；将 `.island-drawer` 的 `max-height` 扣减外层 `margin + padding + border`（至少 `calc(100vh - var(--island-safe-top, 0px) - 32px)`）。

### [S07-6] [P2] [生命周期与缓存] `lastErrorScope` 与 `lastError` 失配、`retryLastError` 忽略卸载，且活跃 `taskDetails`/截图缓存无限增长
- **Location**: `src/renderer/store/app-store.ts:L240-L279, L433-L446, L598-L607`, `src/renderer/lib/screenshot-cache.ts:L1-L15` (verified-static)
- **Evidence**:
  - `runScopeSync` (`L249, L261, L267, L270, L275`) 与各 `refresh*` 成功路径仅清空 `lastError: null`，未清 `lastErrorScope: null`；后台 `workspace` 同步成功会静默抹掉尚未处理的 `agent` 同步错误，而 `refreshVoice()` (`L604`) 设置了 `lastError` 却未更新 `lastErrorScope`，使 `App.tsx` 点击「重试」（`retryLastError()`）时错误重试旧 `scope` 或误走 `refreshWorkspace()`，且 `retryLastError` 传入 `() => true` 忽略 `bootstrap` 卸载。
  - `app-store.ts:L240-L243` 从不淘汰非归档的活跃 `taskDetails`（且在每次 `workspace` 同步对所有曾点开且发生变化的活跃任务全量重拉 `getTask`）；`screenshot-cache.ts` 模块级缓存最多保留 40 张 ≤2MiB 截图（约 80MB），在 `deleteTask` 后无任何失效/清理钩子。
- **Impact**: 顶部错误栏重试目标错乱，长时间运行或删除敏感任务后内存及已删任务截图基64数据持续驻留。
- **Recommendation**: 将 `{ lastError, lastErrorScope }` 作为原子对同步清除（或按 scope 存储错误）并为语音错误补充 `'voice'` scope；为 `taskDetails` 增加活跃任务 LRU 上限（排除当前查看及 `homeTaskId`），并在任务删除时清理对应 `taskId:` 前缀的 `screenshotCache`。

### [S07-7] [P2] [交互与生命周期] `App.tsx` `resetTask` 导航未关闭 QuickLook、语音错误 `Esc` 与全局快捷键拦截漏判、`useCopyFeedback` 卸载定时风险
- **Location**: `src/renderer/App.tsx:L55-L64, L88-L101, L121-L154`, `src/renderer/hooks/use-copy-feedback.ts:L33-L46` (verified-static)
- **Evidence**:
  - `App.tsx:L91`: 仅当 `navigation.view !== view || (navigation.taskId !== undefined && navigation.taskId !== quickLookTaskId)` 时关闭 QuickLook；`resetTask: true`（回到专属对话，如 `HostApp.#deliverVoiceDraft` 派发的 `{ view: 'workbench', resetTask: true }`）因 `taskId` 为 `undefined` 不会关闭弹窗。
  - `App.tsx:L127`: 仅在 `phase === 'error' && Boolean(voiceState?.error?.action)` 时响应 `Esc`，无 `action` 的语音错误（如转写空文本/失败）无法在主窗按 `Esc` 提前关闭（与 `IslandVoiceListening.tsx:L39-L46` 不一致）。
  - `App.tsx:L139`: `Cmd+1`/`Cmd+2`/`Cmd+\` 仅排除 `quickLookTaskId !== null`，未排除 `AlertDialog` 或图片预览 `Dialog`；`runBootstrap()` (`L55-L64`) 缺少卸载 `mounted` 守卫。
  - `use-copy-feedback.ts:L33-L46`: `await navigator.clipboard.writeText(text)` 期间若组件卸载，仍会调用 `scheduleReset` 注册 2 秒定时器并触发 `setStatus`。
- **Impact**: 回到 Home 时旧任务预览仍遮挡界面；主窗弹窗打开时快捷键误切视图；极少数异步复制/重连场景产生泄漏。
- **Recommendation**: 在 `L91` 纳入 `navigation.resetTask`；统一语音 `Esc` 对 `phase === 'error'` 的处理；在全局快捷键判断增加 `document.querySelector('[role="dialog"], [role="alertdialog"]')`；为 `runBootstrap` 与 `useCopyFeedback` 增加卸载检查。

### [S07-8] [P2] [跨组件一致性与无障碍] `IslandLiveWings`、`IslandVoiceListening`、`IslandDropZone`、`IslandHoverPeek` 与 `IslandApprovalCard` 边界瑕疵
- **Location**: `src/renderer/companion/IslandLiveWings.tsx:L37, L50-L62`, `src/renderer/companion/companion.css:L390-L393, L764-L771`, `src/renderer/companion/IslandVoiceListening.tsx:L33-L34, L116`, `src/renderer/companion/IslandDropZone.tsx:L22, L28`, `src/renderer/companion/IslandHoverPeek.tsx:L27-L29`, `src/renderer/companion/IslandApprovalCard.tsx:L60-L63, L315-L365` (verified-static)
- **Evidence**:
  - `IslandLiveWings.tsx:L37` 对 `primary` 恒定渲染绿色 `.island-pulse-dot`（即使 `primary.status === 'waiting'`，对比 `L60` 对 `secondary` 使用琥珀 `.island-glow-dot`）；`CompanionRoot.tsx:L101` 传入未按 `updatedAt` 排序的 `tasks`；`companion.css:L391` 在 `pill` 模式下采用 `grid-template-columns: minmax(0, 1fr) auto;`，右翼长标题会把左翼 `primary` 挤压至极窄。
  - `IslandVoiceListening.tsx:L34` 仅读取 `reduceMotion` prop 忽略系统 `prefers-reduced-motion`（`companion.css:L764-L771` 亦漏掉 `.island-voice-meter i`）；`L33, L116` 在 `phase === 'starting'` 时启用「停止并识别」，但 `VoiceService.stopCapture()` 仅在 `listening` 生效，点击无响应。
  - `IslandDropZone.tsx:L22, L28` 用 `file.type.startsWith('image/')` 接收 `.svg`/`.heic` 等非白名单格式导致暂存失败，且混合投喂提示直接按尝试数 `images.length` 报告「已暂存 N 张图片」；`IslandHoverPeek.tsx:L27-L29` 静默吞掉 `startVoiceCapture` 异常；`IslandDrawer.tsx:L685-L704` 将粘贴/拖放绑在抽屉根节点，导致停留在 `tasks` 标签页时也可静默向隐藏输入框暂存图片。
  - `IslandApprovalCard.tsx:L60-L63` 拉取了组件完全未使用的 `taskDetails`；`L315-L365` 单行 `<input>` 缺少 `isComposing` 拦截（违反 `CODING_STANDARDS.md` #4）。
- **Impact**: 状态指示色与排序不一致、无刘海屏双翼挤压、系统减弱动态效果时波形仍跳动、混合拖入非支持图片格式时提示数量失真。
- **Recommendation**: 统一左右翼状态点语义与 `updatedAt` 排序，将 `pill` 双翼改为等分或限宽列；`IslandVoiceListening` 订阅 `prefers-reduced-motion` 并在 `phase !== 'listening'` 时禁用提交按钮；`IslandDropZone` 校验受支持图片扩展/MIME 并统计实际成功张数；将 `IslandDrawer` 的粘贴/拖放移入 `chat` 面板并在 `IslandApprovalCard` 输入框守卫 `isComposing`。

### [S07-9] [P2] [渲染性能与视觉] `WallaBuddySvg` 隐藏态空跑 `mousemove` 与眨眼 `transform-origin` 偏移
- **Location**: `src/renderer/companion/WallaBuddySvg.tsx:L17-L26`, `src/renderer/companion/companion.css:L23-L26` (verified-static)
- **Evidence**:
  - `App.tsx:L315` 在切换至设置页时通过 `hidden` (`display: none`) 保留 `WorkbenchView` 挂载；`WallaBuddySvg.tsx:L18-L24` 全局监听 `window` `mousemove`，当 `rect.width === 0 && rect.height === 0` 时仍持续计算并调用 `setOffset` 触发无效重渲染。
  - `companion.css:L23-L26`: `.buddy-eye-lid { transform-origin: center; animation: buddy-blink 5.2s infinite; }` 未设置 `transform-box: fill-box;`，SVG 内元素默认以视口中心 `(36, 38)` 为原点执行 `scaleY(0.12)`，眨眼时双瞳会向下偏移到胸颈位置。
- **Impact**: 停留在设置页时随鼠标移动持续触发 React 重渲染；眨眼动画帧发生肉眼可见的眼睛下坠错位。
- **Recommendation**: 在 `move` 回调中跳过 `rect.width === 0 && rect.height === 0`（或通过 `active` prop 注销监听）；为 `.buddy-eye-lid` 添加 `transform-box: fill-box;`。

### [S07-10] [P2] [设计与坏味道] `IslandDrawer.tsx` 巨型文件（1,113 行）、重复图片粘贴/拖放逻辑及死事件/死样式残留
- **Location**: `src/renderer/companion/IslandDrawer.tsx:L338, L685-L704`（全文件 1,113 行）, `src/renderer/store/app-store.ts:L122, L618-L621`, `src/renderer/companion/companion.css:L100-L127, L525-L545, L750-L753`, `src/renderer/companion/island-drawer.css:L150-L157, L318-L320` (verified-static)
- **Evidence**:
  - `IslandDrawer.tsx` 单文件达 1,113 行，混杂标签页外壳、路由选择、Home 预览、任务卡列表、交接状态机、提交对账状态机与 Composer；且 `L685-L704` 与 `WorkbenchView.tsx:L283-L302`、`PermanentChatView.tsx:L434-L451`、`TaskComposer.tsx:L231-L248` 存在 4 份完全重复的 `onPaste`/`onDragOver`/`onDrop` 图片处理样板代码。
  - 死代码与废弃样式：`IslandDrawer.tsx:L338` 监听 `'escape-hint'`（对应 `window-topology.ts:L793-818` `handleCompanionEscape` 在生产代码零调用）；`app-store.ts:L122, L618-L621` `clearVoiceDraft` 全局零引用；`companion.css:L100-L127` `.command-model`（仅服务已废弃的 `triggerVariant="pill"`）与 `L525-L545, L750-L753` `.island-voice-bars`（已被 Wave 2 `.island-voice-meter` 替代）、`island-drawer.css:L150-L157` `.island-target-identity` 与 `L318-L320` `.island-drawer-hint` 在 `src/` 中均无引用。
- **Impact**: `IslandDrawer` 认知与维护成本极高，粘贴/拖放行为改动需同步 4 处，且死事件/死样式误导后续开发与审阅。
- **Recommendation**: 将 `IslandDrawer` 拆分为 `IslandChatPane`、`IslandTaskList`、`useIslandHandoff`、`useIslandSubmit` 与共享 `useImagePasteDrop` hook；清理死事件 `'escape-hint'`/`handleCompanionEscape`、`clearVoiceDraft` 及上述未引用的 CSS 类。

### [S07-11] [W3+] [架构演进陷阱] 单槽位 `submitted` 与 `homeTaskId`/单锁假设将在 Wave 3/6 并发落地时失效
- **Location**: `src/renderer/store/app-store.ts:L39-L44, L82, L291-L326`, `src/renderer/companion/IslandDrawer.tsx:L163-L169, L437-L446, L548-L557` (verified-static)
- **Evidence**:
  - `ScreenContextState.submitted` (`app-store.ts:L82`) 每个 `scope` 仅保留单个 `{ taskId, runId, imageIds }` 记录；在 Wave 3/6 允许从 `Home` 或 `IslandDrawer` 连续发起多个并发 `Task` 后，第二次 `trackImageSubmission` 会覆盖尚未结算的第一次 `submitted`，使首轮图片的芯片对账丢失。
  - `selectWorkTasks` (`app-store.ts:L39-L41`)、`IslandDeliveryCard`、`IslandApprovalCard`、`CompanionRoot` 与 `IslandDrawer.ensureHomeTask` (`L437-L446`) 将 `Home` 硬编码绑定在 `workspace.tasks` 的 `homeTaskId` 上，且 `IslandDrawer` 的 `409` 分支假设全局单任务互斥。
- **Impact**: Wave 3（`Home` 脱离 `workspace_tasks` 与自动并发拆任务）和 Wave 6（解除全局单锁）实施时，会直接触发跨任务图片对账丢失与错误的全局 409 阻断提示。
- **Recommendation**: 在 Wave 3 改造前将 `submitted` 升级为 `Record<runId, SubmissionTracker>` 队列；将 `Home` 数据模型与 `TaskSummary[]` 解耦，并移除渲染层中“单任务互斥”的隐式 409 推断。

## Clean Areas / Notes
- **宿主信任边界与 CSP 兼容**：28 个渲染层文件均严格遵守 `scripts/check-ui-guardrails.mjs` 约束，跨层仅使用 `import type` 引用契约类型，无 Node/Electron 运行时渗透；`main.tsx` 正确向 `get-nonce` 传递 `cspNonce`；`IslandDeliveryCard` 与 `SafeMarkdown` 未引入不安全 HTML 或非 HTTP(S) 链接。
- **核心交互覆盖较好**：`IslandApprovalCard` 按 `requestId` 隔离草稿并对称释放 `onDraftDirtyChange`；`IslandDrawer` 的 `handoff-ack` 超时/目标切换校验及 IME `Enter` 在主输入区均有较完整覆盖与单测保护；保留的 Wave 4 `IslandReservedSlots` 与 Wave 7 `window.goallead` 命名均符合当前阶段边界。

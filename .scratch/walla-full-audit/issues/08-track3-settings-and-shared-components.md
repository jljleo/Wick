# 08: Track 3 — 设置页、共享组件与 `[X-1]` 前端收口

**What to build:** 完成 `[X-1]` 前端按任务模型隔离（`ComposerModelPicker` 与 `SettingsView`/`ModelUsageSection` 在带 `taskId` 时走 `selectTaskModel` 且仅锁定目标运行任务、正确回显目标任务模型与范围提示并保留断开供应商后的模型重置）；关闭设置与共享组件全部 P1/P2：`ImageContextBar`/`ComposerModelPicker` 卸载及外删复位弹层开关防止锁死 `IslandDrawer` 的 `Esc`；`ModelUsageSection` 在取消/失败/切换供应商时清空明文 `reply` 并保留空白 `text` 提示放行；`VoiceSettingsSection` 合并追踪前置 `vad-silero` 下载与安装态；`BrowserSection.normalizeBrowserUrl` 修复 `localhost:3000`/`host:port`；`VoiceSettingsSection`/`HotkeyCompanionSection`/`VoiceInputButton` 缺失快照禁用、并发更新串行化与错误可见；`QuickLookView` 客户端 `4000`/`20000` 字数拦截。

**Blocked by:** 07

**Status:** done

**Item IDs covered:** `[X-1]` (前端全量收口), `S09-1`, `S09-2`, `S09-3`, `S09-4`, `S09-5`, `S09-7` (客户端字数拦截余项), `S09-8`

**Scope & file ownership:**
- **Owned files/dirs:** `src/renderer/components/ComposerModelPicker.tsx`, `src/renderer/components/ImageContextBar.tsx`, `src/renderer/components/QuickLookView.tsx`, `src/renderer/components/VoiceInputButton.tsx`, `src/renderer/settings/SettingsView.tsx`, `src/renderer/settings/ModelUsageSection.tsx`, `src/renderer/settings/VoiceSettingsSection.tsx`, `src/renderer/settings/HotkeyCompanionSection.tsx`, `src/renderer/settings/BrowserSection.tsx`, `test/ui/settings.test.tsx`, `test/ui/voice-settings.test.tsx`, `test/ui/quick-look.test.tsx`, `test/ui/screen-context.test.tsx`, `test/ui/companion.test.tsx`, `test/ui/workbench.test.tsx`
- **Untouched areas:** `S09-6` (`ModelUsageSection` 大拆分)、`S09-9`、`S09-10`、`S09-12`、`S09-13`、`S09-14`（属 `P2-C` / `W3+`）

**Acceptance criteria:**
- `[X-1]` & `S09-5`：`ComposerModelPicker` 带 `taskId` 时仅受该任务运行状态约束（不被其他执行中任务锁死），调用 `selectTaskModel` + `refreshWorkspace()`，绝不调用 `selectModel`；进入设置页带 `modelTaskId` 时从目标任务读取初始模型、展示任务级范围提示（含切回全局默认入口），保存走 `selectTaskModel`；`disconnectProvider` 清空当前默认选择后即使 `dirty === true` 也重置 `modelDraft.settings.agent`；失效供应商/模型值不再显示空白下拉。
- `S09-1`：`ImageContextBar` 与 `ComposerModelPicker` 在卸载及被预览图片从列表消失时调用 `onOpenChange?.(false)` / `onPreviewOpenChange?.(false)` / `onWindowPickerOpenChange?.(false)`，不锁死 `IslandDrawer` `Esc`。
- `S09-2`：`ModelUsageSection` 在 `auth.state`/`authProvider`/`prompt` 变化时自动清空明文 `reply`；提交按钮仅对 `secret` / `manual_code` 拦截 `!reply.trim()`，对 `text` 类型提示允许空串提交（与 `S01-2` 协同）。
- `S09-3` & `S09-8`：`VoiceSettingsSection` 合并 `vad-silero` 与 `stt-sensevoice-int8` 计算安装态、下载进度、取消下载与错误态；`!voiceState`/`!settings` 时禁用控件；`saveSettings` 从最新 store 读取配置避免快速切换互相覆盖；`VoiceInputButton` 不再静默吞掉 IPC 异常。
- `S09-4` & `S09-7`：`normalizeBrowserUrl` 对 `localhost:3000`、`example.com:8080` 等正确补全 `https://`；`QuickLookView` 对 `paused` 限 4,000 字、活跃/常规态限 20,000 字并在提交前校验拦截。

**Verification commands:**
- `npm run test:ui -- test/ui/settings.test.tsx test/ui/voice-settings.test.tsx test/ui/quick-look.test.tsx test/ui/screen-context.test.tsx`
- Track 3 门禁：`npm run check && npm run build && npm test && npm run smoke:ui -- --preset all --theme both --size 960x640 --out /tmp/walla-pre-wave3-t3-smoke`
- 委派只读子 Agent 全分辨率目检 `smoke:ui` 双主题截图；核销 `docs/bugs.md` Track 3。

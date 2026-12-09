# 06: 设置页「语音交互」分组与「灵动岛与快捷键」语音热键联动

**What to build:** 在设置页「WALLA 能力」下落地独立的「语音交互」能力设置页（权限状态与系统设置直达、Tier 0 / Tier 1 引擎切换、模型一键下载/进度/取消/镜像切换/一键清理、说完直发 vs 先核对开关、TTS 开关与语速），并在「灵动岛与快捷键」新增独立语音快捷键选择与两页双向互链，确保全部语音偏好配置直观、克制且实时生效。

**Blocked by:** `04: HostApp / IPC_MANIFEST / DualWindowController 全链路接线与 Store 状态订阅`

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files/dirs:** `src/renderer/settings/VoiceSettingsSection.tsx`, `src/renderer/settings/SettingsView.tsx`, `src/renderer/settings/HotkeyCompanionSection.tsx`, `test/ui/voice-settings.test.tsx`, `test/ui/settings.test.tsx`
- **Untouched areas:** `src/renderer/companion/*`, `src/renderer/workbench/*`, `src/electron/*`, `src/voice/*`, `native/*`, `electron-builder.yml`, `scripts/*`

**Canonical contracts:**
- Uses `SettingsSection` value `'voice'` registered in Ticket 04 (`SettingsView` mounts `<VoiceSettingsSection onOpenHotkeys={() => onSelectSection('hotkey-companion')} />` under「WALLA 能力」分组, between「按需看屏」and「本地文件与授权」).
- Uses `HotkeyCompanionSection` prop `onOpenVoiceSettings={() => onSelectSection('voice')}` for cross-linking.
- All controls bind to `useAppStore(s => s.voiceState)` and `getDesktopApi()` voice methods (`setVoiceSettings`, `downloadVoiceModel`, `cancelVoiceModelDownload`, `deleteVoiceModel`, `requestVoicePermission`, `openVoicePermissionSettings`).
- Uses local UI primitives only (`SettingSection`, `SettingRow`, `Button`, `Switch`, `AppSelect`, `SegmentedControl`, `Alert`, `AlertDialog` — zero direct `@radix-ui/*` imports, zero duplicate `space-y-*` on `.settings-section`).

- [ ] `SettingsView.tsx` 在「WALLA 能力」分组下新增「语音交互」（`id: 'voice'`）导航项并渲染 `VoiceSettingsSection`；不再把语音放到「即将开放」占位页
- [ ] `VoiceSettingsSection.tsx` 清晰分区且遵循克制布局纪律（无嵌套卡片框、无宣传标语、关键操作常驻可见不藏于 `opacity-0`）：
  - **权限状态区**：展示麦克风权限与 Apple 语音识别权限（注明仅系统原生兜底需要）；未授权提供「请求授权」或「前往系统设置」按钮；拒绝 Apple 语音识别但允许麦克风时显式说明可直接下载本地离线模型绕过
  - **离线语音模型区**：展示主力离线包（`Silero VAD` + `SenseVoice-small int8`，~232 MB）与可选自然播报包（`Kokoro-82M v1.1-zh`，~140 MB）的安装状态、体积、一键下载、实时百分比与字节进度条、下载中「取消」、校验中状态、下载源偏好切换（`自动 / 国际源 / 国内镜像`）、错误重试以及已安装后的「删除模型」确认（使用 `AlertDialog`）
  - **识别与播报行为区**：STT 引擎策略（`自动优先本地 / 仅本地模型 / 仅系统原生`）、识别语言提示（`中英自动 / 中文优先 / 英文优先`）、「识别后直接发送」开关（关闭即先填入输入框核对）、「语音提问后口语播报（以声回声）」开关、TTS 引擎策略与语速分段切换（`0.8x / 1.0x / 1.2x / 1.4x`），并附「配置语音快捷键」直达链接
- [ ] `HotkeyCompanionSection.tsx` 将既有热键标签明确为「文字指令快捷键」（默认 `⌥ Space`），新增「语音快捷键」下拉选择（`右 ⌥（推荐，长按对讲 / 短按免手按）`、`左 ⌥`、`Fn`、`⌥ ⇧ V`、`⌘ ⇧ V`、`关闭`），当组合键与文字快捷键冲突时给出明确错误警告，并提供「前往语音交互设置」链接
- [ ] `test/ui/voice-settings.test.tsx` 与 `test/ui/settings.test.tsx` 覆盖权限引导（含拒 Apple 语音识别转本地提示）、模型下载进度/取消/错误/删除确认、设置项保存、热键互链与非法配置报错恢复，零未预期 `console.error`
- [ ] Verification commands pass: `npm run check && npm run test:ui -- test/ui/voice-settings.test.tsx test/ui/settings.test.tsx`

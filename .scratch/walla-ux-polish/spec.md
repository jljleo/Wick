# WALLA 全链路桌面体验打磨（Wave 1 → Wave 2 → Wave 3）

Status: ready-for-agent  
Source Audit: [audit.md](../walla-ux-audit/audit.md)（`UX-01` – `UX-36`）  
Related ADRs: [ADR-0001 Dual-Window Companion Topology](../../docs/adr/0001-dual-window-companion-topology.md)

---

## Problem Statement

1. **桌面身份与可靠性缺口（Wave 1）**：WALLA 在 macOS 上仍暴露默认英文 `GoalLead` 系统菜单（缺少 `Cmd+,`，`Cmd+W` 会直接销毁伴侣窗口），主窗存在双顶栏与无拖拽区，且窗口几何与侧栏开关重启归零；同时前端存在 `N+1` 跨窗同步风暴、后台目录刷新误锁模型设置、`lastError` 永久粘滞顶部、启动失败死屏及冷启动导航竞态。
2. **伴侣浮窗与工作台交互断层（Wave 2）**：冷启动三张快捷卡在收起侧栏时点击报错彻底隐身；小方盒被历史回复永久劫持而打不开投喂口；交付卡「继续追问」实际永远创建失忆新任务，固定 `368×224` 裁切多题表单、缺少拒绝操作与多待办翻页；`QuickLook` 不可拖、丢提问上下文且大图按 `Esc` 顺手关整窗；常驻对话丢草稿、`@` 不实时过滤、时间线乱序、僵尸 `"新任务"`、对话不滚底、`TaskDetail` 将阻塞审批放在顶部并暴露英文枚举、`TaskCard` 失效后仍播 42% 运行脉冲条。
3. **设置引导、用量与核心话术（Wave 3）**：设置页把默认模型与超时参数置于连接供应商之前、切页即丢未保存改动、缺少连通测试与时区校准（`getUsage` 漏传 `timeZone`）、数字框清空报 `NaN`；Chrome 扩展全线自称 `CodeLead` 且缺乏加载向导；核心错误充斥系统工程词汇并混淆超时与人工取消。

---

## Solution Overview

按 **Wave 1 → Wave 2 → Wave 3** 三波次、共 **8 张可独立验收的垂直切片工单**，在不破坏既有 SQLite v8 数据结构、Chromium 扩展隔离安全边界、零闪烁主题与 `NSPanel` 无抢焦原则的前提下，系统性修复全部 **36 项已核实产品缺陷**：

- **Wave 1（工单 01–03）— 桌面身份与基础信任止血**
  - 原生 macOS 应用菜单（`Cmd+,`、防 `Cmd+W` 毁伴侣窗）、统一系统与扩展品牌为 `WALLA`（严格保留既有 `userData` 路径兼容）、`hiddenInset` 融合单顶栏、主窗几何与侧栏开关持久化、Dock 激活不踢出设置页。
  - 修复 `N+1` 增量同步、消除 `backgroundRefresh` 误锁设置、可关闭/重试的错误条与启动自救、冷启动导航拉取防竞态、顶栏 Radix Tooltip 与桌面快捷键。
- **Wave 2（工单 04–06）— 伴侣流转、Quick Look 与核心工作台手感**
  - 伴侣未读交付感知（区分未读交付与投喂直达）、`CommandBar` 目标任务上下文与「继续追问」直绑 `taskId`、动态高度 `bubble`（防多题裁剪）与多待办翻页及拒绝操作、标签失效防呆。
  - `QuickLook` 标题拖拽与上下文摘要、大图独立 `Esc` 隔离与左右翻页、`SafeMarkdown` 安全外链打开/URL 提示与宽表格滚动、`CodeBlock` 文本递归提取、`TaskCard` 仅运行态脉冲。
  - 常驻工作台冷启动引导与防丢草稿、真 `@` 过滤、按发起锚点保序的时间线、草稿态懒创建任务与自动聚焦、智能滚底、阻塞面板贴近输入区锚定、运行呼吸态及中文化执行记录。
- **Wave 3（工单 07–08）— 设置、用量时区校准、扩展向导与文案精修**
  - 模型与供应商按「连接 → 默认模型 → 测试连接（高级参数折叠）」重排、未保存防护与 `NaN` 防呆、用量 `timeZone` 对齐与快捷预设、快捷键冲突恢复与通用信息补全。
  - Chrome 扩展三步安装向导与裸域名补全、工程错误话术人话化（区分取消与超时）、全 UI 去工程师黑话收口。

---

## Shared Cross-Wave Contracts

### 1. IPC 通道演进契约（严格保持 Zod `.strict()` 与逐工单门禁一致）

当前基线（Wave 1 结束保持不变）：**44 invoke + 1 event**（`test/electron-ipc-channels.test.ts`）。

| 波次 | 新增 Invoke 通道 | 签名与 Zod 输入校验 | 用途 |
| :--- | :--- | :--- | :--- |
| **Wave 1** | 无新增（`44` 不变） | 复用既有 `IPC_CHANNELS`；`SetAppPreferencesInput`、`CompanionWindowState` 与 `window-state.json` v2 扩展可选字段 | 通过既有 `window:app-preferences` / `window:companion-state` 同步 `todoPanelOpen`、`mainBounds`、`unreadTaskIds` |
| **Wave 2（工单 04）** | `resizeCompanion: 'window:companion-resize'` | `{ width: int(320..760), height: int(160..520) }` | 动态适配 `command` 换行高度与 `bubble` 复杂交互高度，并按所在屏 `workArea` 夹紧 |
| **Wave 2（工单 05）** | `openExternalUrl: 'window:open-external'` | `{ url: z.string().url().refine(u => /^https?:\/\//i.test(u)) }`（禁用账密与非 HTTP(S) 协议） | 从 `SafeMarkdown` 安全呼起默认浏览器打开校验后的 `http(s)://` 链接 |
| **Wave 3（工单 07）** | `testProviderConnection: 'providers:test'` | `{ provider: z.string().min(1), model: z.string().min(1) }` -> `{ ok: boolean; latencyMs: number; message: string }` | 在设置页即时检测所选模型/凭证连通性 |
| **Wave 3（工单 07）** | `revealAppDirectory: 'app:reveal-directory'` | `{ kind: z.enum(['data', 'logs']) }` | 在设置「通用 → 应用」打开数据或日志目录 |

> 约束：每新增 invoke 通道必须在同一工单中同步更新 `src/electron/contract.ts`、`src/electron/ipc-channels.ts`、`src/electron/ipc-actions.ts`、`src/electron/preload.ts`、`test/ui/helpers/fake-bridge.ts` 与 `test/electron-ipc-channels.test.ts` 数量断言。

### 2. `CompanionWindowState` 与 `window-state.json` v2 兼容扩展

`window-state.json` 仍保持 `version: 2`，仅新增带默认值的可选持久化字段，确保旧配置平滑读取：
- `mainBounds?: Rect`（仅持久化主窗最后合法位置与尺寸，加载时经 `getWorkAreaForBounds` 夹紧）
- `todoPanelOpen?: boolean`（默认 `true`）
- `suggestionDismissed?: boolean`（默认 `false`）
- `unreadTaskIds?: string[]`（运行时与/或 state 维护未读交付任务 ID，读过即清）

### 3. 运行时 `userData` 与遗留名称兼容铁律

- 调用 `app.setName('WALLA')` 前，若 `GOALLEAD_USER_DATA_DIR` 未设置，必须先检查历史目录 `join(app.getPath('appData'), 'GoalLead')` 是否存在；若存在且新目录尚无数据，则继续绑定 `app.setPath('userData', legacyDir)`，**绝不丢失既有用户的 `tasks.sqlite` 与 `data/pi/auth.json`**。
- 物理代码符号命名（`GoalLeadApi`、`window.goallead`、`GOALLEAD_*` 环境变量）保留至 Phase 4 统一重命名，本系列工单只清理面向终端用户的可见字符串与扩展名称。

---

## Explicit Non-Goals（本轮不做）

- 不做 SQLite v8 → v9 迁移，不引入 `Folder Grant`、按需看屏（`Screen`）或 3-tier `Command`/MCP 审批（留待 Phase 2/3）。
- 不更改伴侣 `NSPanel` 与主窗的职责拓扑边界（不新增第 3 个独立 `BrowserWindow`）。
- 不允许任何未确认情况下关闭用户浏览器进程或标签页，不引入无授权 `executeJavaScript` 或任意协议 `shell.openExternal`。

---

## UX 缺陷覆盖矩阵（`UX-01` – `UX-36` 全覆盖）

| 工单 | 波次 | 覆盖审计条目 | 依赖 |
| :--- | :--- | :--- | :--- |
| [01](issues/01-wave1-macos-menu-titlebar-bounds-and-brand.md) | Wave 1 | `UX-02`, `UX-09`, `UX-10`（菜单/融合顶栏/窗口几何/系统与扩展品牌） | 无 |
| [02](issues/02-wave1-store-sync-error-recovery-and-nav.md) | Wave 1 | `UX-04`, `UX-05`, `UX-06`, `UX-08` | 01 |
| [03](issues/03-wave1-topbar-tooltips-shortcuts-and-verify.md) | Wave 1 | `UX-10`（Tooltip/快捷键/A11y + Wave 1 实机门禁） | 01, 02 |
| [04](issues/04-wave2-companion-unread-commandbar-and-bubble.md) | Wave 2 | `UX-03`, `UX-11`, `UX-12`, `UX-13`, `UX-14` | 01, 02 |
| [05](issues/05-wave2-quicklook-markdown-codeblock-and-taskcard.md) | Wave 2 | `UX-15`, `UX-16`, `UX-17` | 04 |
| [06](issues/06-wave2-workbench-onboarding-mentions-drafts-and-scroll.md) | Wave 2 | `UX-01`, `UX-07`, `UX-18`–`UX-29` | 02, 03, 05 |
| [07](issues/07-wave3-settings-model-auth-usage-and-hotkeys.md) | Wave 3 | `UX-30`, `UX-31`, `UX-32`, `UX-34` | 02, 06 |
| [08](issues/08-wave3-browser-onboarding-copy-polish-and-final-verify.md) | Wave 3 | `UX-33`, `UX-35`, `UX-36` + 全量端到端收口门禁 | 06, 07 |

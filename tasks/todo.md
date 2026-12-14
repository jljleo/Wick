# WALLA 当前任务、路线与延后债务

> 唯一进度与债务真源；当前处于 **阶段 B（本地文件沙箱、受控命令、动态 `Skill` 与共享懒加载 `MCP`）已合入 `main` → 阶段 C（守约、主动请缨与灵动岛三层容量投影）待开工** 边界（6 层目标架构见 [ADR-0005](../docs/adr/0005-personal-companion-cognition-and-proactivity.md)，早期里程碑与审计过程留存在 Git 历史）。

## 当前基线与待人工真机项

- **当前验证基线（2026-12-14，阶段 B 合入 `main`）**：SQLite 维持 `SCHEMA_VERSION = 9`（`data/pi/*` 与 `usage_records` 零损）、`src/electron/csp.mjs` 未放宽（生产态 `connect-src 'none'`）、`pi-session-worker` 保持 `noTools: 'builtin'`、仅新增已批准运行时依赖 `@modelcontextprotocol/sdk`（由 `npm run check:ui` 机械限定为仅 `src/mcp/` 可导入）；阶段 B 验收快照（`stage-b/local-mcp` @ `e21187c`）：`npm run check`、`npm run build`、UI 单测 `358/358`（23 文件）、Node/Electron 全量 `786/786`（0 skipped）、`test:tear`（TEAR `14/14` 各 300 runs + PBT `9/9`）、`smoke:ui`（`workbench` 深/浅各 35、`onboarding` 深/浅各 3、`settings` 双主题 24、`cognition` 双主题 9，零 console/page error）。
- **仍待人工真机抽查清单**：
  1. 真实供应商多模态视觉、桌面操控 `AXUIElement` 容错、长对话 `Compaction` / 503 重试与 OAuth 重连「测试连接」；
  2. 真实供应商下的 Dreamer 质量与 Token 占比、真实合盖/锁屏/电池空闲窗口、3–5 天日常“二次少解释”体感校准；
  3. 阶段 B 真机本地工作流：拖入非图片文件/目录到灵动岛与工作台并透传后台 `Task`、`Folder Grant` 授权/首改备份/一键恢复/`fs_trash` 废纸篓与访达定位、真实 macOS Seatbelt 受控命令与真实本地/远端 `MCP Server` 联调；
  4. 物理麦克风与音频设备切换、macOS 麦克风/语音识别/屏幕录制/辅助功能 TCC 弹窗与拒绝回退、真实下载 `SenseVoice`/`Kokoro` 听感与 SHA-256 核对；
  5. MacBook 物理刘海贴合、外接屏插拔迁移、点击穿透、`Finder` 拖近唤醒、原生全屏 Space 顶边、真实 `Alt+Space`/右 `Option` 快捷键冲突态；
  6. 日常 Chrome 扩展配对/冷却联调、`tabGroups` 观感与登录墙站点 `web_fetch` 联调；正式签名与 macOS 公证分发（当前仅验证 `identity: null` 免签名 `package:dir`）。

## 后续实施路线图（阶段 C–D）

1. **阶段 C — 守约、主动请缨与灵动岛三层容量投影（对标 [ADR-0005](../docs/adr/0005-personal-companion-cognition-and-proactivity.md)，契约见 [.scratch/walla-stage-c-proactivity/spec.md](../.scratch/walla-stage-c-proactivity/spec.md)）**
   - 在 `src/core/` 落地深度模块 `ProactivityModule`（宿主确定性四关门禁、跨重启一次性 `Commitment`、可忽略 `Offer`、默认克制档位 A 及可插拔 `ProactiveSourceAdapter` 接 MCP 外部信号源）；
   - 在 `src/electron/` 深化纯函数 `IslandSurfaceProjector`（合并现有 `DeliveryObserver` 与 `island-machine.ts`，提供焦点单卡 + `+N` 角标 + 展开分组全览 + 同源交付合并单卡）。
2. **阶段 D — 不限并发调度、排他租约与物理品牌重命名**
   - 解除 `Workbench` 全局单锁与设置锁（不限并发 + 空闲 worker LRU 休眠）、`(browserId, tabId)` 排他租约与独立 Chrome 工作窗、`Folder Grant` 读共享/写互斥、FIFO `Intervention` 队列及平滑 SQLite 迁移；统一迁移 `CodeLead` / `goallead` → `WALLA` / `walla`、多系统权限渐进式引导并跑通正式签名打包烟测（通用周期性 `Schedules / Cron` 留待后续版本）。
   - **前置解耦与消债门禁**：
     - `S03-10`/`S03-11`：事务外外键控制与 `PRAGMA foreign_key_check`；解除 `recordUsage()` 对 `workspace_tasks` 强绑定并消除 `storage↔core` 循环类型导入；
     - `S02-15`/`S07-11`/`S08-12`/`S09-14`：解除 `#maxResidents=4` 等待占槽、全局 `workspace.busy` 与单槽 `submitted` 假设；
     - `S02-14`/`S04-9`：`BrowserTargetContext` 与 `(browserId, tabId)` 排他租约及扩展 `onInstalled` 清理旧 `codelead-bridge-keepalive` 闹钟；
     - `S03-5`：`src/storage/{workspace-view,agent-store,workspace-store}.ts` 的 `workspace()`/`taskSummary()`/`taskDetail()` N+1 查询与重复 `eventsForRun` 批量化；
     - `S10-12`/`S10-8`：`universal` `walla-helper` 与多架构 `sherpa-onnx-*` 打包；`scripts/oauth-page.mjs` 品牌文案迁至 `WALLA` 与 `escapeHtml` 字符串强转；
     - `S02-7`/`S06-15`（阶段 D+ 跨平台余项）：Windows/非 POSIX 下的 `recoverAgentProcess` 进程探测与 `ScreenCapability` 路径归一化。

## 延后工程债务池（按触发时机认领核销）

- **`[S01-8]`**（`src/pi/{pi-agent,pi-auth}.ts`）：单供应商刷新仍强拉 OpenAI OAuth、`probePiModel` 丢 `error.cause`、`pi-auth` 漏 Anthropic/`EADDRINUSE` 映射 — **触发**：Pi 供应商认证/探测改动时。
- **`[S02-10]`**（`src/core/execution-scheduler.ts`）：`resume()` 重置整段 `timeoutMinutes` 而非剩余预算、异常前先设定时器与 abort 后可重装 — **触发**：调度器改造或阶段 D 并发准备时。
- **`[S03-7]`**（`src/storage/workspace-store.ts`）：`usage().byTask` 对已重命名活跃任务仍展示插入时旧 `task_title` — **触发**：用量统计或存储层调整时。
- **`[S05-8]`**（`src/electron/{host-app,ipc-actions}.ts`）：`#syncVoiceHotkey()` 冲突高频重试注册、保存伴侣快捷键阻塞等待 2s Helper 权限探针 — **触发**：热键/设置交互打磨时。
- **`[S09-6]`**（`src/renderer/settings/ModelUsageSection.tsx`）：拆分 782 行单文件为供应商目录/默认模型/用量三块，补齐 `testProviderConnection`/`loadUsage` 并发竞态与快捷日期预设禁用 — **触发**：设置页重构或阶段 D 用量账本改版时。
- **`[S09-10]`**（`src/renderer/components/{SafeMarkdown,ai-elements/message}.tsx`、`src/renderer/settings/BrowserSection.tsx`）：`navigator.clipboard?.writeText` 守卫与定时器清理、空消息复制按钮禁用 — **触发**：Markdown/消息组件打磨时。
- **`[S09-13]`**（`src/renderer/components/{ui/*,ai-elements/prompt-input.tsx}`）：`ui/*` 15 个未用导出、`Alert` 圆角与 `--danger-border` 一致性、`Progress` ARIA 钳位 — **触发**：UI 原语清理专项时。
- **`[S10-7]`**（`package.json`）：移除未用 `@tanstack/react-query`、精确锁定 `playwright` 与 `playwright-core` 小版本、更新产品描述 — **触发**：阶段 D 打包收口或依赖升级批。
- **`[S10-11]`**（`scripts/run-headless-tests.mjs`）：`test/` 子目录新增非 UI 测试时仍依赖非递归扫描 — **触发**：新增测试子目录或 CI 工具链扩展时。

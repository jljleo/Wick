# WALLA 当前任务与状态

> 唯一状态源。历史归档均保留在 Git 历史中。

## 已完成里程碑

- [x] **工程技能与领域文档初始化**：配置 `.scratch/` 本地规划载体（`docs/agents/`）、建立根目录标准术语表 [GLOSSARY.md](../GLOSSARY.md) 与架构决策记录 [docs/adr/](../docs/adr/)。
- [x] **方案 A 清场与底座验证（2026-11-29）**：移除 `release/`、`work/`、`docs/design-v2/`、整套旧 `src/renderer/` 与旧 UI 测试，精简 6 份核心文档；保留已验证 `Pi SDK 1.6.0` / 浏览器 / SQLite v8 引擎底座（`npm run check`、`npm run build`、`npm run test:ui` **1/1**、`node --test` **187/187** 全绿）。
- [x] **WALLA Wayfinder 全地图决策与原型定稿（01–08 全部关闭）**：完成 Electron macOS/Pi SDK 调研（01–02）、领域模型与术语表（03）、按需看屏边界（04）、本地能力沙箱（05 / [ADR-0002](../docs/adr/0002-local-capability-sandbox-and-approval.md)）、双窗拓扑（06 / [ADR-0001](../docs/adr/0001-dual-window-companion-topology.md)）、不限数量并发与 FIFO 队列修订（07），以及无框桌面小方盒 + 经典工作台/分组设置原型验真（[08](../.scratch/walla-desktop-assistant/issues/08-new-product-form-interactive-prototype.md)），规格已冻结写入 [DESIGN.md](../DESIGN.md)、[PRODUCT.md](../PRODUCT.md) 与 [docs/requirements.md](../docs/requirements.md)。

## 下一步：分阶段实施路线图（待用户确认启动 Phase 1）

1. **Phase 1 — 双窗宿主与 WALLA 全新前端首版闭环（接入现有引擎）**：
   - 改造 Electron 宿主为双窗注册表（透明无外框伴侣 `Panel` + 按需工作台主窗 + 多窗 `trusted()` + 托盘显隐 + `hide()` 常驻）；
   - 从零构建 WALLA React 前端（无框小方盒伴侣 + 经典工作台 + 7 分组设置页 + 深浅双主题），接通现有模型认证、用量账本、浏览器配对与单任务执行闭环。
2. **Phase 2 — L2 核心新能力（看屏 + 本地沙箱 + 技能/MCP）**：
   - 主进程按需看屏（纯视频 `desktopCapturer` 光标屏/单窗 + 阅后即焚开关）与 Pi `ImageContent` 多模态传图；
   - 默认产出目录 + `Folder Grant` 代理 + 废纸篓删除 + 三档受控 `Command` / 本地 `SKILL.md` / 懒加载 MCP 统一收口 `Approval` 闸门。
3. **Phase 3 — 不限并发调度、全能力 `needs_review` 与 SQLite v9 迁移**：
   - 解除 `Workbench` 全局单锁与设置锁（不限并发 + 空闲 worker LRU 休眠）、落地 `(browserId, tabId)` 排他租约与独立 Chrome 工作窗、`Folder Grant` 读共享/写互斥、FIFO `Intervention` 队列及保留 `usage_records` 的 v8→v9 平滑迁移。
4. **Phase 4 — 物理品牌重命名与打包验收**：
   - 统一将 `CodeLead` / `goallead` 迁移为 `WALLA` / `walla`（兼容用户配置与历史数据目录），清理 `.scratch/walla-desktop-assistant/`，跑通全量测试与 macOS 打包烟测。

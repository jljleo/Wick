# WALLA 当前任务与状态

> 唯一状态源。历史归档均保留在 Git 历史中。

## 已完成里程碑

- [x] **工程技能与领域文档初始化**：配置 `.scratch/` 本地规划载体（`docs/agents/`）、建立根目录标准术语表 [GLOSSARY.md](../GLOSSARY.md) 与架构决策记录 [docs/adr/](../docs/adr/)。
- [x] **方案 A 清场与底座验证（2026-11-29）**：移除 `release/`、`work/`、`docs/design-v2/`、整套旧 `src/renderer/` 与旧 UI 测试，精简 6 份核心文档；保留已验证 `Pi SDK 1.6.0` / 浏览器 / SQLite v8 引擎底座（`npm run check`、`npm run build`、`npm run test:ui` **1/1**、`node --test` **187/187** 全绿）。
- [x] **WALLA Wayfinder 全地图决策与原型定稿（01–08 全部关闭）**：完成 Electron macOS/Pi SDK 调研（01–02）、领域模型与术语表（03）、按需看屏边界（04）、本地能力沙箱（05 / [ADR-0002](../docs/adr/0002-local-capability-sandbox-and-approval.md)）、双窗拓扑（06 / [ADR-0001](../docs/adr/0001-dual-window-companion-topology.md)）、不限数量并发与 FIFO 队列修订（07），以及无框桌面小方盒 + 经典工作台/分组设置原型验真（[08](../.scratch/walla-desktop-assistant/issues/08-new-product-form-interactive-prototype.md)），规格已冻结写入 [DESIGN.md](../DESIGN.md)、[PRODUCT.md](../PRODUCT.md) 与 [docs/requirements.md](../docs/requirements.md)。
- [x] **Phase 1 双窗与前端闭环（2026-11-30）**：完成伴侣窗、工作台、七分组设置及异步状态失效同步。`npm run check`、`npm run build` 通过；UI 测试 **60/60**，Node 测试 **198/198**，品牌卫生扫描通过。隔离配置的真实 Electron 验证了双窗、主题同步、浏览器桥接、跨窗创建任务和导航；macOS 全屏 Space 上透明面板和托盘拖动仍待人工验收。未用真实供应商调用模型。
- [x] **双窗评审修复（2026-11-30）**：修复主窗冷启动显示、伴侣 Esc、模型配置错误、草稿恢复保护及等待中任务跳转，清理重复偏好通知与未使用接口。`npm run check`、`npm run build`、UI **63/63**、Node/Electron **198/198** 通过；隔离真实 Electron 回归覆盖窗口可见性、键盘收拢及草稿保护。未进行人工视觉验收或真实供应商调用。
- [ ] **WALLA v2 验证快照（2026-11-30）**：`npm run check`、`npm run build`、UI **73/73**、Node/Electron **199/199** 通过，均无跳过；非法首帧主题参数回退 `dark` 已通过构建产物边界测试。隔离配置的真实 Electron 自评覆盖深浅主题、常驻对话与任务选择弹窗、报告及删除弹窗、隐藏主窗后的交付卡和 Quick Look、七个设置分组、`960×640` 窗口；已用真实登记的测试截图验证 Quick Look 缩略图、大图和缺失截图回退，并移除工作台画廊样式规则验证伴侣自有样式。截图证据保存在临时目录 `walla-v2-live-zj3Vre`。真实供应商调用、真实模型驱动的 `@Task` 与追问闭环、人工视觉验收及独立代码审查尚未完成。
- [ ] **WALLA v2 工单 06 验证快照（2026-11-30）**：完成自动弹卡判定与焦点保护、嵌套预览草稿保护、链接复制、常驻任务卡与提及边界、Home 任务隔离、状态点和设置页禁用态修复。`npm run check`、`npm run build`、UI **87/87**、`node --test test/*.test.ts` **193/193** 通过，均无跳过。基于生产主进程、存储和工作台的隔离集成测试替换 Electron 系统边界与模型进程，验证后台自动非激活弹卡及前台/输入态不切换；隔离真实 Electron 自评覆盖截图弹层 Esc、双窗草稿保护、交付卡缩略图避让、按钮样式、供应商列表和零浏览器状态点。截图证据保存在临时目录 `walla-v2-live-Z9D9xy`。真实模型供应商调用、真实模型驱动的自动弹卡与追问闭环、人工视觉验收及独立代码审查仍待确认。

- [x] **WALLA 体验打磨（Wave 1–3）与 Code Review 收口（2026-12-01）**：完成 macOS 原生菜单与融合顶栏、`window-state.json` v2（补充字段字典）、双窗草稿与按任务未读隔离、旧版 `GoalLead` 用户目录识别、`GlanceBubble` 多待办翻页与直达工作台、`PiHost` 后台刷新配置放开与方案 A 真实模型探针、`ArtifactGallery`/`TaskSidebar`/`SafeMarkdown`/`useCopyFeedback`、`DESIGN.md` 色值与 4px 栅格对齐。`npm run check`（`tsc --noEmit` + `Pi SDK 1.6.0`）、`npm run build`、UI **109/109**（`7` 文件）、Node **207/207** 全通过（无跳过）；真实 Electron 双窗交互 E2E（`10/10` 步骤，0 控制台/页面错误）通过。**待人工抽查与提交确认**：OpenAI `OAuth` 重新连接后「测试连接」真实模型复验、日常 Chrome 扩展弹窗配对联调、macOS 全屏 Space 与深浅主题目视验收；当前工作区改动待用户确认后提交。

## 下一步：分阶段实施路线图

2. **Phase 2 — L2 核心新能力（看屏 + 本地沙箱 + 技能/MCP）**：
   - 主进程按需看屏（纯视频 `desktopCapturer` 光标屏/单窗 + 阅后即焚开关）与 Pi `ImageContent` 多模态传图；
   - 默认产出目录 + `Folder Grant` 代理 + 废纸篓删除 + 三档受控 `Command` / 本地 `SKILL.md` / 懒加载 MCP 统一收口 `Approval` 闸门。
3. **Phase 3 — 不限并发调度、全能力 `needs_review` 与 SQLite v9 迁移**：
   - 解除 `Workbench` 全局单锁与设置锁（不限并发 + 空闲 worker LRU 休眠）、落地 `(browserId, tabId)` 排他租约与独立 Chrome 工作窗、`Folder Grant` 读共享/写互斥、FIFO `Intervention` 队列及保留 `usage_records` 的 v8→v9 平滑迁移。
4. **Phase 4 — 物理品牌重命名与打包验收**：
   - 统一将 `CodeLead` / `goallead` 迁移为 `WALLA` / `walla`（兼容用户配置与历史数据目录），清理 `.scratch/walla-desktop-assistant/`，跑通全量测试与 macOS 打包烟测。

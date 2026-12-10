# WALLA 产品约定

## 产品定位

**WALLA**（取意电影 *WALL-E* 的小弟弟：踏实、温暖、低调在桌边搭把手的伙伴）面向通用知识/办公效率型个人用户为主、轻度技术能力为辅，定位为 **L2.5 混合桌面协同、零摩擦自动感知与开源语音个人桌面助手**。两阶段规划、领域模型、安全边界与双形态原型均已签收（见 [v1 地图](.scratch/walla-desktop-assistant/map.md) 与 [v2 地图](.scratch/walla-island-pivot/map.md)）。

## 已运行基线（Wave 1–4 已落地）

当前 `src/` 已实现并验证的完整基线（当前受单后台 `Task` 并发执行限制，L2 本地文件与受控命令尚未实施）：

- **Wave 1 — 顶部灵动岛与工作台双窗（[ADR-0001](docs/adr/0001-dual-window-companion-topology.md)）**：固定透明 GPU 变形画布顶部灵动岛 + 共用签名 Swift Helper（刘海融入、无刘海细胶囊、光标跟屏、7 种活态、8 级仲裁、`[对话 | 任务 N]` 抽屉、三段式底栏、主窗聚焦常驻与投屏隐身）+ 经典左栏工作台、Run 时间轴、Artifact 预览、分组设置与深/浅双主题。
- **Wave 2 — 开源零付费语音链路（[ADR-0004](docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md)）**：Tier 0 macOS 原生兜底 + Swift Helper 统一采集/播放 + 隔离 `utilityProcess` `sherpa-onnx-node`（`Silero VAD` + `SenseVoice-small` STT + 可选 `Kokoro-82M` TTS，支持镜像回退与 SHA-256 校验，禁用逆向或强制付费语音接口），独立语音热键（右 `Option` 长短按一体）、`×`/`↑` 即时收口、确定性「以声回声」与原始录音纯内存零落盘（`Paraformer` 流式与 Tier 2 云端留待后续）。
- **Wave 3 — `Home`（专属对话）、自动拆 `Task` 与浏览器重审**：全局独立 `Home` 与并发后台 `Task` 单槽 FIFO 并行；复合目标持久化为 `Home ↔ Task` 引用卡（跳转、暂停/取消、续接与「改为新任务」）；无扩展只读 `web_fetch`（SSRF/重定向/大小/超时护栏）+ 已连接 Chrome `tabGroups` 后台标签组自动路由，断连/停止/退出 100% 保留用户浏览器与既有标签。
- **Wave 4 — 多模态、静默自动看屏与混合桌面操控（[ADR-0003](docs/adr/0003-auto-context-and-desktop-control-boundary.md)、[架构与数据](docs/architecture.md)）**：全应用只开放视觉模型；支持手工传图/看屏，以及灵动岛/语音发送瞬间纯内存单帧自动看屏 + `AXUIElement` 摘要（不做常驻录屏或岛内提示）；后台 `Task` 按 `web_fetch > Chrome 扩展 > L2.5 AXUIElement/URL > L3 CGEvent` 自动路由并持前台互斥锁；高危副作用统一单卡 FIFO `Approval`，配三层急停（急停条 + `Option+Esc` + `.defaultTap` 物理接管挂起 `needs_review`）。
- **Pi 运行时、账户账本与宿主机安全边界**：Pi SDK `1.6.0` 隔离 `utilityProcess` 会话、独立 `data/pi/` 认证配置与无外键去重用量账本（`usage_records`）；全部 IPC 经 Zod `.strict()` 校验，Renderer 零文件系统/Shell/原始 CDP/麦克风接触，严格 nonce CSP（`connect-src 'none'`）。

## 待实施路线（Wave 5–7，按 [tasks/todo.md](tasks/todo.md) 推进）

- **Wave 5–7 — 本地能力沙箱（[ADR-0002](docs/adr/0002-local-capability-sandbox-and-approval.md)）、不限并发与品牌重命名**：主进程 `CapabilityHub` 代理（`Artifact` 默认目录 + 拖入只读 `Local Path` + `Folder Grant` + 废纸篓唯一删除 + 三档受控 `Command` + `data/skills/` + `@modelcontextprotocol/sdk` 共享懒加载池）；解除全局单锁并接入 `(browserId, tabId)` 排他租约与保留 `usage_records` 的 SQLite `v8→v9` 迁移；末期统一迁移 `CodeLead` / `goallead` → `WALLA` / `walla` 与多系统权限渐进引导。

## 明确不做（Out of scope）

- 永久后台连续录屏或全时语音监听（仅用户主动触发单次捕获；原始音频纯内存处理不落盘）
- 逆向未授权在线语音接口或强制付费商业语音 API 订阅
- 静默自动外发邮件/消息、付款下单、系统安全变更或绕过废纸篓的不可逆硬删除
- 长期个人记忆系统（Memory）
- 关闭或接管用户日常浏览器进程与既有工作标签页

## 暂缓至未来版本（v2 暂不做，后续演进保留）

- **定时/触发式后台自动化（Schedules / Cron）**：当前 v2（Wave 1–7）聚焦响应用户即时交互与多任务并发，未来版本保留定时调度演进空间。

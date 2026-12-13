# WALLA 产品约定

## 产品定位

**WALLA**（取意电影 *WALL-E* 的小弟弟：踏实、温暖、低调在桌边搭把手的伙伴）面向通用知识/办公效率型个人用户为主、轻度技术能力为辅，定位为 **L2.5 混合桌面协同、零摩擦自动感知与开源语音个人桌面助手**。两阶段规划、领域模型、安全边界与双形态原型均已签收（见 [v1 地图](.scratch/walla-desktop-assistant/map.md) 与 [v2 地图](.scratch/walla-island-pivot/map.md)）。

## 已运行基线（Wave 1–4、阶段 A 与阶段 B 均已合入 `main`）

当前 `src/` 已实现并验证的完整基线（当前仍受单后台 `Task` 并发执行限制）：

- **Wave 1 — 顶部灵动岛与工作台双窗（[ADR-0001](docs/adr/0001-dual-window-companion-topology.md)）**：固定透明 GPU 变形画布顶部灵动岛 + 共用签名 Swift Helper（刘海融入、无刘海细胶囊、光标跟屏、7 种活态、8 级仲裁、`[对话 | 任务 N]` 抽屉、三段式底栏、主窗聚焦常驻与投屏隐身）+ 经典左栏工作台、Run 时间轴、Artifact 预览、分组设置与深/浅双主题。
- **Wave 2 — 开源零付费语音链路（[ADR-0004](docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md)）**：Tier 0 macOS 原生兜底 + Swift Helper 统一采集/播放 + 隔离 `utilityProcess` `sherpa-onnx-node`（`Silero VAD` + `SenseVoice-small` STT + 可选 `Kokoro-82M` TTS，支持镜像回退与 SHA-256 校验，禁用逆向或强制付费语音接口），独立语音热键（右 `Option` 长短按一体）、`×`/`↑` 即时收口、确定性「以声回声」与原始录音纯内存零落盘（`Paraformer` 流式与 Tier 2 云端留待后续）。
- **Wave 3 — `Home`（专属对话）、自动拆 `Task` 与浏览器重审**：全局独立 `Home` 与并发后台 `Task` 单槽 FIFO 并行；复合目标持久化为 `Home ↔ Task` 引用卡（跳转、暂停/取消、续接与「改为新任务」）；无扩展只读 `web_fetch`（SSRF/重定向/大小/超时护栏）+ 已连接 Chrome `tabGroups` 后台标签组自动路由，断连/停止/退出 100% 保留用户浏览器与既有标签。
- **Wave 4 — 多模态、静默自动看屏与混合桌面操控（[ADR-0003](docs/adr/0003-auto-context-and-desktop-control-boundary.md)、[架构与数据](docs/architecture.md)）**：全应用只开放视觉模型；支持手工传图/看屏，以及灵动岛/语音发送瞬间纯内存单帧自动看屏 + `AXUIElement` 摘要（不做常驻录屏或岛内提示）；后台 `Task` 按 `web_fetch > Chrome 扩展 > L2.5 AXUIElement/URL > L3 CGEvent` 自动路由并持前台互斥锁；高危副作用统一单卡 FIFO `Approval`，配三层急停（急停条 + `Option+Esc` + `.defaultTap` 物理接管挂起 `needs_review`）。
- **阶段 A — 个人认知与空闲反思（[ADR-0005](docs/adr/0005-personal-companion-cognition-and-proactivity.md)）**：SQLite `v9` 纯增量新增 `memory_items` / `attention_items` / `retraction_tombstones` / `cognition_meta` 四表；`src/core/` 的 `CognitionModule` 以 4 个接口承载受控 `manage_memory` 写入、≤700 码点条件注入、CAS 与墓碑防复生、空闲 `Dreamer` 增量整理；`ElectronPowerAdapter` 只观察 `powerMonitor`、绝不阻止合盖休眠，新发送/休眠/退出即时中断整理；工作台「WALLA 眼中的我」支持来源区分、编辑/撤回、关注处理与整理设置，Dreamer 用量独立记入 `usage_records`。
- **阶段 B — 本地文件沙箱、受控命令、动态 `Skill` 与共享懒加载 `MCP`（[ADR-0002](docs/adr/0002-local-capability-sandbox-and-approval.md)）**：`Home` 只读消费显式附带的本地文件 `Context` 并透传给后台 `Task`；每个 `Task` 独立受管 `Artifact` 目录，用户目录写入仅限显式 `Folder Grant`（运行期审批默认「仅本次任务」，可切长期授权），首次覆写自动留改前快照并支持一键恢复，删除逐次审批进废纸篓；受控命令默认开启、三档分级并在 macOS 上以 Seatbelt 限制写入/凭据读取/网络，不设默认短超时并随 `Run` 终止整组进程；动态 `Skill` 从本机与外部只读目录发现、按需 `load_skill` 且零提权；共享懒加载 `MCP` 连接池零冷启动、首次调用重算指纹防 Rug Pull、非只读逐次审批、空闲 10 分钟与宿主关闭即释放。
- **Pi 运行时、账户账本与宿主机安全边界**：Pi SDK `1.6.0` 隔离 `utilityProcess` 会话、独立 `data/pi/` 认证配置与无外键去重用量账本（`usage_records`）；全部 IPC 经 Zod `.strict()` 校验，Renderer 零文件系统/Shell/原始 CDP/麦克风接触，严格 nonce CSP（`connect-src 'none'`）。

## 待实施路线（已按 [ADR-0005](docs/adr/0005-personal-companion-cognition-and-proactivity.md) 重排，阶段 C–D 按 [tasks/todo.md](tasks/todo.md) 推进）

- **阶段 C — 守约、主动请缨与灵动岛三层容量投影（[ADR-0005](docs/adr/0005-personal-companion-cognition-and-proactivity.md)）**：`ProactivityModule`（宿主确定性门禁、`Commitment` 一次性跨重启守约、`Offer` 主动请缨、默认克制档位 A 及可插拔 MCP 外部信号源）与纯函数 `IslandSurfaceProjector`（焦点单卡 + `+N` 角标 + 展开分组全览 + 同源交付合并单卡）。
- **阶段 D — 不限并发、排他租约与品牌重命名（原 Wave 6–7）**：解除全局单锁并接入 `(browserId, tabId)` 排他租约；统一迁移 `CodeLead` / `goallead` → `WALLA` / `walla`、多系统权限渐进引导与正式打包验收。

## 明确不做（Out of scope）

- 永久后台连续录屏或全时语音监听（仅用户主动触发单次捕获；原始音频纯内存处理不落盘）
- 逆向未授权在线语音接口或强制付费商业语音 API 订阅
- 静默自动外发邮件/消息、付款下单、系统安全变更、绕过废纸篓的不可逆硬删除，或以个人记忆/偏好代替宿主授权
- 将用户隐私托管至第三方 24 小时云端常驻后台，或强制唤醒休眠中的 Mac / 建设无边界全量历史向量库
- 关闭或接管用户日常浏览器进程与既有工作标签页

## 暂缓至未来版本（当前阶段暂不做，后续演进保留）

- **通用周期性后台自动化（Recurring Schedules / Cron）**：一次性条件守约（`Commitment`）已纳入阶段 C，通用周期性定时任务与开放域离线预计算仍留待后续版本演进。

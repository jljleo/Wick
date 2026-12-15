# Wick 产品约定

## 产品定位

**Wick** 面向通用知识/办公效率型个人用户为主、轻度技术能力为辅，定位为 **本地优先的受控个人桌面助手**。标准领域词汇见 [GLOSSARY.md](GLOSSARY.md)，当前已落地架构与配置见 [docs/architecture.md](docs/architecture.md)，实施进度与待开工路线见 [tasks/todo.md](tasks/todo.md)。

## 核心能力域

- **双窗协同体验（[ADR-0001](docs/adr/0001-dual-window-companion-topology.md)）**：顶部灵动岛提供跨空间瞬时入口（`Home` 专属对话、语音聆听、拖拽投喂、状态实况、待办与急停），经典主工作台承接多 `Task` 管理、长 `Artifact` 预览、完整 `Intervention` 与分组设置。
- **开源离线优先语音（[ADR-0004](docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md)）**：macOS 原生兜底与隔离本地语音模型结合，独立语音热键支持长按对讲与短按免手，确定性短句播报，原始录音纯内存零落盘。
- **前后台场域分工与不限并发（[ADR-0006](docs/adr/0006-home-foreground-and-concurrent-background-tasks.md)、[ADR-0003](docs/adr/0003-auto-context-and-desktop-control-boundary.md)）**：`Home` 独占前台交互场域（触发瞬间单帧感知、已连接 Chrome 扩展 `Wick` 标签组浏览器操控与 `AXUIElement` / `CGEvent` 混合桌面操控，配高风险 `Approval` 与三层急停/接管暂停）；后台 `Task` 专注无前台抢占的并行执行（公开网页只读抓取、受管本地文件、受控命令、`Skill` 与 `MCP`），多任务不限并发执行并由路径前缀读写锁协调冲突。
- **本地优先个人认知与克制主动性（[ADR-0005](docs/adr/0005-personal-companion-cognition-and-proactivity.md)）**：坚持事实、认知与授权三权分立，明确指令即时生效、空闲 `Dreamer` 增量整理且永不阻止系统休眠，支持「Wick 眼中的我」透明查看与撤回、一次性 `Commitment`、可忽略 `Offer`、`Mute Rule` 与灵动岛三层容量投影。
- **本地能力沙箱与外部扩展（[ADR-0002](docs/adr/0002-local-capability-sandbox-and-approval.md)）**：主进程独占代理只读本地文件 `Context`、受管 `Artifact` 目录、显式 `Folder Grant`（≤ 50 MiB 首改备份与一键恢复）、废纸篓逐次审批、macOS Seatbelt 三档受控命令、零提权动态 `Skill` 与零冷启动共享懒加载 `MCP Server`（防 Rug Pull 指纹与 `safeStorage` 凭据隔离）。

## 明确不做（Out of scope）

- 永久后台连续录屏或全时语音监听（仅用户主动触发单次捕获；原始音频纯内存处理不落盘）
- 逆向未授权在线语音接口或强制付费商业语音 API 订阅
- 静默自动外发邮件/消息、付款下单、系统安全变更、绕过废纸篓的不可逆硬删除，或以个人记忆/偏好代替宿主授权
- 将用户隐私托管至第三方 24 小时云端常驻后台，或强制唤醒休眠中的 Mac / 建设无边界全量历史向量库
- 关闭或接管用户日常浏览器进程与既有工作标签页

## 暂缓至未来版本

- **通用周期性后台自动化（Recurring Schedules / Cron）**：仅先支持用户明确交办的一次性条件守约（`Commitment`），通用周期性定时任务与开放域离线预计算留待后续版本演进。

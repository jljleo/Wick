# Wick V1 → V2 迁移记录

## 迁移总览

2026-12-26 首次盘点。V1 封板基线为 `9e393d049f5ff3be81174ab618499679f6877e6c`，V2 实现核对至 `8dc544c6`。

- **当前阶段**　独立开发包可启动。灵动岛能检查权限、引导激活和编辑本页草稿。回车不会发送消息，尚未接入模型、看屏、录音、任务或工作台。
- **盘点进度**　V1 共 48 项，已完成 3 项，部分完成 2 项，未开始 43 项。另有 3 项 V2 新增能力，均已实现。每行按一个可核对的功能范围计数，工作量不同，不折算工期或完成百分比。
- **当前工作**　建立迁移基线，保留首次授权的实机验证缺口。下一阶段待定。建议优先评估模型连接和首条文字消息，让用户能在岛上发送问题、收到回答，失败时可重试。

## 功能迁移记录

V 编号对应封板时的功能，N 编号只记录 V2 新增能力。盘点依据为 [V1 使用说明](../README.md)、[宿主操作清单](../src/electron/ipc-manifest.ts)、[设置入口](../src/renderer/settings/SettingsView.tsx)、[数据字典](../docs/data-dictionary.md)及各行链接。V1 测试用于核对功能边界。本次未运行 V1 专项评测。列入清单不代表已决定迁移。

开发、自动验证和人工验收三列只描述 V2。`—` 表示暂无对应记录。自动验证的「部分」表示有未覆盖路径，见备注和遗留问题。人工验收的「局部认可」仅指用户在 `8dc544c6` 对应的独立开发包上认可了移除箭头后的激活界面体验。

### 应用、灵动岛与首次使用

| 编号 | 模块 | 功能 | 迁移策略 | 开发状态 | 自动验证 | 人工验收 | 备注与依据 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| V01 | 应用 | 冷启动、Dock 激活、二次启动与菜单唤起灵动岛 | 复用改造 | 部分完成 | 部分 | 待验收 | [V1 窗口](../src/electron/window-shell.ts) · [V2 主进程](main/index.ts)已有冷启动与单实例锁，未接齐唤起入口 |
| V02 | 灵动岛 | 透明顶层窗口、刘海与无刘海布局、显示器变化时定位 | 复用改造 | 已完成 | 部分 | 待验收 | [布局与屏幕事件](main/index.ts)复用原生助手与布局计算，跨屏实机待验 |
| V03 | 灵动岛 | 悬停展开、点击固定、收起、焦点释放与透明区穿透 | 重建 | 已完成 | 通过 | 待验收 | [状态机](core/island.ts) · [回归](../test/wick-v2.test.ts)覆盖收起后抑制重开，另有窗口烟测 |
| V04 | 灵动岛 | 全局文字唤起、语音与听写快捷键录制、冲突处理 | 待评估 | 未开始 | — | — | [快捷键设置](../src/renderer/settings/HotkeyCompanionSection.tsx) · [按键仲裁](../src/electron/hotkey-arbiter.ts) |
| V05 | 灵动岛 | 专注或投屏时隐藏灵动岛 | 待评估 | 未开始 | — | — | [隐身开关](../src/renderer/settings/HotkeyCompanionSection.tsx)与语音响应模式分开 |
| V06 | 首次使用 | 辅助功能、屏幕录制、麦克风状态与授权引导 | 重新设计 | 已完成 | 部分 | 局部认可 | [V1 按需判断](../test/permission-readiness.test.ts)改为[三项强制激活](renderer/PrivacyGuide.tsx)，麦克风首次主动请求，真实系统路径待验 |
| V07 | 首次使用 | 录屏注册、提示重启与应用重启 | 待评估 | 未开始 | — | — | [V1 原生注册](../src/electron/main.ts)使用 `triggerMacScreenRegistration`，V2 只读状态并引导用户操作 |
| V08 | 灵动岛 | 编辑文字、按会话切换草稿与发送 | 重建 | 部分完成 | 部分 | 待验收 | [V1 草稿](../src/renderer/companion/use-island-drafts.ts) · [V2 输入](renderer/index.tsx)只保留本页一份草稿，重载或退出即丢弃 |
| V09 | 灵动岛 | 抽屉、悬停速览、运行状态、切换关注任务与待处理队列 | 待评估 | 未开始 | — | — | [岛内组件](../src/renderer/companion/) · [状态投影](../src/electron/island-projector.ts) |
| V10 | 灵动岛 | 岛内审批、交付卡、查看结果与确认收到 | 待评估 | 未开始 | — | — | [审批卡](../src/renderer/companion/IslandApprovalCard.tsx) · [交付卡](../src/renderer/companion/IslandDeliveryCard.tsx) |
| V11 | 工作台 | 从岛打开工作台或设置，传递目标与草稿并确认接收 | 待评估 | 未开始 | — | — | [岛内交接与回执](../src/renderer/companion/IslandDrawer.tsx) · [工作台](../src/renderer/workbench/WorkbenchView.tsx) |
| N01 | 开发环境 | 终端预览、独立 Wick V2.app 与烟测资料隔离 | 新增 | 已完成 | 通过 | 待验收 | [打包](package.mjs) · [启动说明](README.md)，已在 Apple Silicon 验签和启动，未公证 |
| N02 | 激活 | 启动锁定、展开复查、撤权或读取失败重新锁定，恢复后保留草稿 | 新增 | 已完成 | 部分 | 待验收 | [页面状态](renderer/index.tsx) · [权限处理](main/privacy.ts)，烟测模拟状态变化 |
| N03 | 激活 | 系统设置旁的独立拖动条、紧凑预览、键盘定位访达 | 新增 | 已完成 | 部分 | 待验收 | [拖动](main/drag.ts) · [定位](main/placement.ts) · [原生跟随](native/settings.swift)，仅辅助功能与录屏 |

### 语音、现场与操作能力

| 编号 | 模块 | 功能 | 迁移策略 | 开发状态 | 自动验证 | 人工验收 | 备注与依据 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| V12 | 语音 | 按住说话、松开识别、取消、复核草稿或直接发送 | 待评估 | 未开始 | — | — | [语音协调](../test/voice-coordinator.test.ts)区分岛、工作台、任务和外部提问 |
| V13 | 语音 | 本地与 Apple 识别、语言提示、原生语音识别权限 | 待评估 | 未开始 | — | — | [语音设置](../src/renderer/settings/VoiceSettingsSection.tsx)，Apple 识别另需授权 |
| V14 | 听写 | 原始转写或智能整理，回填原编辑框且不发送 | 待评估 | 未开始 | — | — | [听写](../src/voice/dictation.ts) · [原生回填](../native/macos-helper/Dictation.swift) |
| V15 | 语音 | 回答播报、回执摘要、语速、打断及正常、专注、静音口令 | 待评估 | 未开始 | — | — | [播报摘要](../src/voice/voice-summary.ts) · [语音口令](../src/electron/voice-coordinator.ts) |
| V16 | 语音 | 离线模型选源、下载、取消与删除 | 待评估 | 未开始 | — | — | [模型管理](../src/voice/voice-models.ts) |
| V17 | 看屏 | 岛内发送或全局语音提交时匹配目标窗口，按需附当轮画面 | 待评估 | 未开始 | — | — | [自动上下文](../src/screen/auto-context.ts)，工作台、已附图或用户拒绝时跳过 |
| V18 | 看屏 | 手动选窗截图、附图、撤销、随会话保存或仅当轮使用 | 待评估 | 未开始 | — | — | [捕获与暂存](../src/screen/screen-capability.ts) · [保存设置](../src/renderer/settings/ScreenSettingsSection.tsx) |
| V19 | 文件上下文 | 选取或拖入本地文件、暂存、移除与随消息引用 | 待评估 | 未开始 | — | — | [拖放区](../src/renderer/companion/IslandDropZone.tsx) · [文件能力](../src/local/local-file-capability.ts)，区别于长期目录授权 |
| V20 | 桌面 | 观察前台应用、打开应用或网址、辅助功能操作、点击、输入与滚动 | 待评估 | 未开始 | — | — | [桌面控制](../src/desktop/desktop-capability.ts)，仅专属对话可用 |
| V21 | 桌面 | 控制开关、互斥、审批、运行提示与紧急停止 | 待评估 | 未开始 | — | — | [互斥](../src/desktop/desktop-mutex.ts) · [控制提示](../src/renderer/companion/IslandDesktopControlBanner.tsx) |
| V22 | 浏览器 | Chromium 扩展定位、桥接配对、撤销与重启 | 待评估 | 未开始 | — | — | [设置](../src/renderer/settings/BrowserSection.tsx) · [桥接](../src/browser/browser-bridge.ts) |
| V23 | 浏览器 | 查看日常浏览器标签树、打开或聚焦标签、指定目标并执行网页操作 | 待评估 | 未开始 | — | — | [驱动](../src/browser/browser-driver.ts) · [执行范围](../test/home-handoff.test.ts)，保留用户已有标签和进程 |
| V24 | 网络 | 直接读取网页内容 | 待评估 | 未开始 | — | — | [网页读取](../src/web/web-fetch-capability.ts)独立于日常浏览器连接 |
| V25 | 本地文件 | 文件夹授权与撤销、枚举、搜索、读取和访达定位 | 待评估 | 未开始 | — | — | [授权回归](../test/local-folder-grant.test.ts) |
| V26 | 本地文件 | 写入、编辑、移动、移入废纸篓及备份恢复 | 待评估 | 未开始 | — | — | [文件操作](../src/local/local-file-capability.ts) · [恢复入口](../src/renderer/settings/LocalFilesSettingsSection.tsx) |
| V27 | 命令 | 命令开关、受限执行与沙箱约束 | 待评估 | 未开始 | — | — | [命令能力](../src/local/command-capability.ts) · [沙箱回归](../test/seatbelt-sandbox.test.ts) |
| V28 | 技能 | 添加或撤销目录、刷新、逐项启停与调用 | 待评估 | 未开始 | — | — | [技能注册](../src/local/skill-registry.ts) · [调用](../src/local/skill-capability.ts) |
| V29 | MCP | 导入或编辑服务、测试连接、信任、逐工具启停与调用 | 待评估 | 未开始 | — | — | [管理界面](../src/renderer/settings/McpSettingsBlock.tsx) · [执行](../src/mcp/mcp-capability.ts) |

### 对话、任务、资料与外部交办

| 编号 | 模块 | 功能 | 迁移策略 | 开发状态 | 自动验证 | 人工验收 | 备注与依据 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| V30 | 模型 | 首次配置、服务商认证与断开、连通测试、模型刷新和选择 | 待评估 | 未开始 | — | — | [认证](../src/pi/pi-auth.ts) · [模型设置](../src/renderer/settings/ModelUsageSection.tsx) |
| V31 | 对话 | 常驻专属对话、历史、流式回复与失败反馈 | 待评估 | 未开始 | — | — | [专属对话](../src/renderer/workbench/PermanentChatView.tsx) · [会话执行](../src/pi/pi-session.ts) |
| V32 | 编排 | 主会话批量派发、续接、改派、查询任务和接收回执 | 待评估 | 未开始 | — | — | [编排工具](../src/core/home-orchestration-tools.ts) · [改派与回执](../src/core/workbench.ts) |
| V33 | 任务 | 创建、搜索、筛选、改名、归档、恢复与删除 | 待评估 | 未开始 | — | — | [侧栏](../src/renderer/workbench/TaskSidebar.tsx) · [生命周期](../src/core/workbench.ts) |
| V34 | 任务 | 独立模型与消息、并行运行、暂停、取消、续发与空闲回收 | 待评估 | 未开始 | — | — | [调度](../src/core/execution-scheduler.ts) · [并发回归](../test/chat-lifecycle.test.ts)，后台任务不能操作浏览器、桌面或再派任务 |
| V35 | 任务 | 回答追问、确认计划、批准或拒绝操作 | 待评估 | 未开始 | — | — | [干预协调](../src/core/intervention-coordinator.ts) · [处理面板](../src/renderer/workbench/InterventionPanel.tsx) |
| V36 | 工作台 | 查看任务详情、执行时间线、提交内容、截图与产物，复核浏览器结果 | 待评估 | 未开始 | — | — | [详情](../src/renderer/workbench/TaskDetail.tsx) · [产物](../src/renderer/workbench/ArtifactGallery.tsx) |
| V37 | 桌面资料 | 将回答、图片或 Codex 简报放到桌面，置顶、查找、回到来源与引用 | 待评估 | 未开始 | — | — | [资料卡](../src/renderer/material/MaterialPanel.tsx) · [语音查找](../test/material-voice.test.ts) |
| V38 | 桌面资料 | 文字编辑、选区改写、版本恢复、图片批注与保留成果 | 待评估 | 未开始 | — | — | [资料回归](../test/material-library.test.ts)，原回答和原图保持不变 |
| V39 | 个人偏好 | 明确保存全局偏好、查看、编辑、忘记与停用注入 | 待评估 | 未开始 | — | — | [偏好面板](../src/renderer/workbench/CognitionPanel.tsx) · [偏好模块](../src/core/cognition-module.ts)，偏好不授予权限 |
| V40 | Codex | 连接本机服务、确认共享范围与项目目录、初次交办 | 待评估 | 未开始 | — | — | [开发工具](../src/renderer/settings/ExternalAgentsSection.tsx) · [项目解析](../src/codex/project-resolver.ts) |
| V41 | Codex | 列出会话、打开原生会话、跟进或停止跟进、追加要求与排队回执 | 待评估 | 未开始 | — | — | [会话协调](../src/codex/codex-coordinator.ts)，停止跟进后外部任务仍可能运行 |
| V42 | Codex | 托管审批、回答问题、断线只读核对与用户确认重投 | 待评估 | 未开始 | — | — | [审批与重投回归](../test/m1-observation-approval.test.ts)，投递未确认时不可自动重发 |
| V43 | Codex | 核对自报、命令记录、授权文件差异与证据缺口，生成简报 | 待评估 | 未开始 | — | — | [结果核对](../src/codex/codex-verifier.ts)，确认工作目录不授予读差异权限 |
| V44 | 用量 | 查看模型用量，按会话记录并保留历史 | 待评估 | 未开始 | — | — | [用量界面](../src/renderer/settings/ModelUsageSection.tsx) · [用量记录](../src/storage/saved-session-usage.ts) |
| V45 | 设置 | 主题、减弱动效、窗口及快捷键偏好持久化 | 待评估 | 未开始 | — | — | [通用设置](../src/renderer/settings/GeneralSection.tsx) · [持久化契约](../docs/data-dictionary.md)，V2 目前只随系统调整部分样式 |
| V46 | 诊断 | 定位数据与日志目录、记录错误和脱敏诊断 | 待评估 | 未开始 | — | — | [日志](../src/core/logging.ts) · [诊断回归](../test/doctor.test.js) |
| V47 | 数据 | 会话、事件和附件持久化、启动恢复、升级、任务删除与失败回滚 | 待评估 | 未开始 | — | — | [存储](../src/storage/) · [升级回归](../test/store-upgrade.test.ts)，V2 未打开 V1 任务库 |
| V48 | 分发 | macOS 应用打包、签名及原生工具与浏览器扩展随包交付 | 待评估 | 未开始 | — | — | [V1 打包配置](../electron-builder.yml)，N01 仅覆盖独立开发预览 |

**历史兼容数据**　[数据字典](../docs/data-dictionary.md)说明旧主动提醒、认知历史表已停止读写和调度。保留表结构不计为当前产品功能，也不授权删除旧数据。V2 数据迁移须保留模型配置、`data/pi/settings.json`、`data/pi/auth.json` 和 `usage_records`。

### V2 验证依据

`8dc544c6` 的既有记录包括 `npm run check` 通过，`node --test test/wick-v2.test.ts v2/test/*.test.mjs` 通过 9 项，以及终端版和独立包的隔离窗口烟测通过。可查[权限测试](test/privacy.test.mjs)、[定位测试](test/placement.test.mjs)和[窗口烟测](smoke.mjs)。

在 macOS 仓库根目录串行运行 `npm run smoke:v2`、`npm run package:v2`、`npm run smoke:package:v2` 可复查。重新打包前先退出对应开发包。提交前本机证据位于 `work/verify-evidence/v2-commit-1798239471/`，未纳入 Git。烟测运行真实 Electron 窗口，模拟权限变化、打开设置、系统拖放和访达调用。

## 已确认的产品与设计决策

- 三项基础权限集中在岛内一屏。任一项未开启时可以收起或退出，不能跳过。权限检查不触发录音、截屏或桌面控制。
- 三个**开启**按钮统一使用文字，移除小箭头。首次麦克风请求仍使用系统授权框。
- 辅助功能与录屏使用靠近系统设置右下角的独立横向引导条。整行可拖动，跟手预览只显示紧凑图标与应用名。键盘回车可在访达定位应用。
- 静息、激活和草稿界面都不展示银色轨道环，见[设计规范](../DESIGN.md)。
- 用独立开发包体验真实应用身份。终端预览使用 Electron，两者的权限记录分开核对。

## 遗留问题

| 关联项 | 已知事实 | 待核实 |
| --- | --- | --- |
| N03 | 终端版拖动时出现 `sandbox_extension_consume failed: 1 (Operation not permitted)`。录像中已有的 Electron 条目随后开启 | 独立包是否复现、具体责任进程和影响。尚无证据归因于启动终端 |
| V06、N03 | 烟测拦截原生拖放，已有条目的录像不能证明首次添加成功 | 在列表无 Wick V2 条目时分别验证辅助功能和录屏的跨进程拖放、开关与返回状态 |
| V06、N01、N02 | 开发包使用临时签名，重新打包可能要求再次授权 | 核对 macOS 隐私权限系统 TCC 的实际归属、重打包前后授权、真实撤权与恢复 |
| V02、N03 | 定位测试覆盖负坐标、窄屏和回退 | 多显示器实机切换、设置窗口跨屏跟随和显示器移除 |

## 维护规则

1. 迁移前查阅对应编号、封板入口、设计决策和未覆盖场景。迁移策略可选复用、复用改造、重建、重新设计、新增、待评估、决定废弃。只有用户明确确认后才记为决定废弃，并保留原因。
2. 功能、策略、状态或证据变化时同步更新对应行、总览和遗留问题。保留原编号，新增项使用新编号。可在仓库根目录运行 `rg '^\| [VN][0-9]+ (\|[^|]+){7}\|$' v2/MIGRATION.md | cut -d '|' -f 2,6` 核对编号与开发状态。
3. 开发状态使用未开始、进行中、部分完成、已完成或暂停。自动验证注明版本、命令、结果及模拟边界。V1 回归只证明 V1 行为。用户明确确认后才可把对应场景记为人工验收通过。
4. 保留已确认决策，变更时记录新决定及替代范围。获得提交授权后，将迁移记录和对应代码一起提交。提交、推送与发布分别遵循[仓库授权规则](../AGENTS.md)。

# Wick 协作入口

## V1 已封板，只开发 V2

- 以 `9e393d049f5ff3be81174ab618499679f6877e6c` 为 V1 封板基线。暂停 V1 的功能、修复、重构、适配和专项评测。可以只读查阅和运行已有回归。除非用户明确解除封板，否则不得修改 V1，历史工单和迁移需求不构成解封授权。
- 新功能、迁移实现、测试和脚本放在 `v2/`。已有 `test/wick-v2.test.ts` 可维护。V2 可以只读复用旧实现，差异在 V2 内适配。共享配置只允许为 V2 或仓库治理做必要调整，保留 V1 入口与行为。
- `npm run check:v1-freeze` 对比封板基线，检查已提交、已暂存、未暂存和未忽略的新文件。保护 `src/`、`native/`、`extensions/`、`build/`、`.pi/`、`test/`、`scripts/` 及 V1 专用构建与测试配置。仅豁免上述 V2 测试和封板检查脚本本身。
- 命中封板检查时先核对改动归属，保留他人工作。不得通过更新基线、扩大豁免、跳过检查或清空工作区来消除报错。

以当前代码、测试和实测确认行为。改动已有行为断言时，说明对应的需求变化或可复现缺陷。历史讨论不自动成为本次需求。简单问答直接回答。

## pstack 工作流

开发、排障、重构和审查用 `poteto-mode`，按当前宿主映射执行。先从仓库根目录运行 `node ~/.agents/skills/poteto-mode/scripts/check-playbooks.mjs`。安装位置不同时使用当前技能目录的同名脚本。校验失败时逐条报告失配，别猜上游步骤。没有安装 pstack 的环境仍遵守下方项目约定。

- **开发和修复**　按任务选原生 playbook，叠加 [Wick 开发](.agents/playbooks/wick-development.md)。只排查原因时走只读 Investigation。
- **GitHub 工单**　仅在用户指定工单或明确要求拟定、拆分工单时用 [Wick 工单流程](.agents/playbooks/wick-issues.md)。普通开发直接按当前请求进行。
- **审查与复审**　使用 [Wick 只读审查](.agents/playbooks/wick-review.md)。前置技能和子代理也只报告问题。区分自查、独立审阅与人工验收。

用户授权和项目红线适用于所有步骤及子代理。默认交付本地差异和验证证据。未经明确授权，跳过提交、变基、推送、开 PR、写工单、合并和发布，保留这些步骤中的检查与审阅。授权一个操作不自动授权后续操作。

## 核心文档

| 文档 | 何时查阅 |
| --- | --- |
| [README](README.md) | 安装、命令、环境变量与沙箱测试 |
| [DESIGN](DESIGN.md) | 全应用视觉方向、灵动岛位置与交互取舍 |
| [数据字典](docs/data-dictionary.md) | SQLite 表列、持久化 JSON、所有权与保留策略 |
| [验证与截图](.agents/skills/verify/) | UI/灵动岛/工作台行为变更、发版前的隔离 smoke 与证据 |

## 工程红线

- 身份归属与执行权限由主进程/Workbench 独占；所有宿主 IPC/桥接 `.strict()` 校验及 Renderer/`src/core/` 隔离由 `npm run check` 强制执行。
- **主交互边界**　灵动岛与桌面临时卡片承担交互、引导、审批与状态反馈，底层偏好归设置页。冷启动、Dock 激活、二次启动、托盘菜单和应用菜单只拉起灵动岛，工作台仅从灵动岛内打开。除非用户明确要求调整工作台，不向工作台新增功能、入口、顶栏状态条或交互提醒。
- **Wick 的隐私边界**　仅在用户授权的范围内获取和共享现场。不得持续录屏、全时监听、保存原始语音或强制唤醒设备。记忆和偏好不授予执行权限。不让第三方常驻后台读取隐私。禁止静默外发、付款下单、强制订阅、修改系统安全设置、逆向未授权语音接口或绕过废纸篓永久删除文件。
- 始终保留 `data/pi/settings.json`、`data/pi/auth.json`、模型配置与 `usage_records`；任务库清理或迁移只动任务表，不删用户配置与历史用量。
- 连接日常浏览器后，停止、取消、归档、删除或退出仅释放本应用自有资源与连接，绝不关闭用户的浏览器进程或已有标签页。
- 重大结构或安全面改动先征求确认（Ask first）：引入新的第三方运行时依赖、放宽 [src/electron/csp.mjs](src/electron/csp.mjs)，或执行 SQLite schema 迁移。
- 保留用户原有工作区与配置。未获明确授权不执行破坏性重置，不为隔离任务而暂存、隐藏或清理无关改动。
- 修改前检索全部调用者。命令与沙箱测试见 [README](README.md)。

## 验证与交付

- TDD 优先单跑受影响测试，涉及灵动岛或浏览器上下文时补跑对应 E2E；收尾按影响范围运行 `check` / `build` / `test`，严禁删减断言或放宽门槛。
- UI 或灵动岛变更使用仓库的 [verify](.agents/skills/verify/SKILL.md)，按[功能索引](.agents/skills/verify/features/README.md)跑隔离 smoke。把 `work/verify-evidence/<run-id>/` 与 stdout 摘要带到审查。模拟输入、真实运行和真人验收分别报告。
- macOS 上启动真实 Electron 窗口的测试与烟测须串行执行。
- 涉及 [Codex 重投](.agents/skills/codex-redelivery/SKILL.md)的不变量时，先核对模型覆盖路径和同步基线。实现变化时用 `maintain-formal-verification-skill` 核对差异，再用 `statechart` 验证。未同步的结果只证明模型本身。
- 审阅前完成适用检查。修复后复验原场景。交付时列明版本、范围、实际命令和结果、证据及未覆盖项。要求独立审阅时，注明审阅者和结论，缺失时标为待审。

## 协作约定

- **手动探索测试**　仅在用户明确调用时执行 [TEAR](.agents/skills/tear/SKILL.md)。实施、审查和交付不自动触发或等待探索测试。工单指定的 TEAR 命令与常规回归仍按要求运行。
- **并行 worktree**：新 worktree 复用依赖用 `cp -Rc node_modules <worktree>/node_modules`（APFS 克隆）；锁定文件变化时才重装。

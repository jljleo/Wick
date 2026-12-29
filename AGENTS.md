# Wick 协作入口

## V1 已封板，只开发 V2

- V1 封板基线为 `9e393d049f5ff3be81174ab618499679f6877e6c`。只读查阅或跑已有回归可以，除非用户明确解封，否则不得修改 V1（历史工单与迁移需求不构成解封授权）。
- 新功能、迁移实现、测试和脚本放在 `v2/`（可维护 `test/wick-v2.test.ts`，共享配置仅做必要调整并保留 V1 入口）。命中 `npm run check:v1-freeze` 时先核对改动归属并保留他人工作，不得改基线、扩豁免、跳过检查或清空工作区。
- 以当前代码、测试和实测确认行为。改动已有行为断言须说明需求变化或可复现缺陷。历史讨论不自动成为本次需求。简单问答直接回答。

## V2 迁移记录

- 迁移前先读 [V1 → V2 迁移记录](v2/MIGRATION.md) 核对编号、决策与遗留项（清单不自动授权迁移或废弃）。
- 功能、策略、状态或验证证据变化时同步更新，分开记录开发、自动验证与人工验收（注明版本、证据和未覆盖项），仅用户明确确认后标为人工验收通过，获准提交时随代码一起提交。

## pstack 工作流

任务路由遵循 pstack。使用 Wick playbook 前，从根目录运行 `node <poteto-mode目录>/scripts/check-playbooks.mjs`；校验失配逐条报告，不猜上游步骤。未装 pstack 时仍遵守本文件约定。

- **开发和修复**　选原生 playbook 并叠加 [Wick 开发](.agents/playbooks/wick-development.md)；纯排查走只读 Investigation。
- **GitHub 工单**　仅在用户指定工单或要求拟定/拆分工单时用 [Wick 工单流程](.agents/playbooks/wick-issues.md)。
- **审查与复审**　用 [Wick 只读审查](.agents/playbooks/wick-review.md)，前置技能和子代理也只报告问题；区分自查、独立审阅与人工验收。

用户授权和项目红线适用于全部步骤及子代理。默认只交付本地差异和验证证据；未经明确授权，跳过提交、变基、推送、开 PR、改工单、合并和发布（保留其中的检查与审阅）。授权一项不自动授权后续操作。

## 核心文档

| 文档 | 何时查阅 |
| --- | --- |
| [V2 说明](v2/README.md) / [根目录 README](README.md) | V2 架构、隔离回归、打包与 V1 参考命令 |
| [DESIGN](DESIGN.md) | 全应用视觉方向、灵动岛位置与 V2 交互/组件取舍 |
| [数据字典](docs/data-dictionary.md) | SQLite 表列、持久化 JSON、所有权与保留策略 |
| [验证与截图](.agents/skills/verify/SKILL.md) | UI/灵动岛/打包变更的隔离 smoke 与取证 |

## 工程红线

- **V2 界面组件**　改界面前读 [组件选用规则](DESIGN.md#v2-界面组件)。视觉用 shadcn/ui Vega（`base-vega`）、Neutral 中性色与 Wick 蓝；通用控件统一通过 `v2/renderer/ui/` 封装 Base UI（导入与原生控件边界由 `npm run check:ui` 强制检查）。
- **边界与契约**　身份归属与执行权限由主进程独占；跨层隔离、Pi SDK 一致性与 Zod `.strict()` 由 `npm run check` 强制检查。
- **主交互边界**　灵动岛与桌面临时卡片承担交互、引导、审批与状态反馈，底层偏好归设置页。冷启动、Dock、二次启动与菜单只拉起灵动岛；未明确要求时不向工作台新增功能、入口或状态条。
- **隐私与安全红线**　仅在用户授权范围内获取和共享现场。不得持续录屏、全时监听、保存原始语音或强制唤醒设备。记忆和偏好不授予执行权限，不让第三方常驻后台读取隐私。禁止静默外发、付款下单、强制订阅、修改系统安全设置、逆向未授权语音接口或绕过废纸篓永久删除文件。
- **数据与外部进程**　清理或迁移任务库只动任务表，保留用户配置、凭据与历史用量。若接入外部浏览器，停止/退出仅释放本应用自有连接，不关闭用户浏览器或已有标签页。
- **Ask first**　引入新的第三方运行时依赖、放宽内容安全策略（CSP）或执行 SQLite schema 迁移前，先征求用户确认。
- **工作区纪律**　保留用户原有工作区与配置，未获授权不做破坏性重置，不为隔离任务暂存、隐藏或清理无关改动。修改前检索全部调用者。

## V2 交互取舍

改界面前按 [操作与反馈](DESIGN.md#v2-操作与反馈)走一遍主流程和反悔路径。审阅新增常驻操作时，说明去掉它会让用户在哪一步遇到困难。

| 规则 | 核对入口 |
| --- | --- |
| 同一目的优先复用已有动作；编辑中普通操作与破坏性操作不换位 | [settings-ui.test.mjs](v2/test/settings-ui.test.mjs) · [settings-journey.mjs](v2/scripts/settings-journey.mjs) |
| 阅读以正文优先，按需操作须支持键盘且显隐不挤动内容 | [reading-journey.mjs](v2/scripts/reading-journey.mjs) · [home-journey.mjs](v2/scripts/home-journey.mjs) |

## 验证与交付

- TDD 优先单跑受影响测试，涉及灵动岛或窗口交互时补跑对应 E2E；收尾按影响范围跑 `check` / `build` / `test`，严禁删减断言或放宽门槛。
- UI 或灵动岛变更按 [verify](.agents/skills/verify/SKILL.md) 和 [功能索引](.agents/skills/verify/features/README.md) 跑隔离 smoke，携带 `work/verify-evidence/<run-id>/` 与 stdout 摘要进入审查，模拟输入、真实运行与真人验收分别报告。
- macOS 真实 Electron 窗口测试与烟测须串行执行。
- 审阅前完成适用检查，修复后复验原场景。交付列明版本、范围、实际命令与结果、证据、未覆盖项及独立审阅结论（缺失时标为待审）。

## 协作约定

- 改动状态转换、授权或异步资源归属时，检查并按需补充 `v2/test/*.tear.ts`（手动扩大探索仅在用户明确调用 `/tear` 时执行）。
- 并行 worktree 用 `cp -Rc node_modules <worktree>/node_modules`（APFS 克隆）复用依赖，锁文件变化时才重装。

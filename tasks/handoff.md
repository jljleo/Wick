# CodeLead 当前接手（2026-11-12）

> 本轮接续：用户授权修复上一轮五项审阅问题及删除指定 Vitest 探针缓存。执行入口为 [CHG-20261112-review-fixes](todo.md#chg-20261112-review-fixes五项审阅修复)，缺陷 BUG-0129～0131 已按技术证据关闭；基线仍为 main@f477ccd 加大量原有未提交修改。指定缓存已删除，最终自动检查、真实 Electron 与独立审阅见 [2026-11-12 验证](../docs/validation.md#2026-11-12-五项审阅修复当前工作区验证)。下方 2026-11-11 结果仅是历史背景，当前状态以该新快照为准。

> 本页只写当前工作区、授权、资源和下一步。稳定要求见 [REQ-029](../docs/requirements.md#req-029)，当前状态见 [todo](todo.md)，详细证据见 [validation](../docs/validation.md)，旧交接见 [历史档案](handoff-history-2026-11-09.md)。

## 当前方向

- 产品定位：**可监督的 Browser Agent 工作台**。
- 主路线：`创建任务 → Browser Agent 执行 → 用户监督与介入 → 完成或继续 → 归档/取消归档/删除`。
- 每个 Task 固定创建一个内置 Browser Agent Session；Task 没有项目、目录、Agent 模板或用户选择 Agent。
- Browser Agent 工具固定为 `browser_exec`、`submit_plan`、`request_user_input`、`load_skill`；没有 repository、shell 专用工具、直接文件 API 或自动委派。`browser_exec` 本身仍拥有完整 Python 的当前 OS 用户权限。
- 保留 `Task → Session → Run`、Task Space 单卡容器和按 Session 定向消息路径，为未来扩展保留身份基础；首版不实现多 Agent。
- 活动任务可以归档：先取消执行与待办、等待进程停止，成功后才写 `archivedAt`。
- 首版不实现项目/分组、Agent 管理、Manager、领域 Agent、委派、多 Agent 并发、Computer Use、实时浏览器预览或人工接管。

## 授权与数据

- 用户已批准 [首版规格](../docs/browser-task-first-spec.md)、[实施计划](plan.md) 和 [ADR-0008](../docs/adr/0008-supervised-browser-workbench.md)。
- 当前任务均为开发假数据；没有旧任务迁移义务。schema v8 不接受旧项目/模板库并保留原文件，开发库可确认后删除重建。
- 必须保留 `data/pi/settings.json`、`data/pi/auth.json`、模型、Thinking、供应商和认证状态。
- 不提交、不推送，除非用户另行明确授权。

## 工作区与实现

- 基线为 `main@f477ccd`，相对 `origin/main` 有 3 个本地提交；当前有大量未提交重构与文档修改。不要执行 `git reset`、`git clean` 或丢弃现有改动。
- schema v8 表：`workspace_tasks`、`task_participants`、`agents`、`agent_messages`、`agent_turns`、`agent_events`、`usage_records`。没有 `projects`、`agent_definitions`、`project_id`、旧 Manager/委派表。
- 当前真实能力：零项目建任务、固定 Browser Agent、消息/人工问答/方案、暂停/取消/介入、截图、用量、重命名、活动任务停止后归档、取消归档和删除。
- Browser 工作目录由 `AgentOpen.cwd` 指向 `data/browser-tasks/<sessionId>`；不再从旧 `agents/<id>/browser` 路径推导。
- 旧 React/Electron fixture 已替换为当前任务场景；本轮扩为 16 个场景，新增内联/详情读取恢复与完成后介入核对，并删除项目、模板、Agent 管理和重复领域场景。

## 正式文档

- [PRODUCT](../PRODUCT.md)、[DESIGN](../DESIGN.md)、[README](../README.md) 已收敛到 Browser Agent 首版。
- [requirements](../docs/requirements.md) 新增 REQ-029，并将项目/模板/Manager/委派/旧迁移标记为历史；REQ-023/027/028 明确为未来。
- [architecture](../docs/architecture.md)、[任务工作区规格](../docs/group-workspace-spec.md)、[数据字典](../docs/data-dictionary.md)、[Pi Browser 规格](../docs/pi-browser-runtime-spec.md) 已按 v8 与固定单 Agent 更新。
- `.impeccable/design.json` 已同步当前设计并通过 JSON 解析；正式文档链接以 [validation](../docs/validation.md) 的最近复核记录为准。

## 当前验证快照

- 五项修复后 `npm run check`、`npm run build`、`git diff --check` 通过；完整 UI 为 6 个文件 105/105，Node/Electron/Chromium 为 221/221，无失败、跳过、取消或 todo。
- 真实 Electron fixture：16 个场景 × 4 档窗口，加顶层用例 65/65；新增两项读取恢复与完成后介入核对，`rendererErrors=[]`，无整页横向溢出，主代理已查看受影响桌面/窄屏截图。
- 后端与界面独立审阅均未发现范围内需修正问题，分别复跑 4/4 与相关 UI 76/76；三项新缺陷已按实际证据关闭，四个死方法和指定探针缓存已清理。
- 详细命令、RED/GREEN、真实/替身边界及截图位置见 [2026-11-12 验证](../docs/validation.md#2026-11-12-五项审阅修复当前工作区验证)；2026-11-11 的 Browser Use 合成页验收等记录继续作为历史证据保留，不冒充本轮重跑。
- 人工验收仍待用户明确确认。VoiceOver、Windows、真实模型/账号完整业务链、发布签名/公证未覆盖。

## 下一步

1. 用户按 [人工验收](../docs/human-acceptance.md) 检查界面与主路线，给出明确通过或具体差异。
2. 用户指出问题时先复现，再做最小修复并重跑相称检查；不重跑已通过的完整套件，除非源码或测试再次变化。

人工验收目前为**待用户确认**。当前工作区未提交、未推送。

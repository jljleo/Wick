# Ticket 05 —「WALLA 眼中的我」工作台视图、双主题与端到端验证

Status: ready-for-agent
Blocked by: 04
Spec: [spec.md](../spec.md)

## Goal

在工作台落地透明可控的 **「WALLA 眼中的我」** 视图（遵循 [DESIGN.md](../../DESIGN.md) 深/浅双主题令牌与 `ui-quality` 规范），打通「对话口头纠正 ↔ 面板查看/编辑/撤回」双向同步，并补齐 UI 回归测试与双主题视觉验证。

## Owned files

- `src/renderer/store/app-store.ts`（修改：`Navigation` 增加 `'cognition'` 导航态及 4 个认知状态/动作绑定）
- `src/renderer/workbench/CognitionPanel.tsx`（新建：「WALLA 眼中的我」主视图）
- `src/renderer/workbench/TaskSidebar.tsx`（修改：左侧导航区新增「WALLA 眼中的我」入口）
- `src/renderer/workbench/WorkbenchView.tsx`（修改：按导航态渲染 `CognitionPanel`）
- `test/ui/cognition-panel.test.tsx`（新建：Vitest + Testing Library UI 回归测试）

## Inline Contracts

### 页面信息架构（「WALLA 眼中的我」，3 个清晰分区）

1. **你怎么理解我（`preferences`）**：
   - 每条卡片清晰展示：适用范围/条件标签（如 `汇报进展` / `全局` / `临时`）、偏好内容、来源徽标（**「你告诉我的」** vs **「我推测的」**）、可展开查看的原始出处引用；
   - 支持行内操作：**编辑内容/适用范围**（携带 `expectedVersion` 调用 `cognitionApplyAction('correct')`）、**移除/忘掉**（调用 `retract`，文案明确告知“已停止使用该偏好，原对话记录仍保留”，并提供独立的 L2 清理引导入口）；
   - 空态保持克制温暖，说明平时直接在灵动岛说一句即可记住，支持手动新增 1 条明确偏好。
2. **你还在替我留意什么（`attentions`）**：
   - 展示活跃 `AttentionItem`、截止时间与关联任务跳转；支持一键标记「已解决」或「取消关注」（绝不取消原 `Task`）。
3. **空闲整理（Dreamer）状态与控制**：
   - 展示最近一次整理状态/时间/摘要、开关（开启个人认知、开启空闲整理、插电限制、每日上限、可选轻量模型选择）与**「现在整理」**按钮（运行中显示禁用与进度，遇到 409 活跃任务提示清晰反馈）。

### 视觉与安全约束

- 严格复用现有 CSS 语义令牌与组件原语，不引入硬编码色值（`npm run check:ui` 必须通过）；
- Renderer 零文件系统/SQLite 接触，全部经 `window.goallead.cognition*` IPC 通道通信；
- 乐观锁冲突（409）时刷新最新快照并清晰提示用户“偏好已在对话中更新，已为你刷新最新内容”。

## Acceptance Criteria

- [x] **A05-1 (`src/renderer/workbench/TaskSidebar.tsx` & `WorkbenchView.tsx` & `app-store.ts`)**：工作台左侧导航可切入/切出「WALLA 眼中的我」，切入时自动拉取 `cognitionInspect()`，不影响正在进行的 `Home` 或 `Task` 会话草稿。
- [x] **A05-2 (`src/renderer/workbench/CognitionPanel.tsx` · 偏好展示与来源区分)**：准确区分「你告诉我的（`explicit`）」与「我推测的（`inferred`）」，可查看适用条件与出处；支持新增、编辑（带 `expectedVersion`）与撤回，撤回后提示准确区隔 L1 停止使用与原对话保留。
- [x] **A05-3 (`src/renderer/workbench/CognitionPanel.tsx` · 活跃关注与冲突提示)**：支持将活跃关注标为已解决/取消；当后端返回版本冲突错误时自动重拉最新快照并展示非破坏性提示。
- [x] **A05-4 (`src/renderer/workbench/CognitionPanel.tsx` · Dreamer 控制)**：支持修改认知/空闲整理设置并即时持久化；支持点击「现在整理」触发 `cognitionTriggerDream`，正确处理成功、无增量跳过与 409 忙碌态提示。
- [x] **A05-5 (`test/ui/cognition-panel.test.tsx`)**：覆盖空态、明确/推测渲染、编辑/撤回、版本冲突刷新、Dreamer 手动触发与 409 提示、设置切换；运行 `npx vitest run test/ui/cognition-panel.test.tsx` 全绿。
- [x] **A05-6（全仓阶段 A 验收门禁）**：`npm run check`、`npm run build`、`npx vitest run test/ui`、`npm test` 全部通过（0 skipped，严禁放宽任何断言或护栏）。

## Verification Evidence

| Item ID | Automated test / command | Result | Date |
| --- | --- | --- | --- |
| A05-1..A05-6 | `npx vitest run test/ui/cognition-panel.test.tsx` → 12/12；`npx vitest run test/ui` → 17 文件 324/324；`node --test test/electron-ipc-channels.test.ts` → IPC 清单 80/80；`npm run check`（含 `check:contracts`）、`npm run build` 通过；`npm test` → Vitest 324/324 + Node/Electron 646/646（0 skipped）；`npm run smoke:ui -- --preset cognition --theme both --size 960x640` → 通过，产出 `cognition-{dark,light}.png`、`cognition-inferred-{dark,light}.png`、`cognition-dreamer-{dark,light}.png` 与 `cognition-cleared-light.png`，清空推测后断言批量提示与空态，`consoleErrors`/`pageErrors` 为空（`work/verify-evidence/cognition-final-20261213-224130/`）。覆盖空态、明确/推测与出处、新增/编辑/撤回、版本冲突刷新、关注解决与任务跳转、Dreamer 手动触发与 409、设置即时持久化、侧栏切入/切出保留 Home 草稿、清空推测、50+ 长内容渲染、新任务草稿保留、scopeKey 编辑、清空失败提示、workspace 同步刷新与导航关闭、来源筛选与推测视图。 | 2026-12-13 |

## Comments

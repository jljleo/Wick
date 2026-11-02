# group-workspace 实施任务

依据最终确认的 [规格](../docs/group-workspace-spec.md) 与 [计划](plan.md)。每个任务先写失败测试，完成聚焦验证后再进入下一片。

## Task 1: 视觉与交互候选

**Acceptance criteria:**
- [x] 两候选同内容、同窗口比较，用户选择候选 A 左右分栏。
- [x] 用户确认行动痕迹、人工待办、暂停弹窗、复杂度分流和动态方案。

**Verification:** 隔离 Electron 已检查两档窗口与最终 14 种状态；无横向溢出和 renderer console 错误。产物在 `work/group-workspace-design/`。

**Dependencies:** None
**Files:** `DESIGN.md`、已忽略的 `work/group-workspace-design/`

## Task 2: 工作区读取契约（已完成）

**Description:** 由宿主提供有界群聊消息、任务清单与卡片状态，复用现有记录，不增加数据库表。

**Acceptance criteria:**
- [x] 消息按时间合并并带 TaskId/来源，旧 manager/taskGroups 不混入，历史有界。
- [x] 卡片状态来自 Agent/turn/event，Agent 汇报不等于独立验证，迟到事件不覆盖新执行。

**Verification:** `node --test test/group-workspace.test.ts test/workbench.test.ts test/agent-store.test.ts`

**Dependencies:** Task 1
**Files:** `src/agent-store.ts`、`src/workbench.ts`、`src/electron/contract.ts`、`test/group-workspace.test.ts`
**Scope:** M

## Task 3: 新任务路由与单实际执行任务（已完成）

**Description:** 实现新任务和后续执行路由，宿主限制一个实际执行任务，禁止同行协作绕过。

**Acceptance criteria:**
- [x] 新任务只创建一个 Agent/卡片，后续只进入当前 TaskId，不广播。
- [x] 实际执行中启动另一任务返回 409 且不建空卡；等待人工不占用执行名额。
- [x] 产品 Agent 不能创建或请求同行来增加 worker。

**Verification:** `node --test test/group-workspace.test.ts test/pi-session.test.ts`；对跨任务路由做一次变异。

**Dependencies:** Task 2
**Files:** `src/workbench.ts`、`src/pi-session.ts`、`src/electron/main.ts`、`test/group-workspace.test.ts`、`test/pi-session.test.ts`
**Scope:** M

## Task 4: 动态方案与人工请求契约（已完成）

**Description:** 用结构化 PlanId/revision 和 RequestId 定义初始方案、修订、人工请求及真实等待状态。

**Acceptance criteria:**
- [x] 直接开始与先规划均可表达；方案修订含版本、原因、变化与依据。
- [x] 确认、选择、输入请求均有严格身份，关键方案变化产生待确认状态。
- [x] 状态不从自然语言推断，旧方案不能放行新增关键动作。

**Verification:** `node --test test/group-workspace.test.ts test/pi-session.test.ts`

**Dependencies:** Task 3
**Files:** `src/domain.ts`、`src/agent-contract.ts`、`src/pi-session.ts`、`src/agent-protocol.ts`、`test/group-workspace.test.ts`
**Scope:** M

## Task 5: resident 与宿主请求响应（已完成）

**Description:** 打通 Agent 等待、用户响应、方案讨论、恢复与关闭，等待时不执行模型/浏览器。

**Acceptance criteria:**
- [x] 等待不占实际执行名额，响应只结算当前 RequestId/PlanId，重复或过期响应无效。
- [x] 关闭、取消、恢复不自动回答；再次求助复用原卡片。
- [x] 等待期间没有模型或浏览器推进，其他任务可执行。

**Verification:** `node --test test/group-workspace.test.ts test/pi-worker-runtime.test.js`

**Dependencies:** Task 4
**Files:** `src/resident-worker.ts`、`src/resident-process.ts`、`src/workbench.ts`、`src/agent-store.ts`、`test/group-workspace.test.ts`
**Scope:** M

## Task 6: 暂停介入与复杂度分流 IPC（已完成）

**Description:** 实现“暂停→小型对话框→单段输入”，由 Agent 判断简单直接调整或复杂方案讨论。

**Acceptance criteria:**
- [x] 实际停止后才允许发送介入；简单可逆调整直接恢复，复杂/敏感路线先讨论。
- [x] 敏感动作不能按简单跳过确认，旧方案/请求在状态变化后无效。
- [x] IPC 严格校验 TaskId/RequestId/PlanId，响应不广播、不自动重试。

**Verification:** `node --test test/group-workspace.test.ts test/electron-ipc.test.ts`

**Dependencies:** Task 5
**Files:** `src/workbench.ts`、`src/electron/main.ts`、`src/electron/preload.ts`、`src/electron/contract.ts`、`test/electron-ipc.test.ts`
**Scope:** M

## Checkpoint: 控制协议

- [x] 直接/规划开始、方案修订、人工等待、简单/复杂介入和过期身份测试通过。

## Task 7: 宿主截图归属与文件校验（已完成）

**Acceptance criteria:**
- [x] 仅读取当前项目/TaskId/事件已登记 PNG，跨任务和未登记引用被拒绝。
- [x] 绝对路径、`..`、符号链接逃逸、非 PNG、非文件和超过 10 MiB 被拒绝。

**Verification:** `node --test test/group-workspace.test.ts`；做一项路径变异。

**Dependencies:** Task 2
**Files:** `src/agent-store.ts`、`src/workbench.ts`、`test/group-workspace.test.ts`
**Scope:** M

## Task 8: 严格截图 IPC（已完成）

**Acceptance criteria:**
- [x] 非受信 frame、非法输入和未登记截图被拒绝。
- [x] renderer 只获得有界 PNG 数据，不获得绝对路径或任意文件能力。

**Verification:** `node --test test/electron-ipc.test.ts test/group-workspace.test.ts && npm run check`

**Dependencies:** Task 7
**Files:** `src/electron/main.ts`、`src/electron/preload.ts`、`src/electron/contract.ts`、`test/electron-ipc.test.ts`
**Scope:** M

## Task 9: 群聊与人工待办界面（已完成）

**Description:** 按候选 A 替换主界面，完成群聊新建、右侧待办/任务清单、草稿和首次执行披露。

**Acceptance criteria:**
- [x] 待办显示请求摘要并直达处理，等待任务优先，群聊只创建新任务。
- [x] 草稿按目标隔离，轮询不抢焦点/清空输入/强制滚动，失败保留输入。
- [x] 首次确认前不执行，披露完整 Python 权限和独立 Profile。

**Verification:** 新界面真实 Electron 两档场景 11/11、既有 renderer 61/61、完整回归 371/371。类型检查、构建和差异检查通过；独立 Agent 审阅通过，用户人工验收待完成。人工响应先用最小原生对话框接通，完整任务详情按 Task 10 推进。

**Dependencies:** Tasks 1、3、6
**Files:** `web/index.html`、`web/app.js`、`web/style.css`、`scripts/build.mjs`、`test/group-workspace-ui.test.js`
**Scope:** M

## Task 10: 卡片详情、方案与暂停对话框

**Description:** 实现紧凑卡片、左右分栏详情、行动痕迹、方案讨论和单一暂停介入弹窗。

**Acceptance criteria:**
- [x] 动态问答协议与呈现：根据当前任务由 Agent 提供问题及选项定义，支持推荐、竖排预设答案与末项其他输入、稍后处理及当前请求校验；受控 SDK/宿主/两档 Electron 验证通过。
- [ ] 用户对新版问答界面和持续澄清流程的人工验收。
- [x] 持续澄清：开放问答、选项、举例和核对可多轮混用，按最新回答收敛后给方案；不固定选择优先或总轮数。真实模型验证见 docs/validation.md。
- [ ] 正常状态只有暂停按钮，实际暂停后弹出小对话框；简单/复杂路径按真实状态呈现。
- [ ] 方案及修订可见，关键变化需确认，重试/介入不换卡。
- [ ] 弹窗焦点进入/返回和背景 inert 正确，关闭详情不取消任务。

**Verification:** `node --test test/group-workspace-ui.test.js test/group-workspace.test.ts && npm run check && npm run build`

**本轮问答片：** 聚焦45/45、两档 Electron15/15、完整382/382；类型、构建和差异检查通过，独立审阅通过。BUG-0030 长多行答案重启恢复已 RED→GREEN 并独立复核。其余 Task 10 项保持未完成。

**Dependencies:** Task 9
**Files:** `web/index.html`、`web/app.js`、`web/style.css`、`test/group-workspace-ui.test.js`
**Scope:** M

## Task 11: 静态截图与基础端到端闭环

**Acceptance criteria:**
- [ ] 截图来自对应事件且有缓存/错误空态，不影响请求、介入或取消。
- [ ] 受控 Pi 与真实合成网页完成规划/执行/人工处理/介入闭环，同任务保留浏览器状态。

**Verification:** `node --test test/group-workspace-integration.test.ts test/group-workspace-ui.test.js test/electron-ipc.test.ts`

**Dependencies:** Tasks 8、10
**Files:** `web/app.js`、`web/style.css`、`test/group-workspace-ui.test.js`、`test/group-workspace-integration.test.ts`
**Scope:** M

## Checkpoint: 产品基础闭环

- [ ] 规划、执行、待办、介入、行动痕迹和静态截图通过；类型、构建与相关旧回归通过。

## Task 12: CDP 只读预览技术关卡

**Acceptance criteria:**
- [ ] 同一 headless Chromium 页面变化可由 screencast 读取，不新开页面或导航。
- [ ] 帧率、尺寸、单帧、ack 和队列有界，目标切换与关闭明确。
- [ ] 无 `Input.dispatch*`、DOM 执行或 renderer 可控 CDP 参数。

**Verification:** `node --test test/browser-preview.test.ts`；真实 Chromium 通过后解锁 Tasks 13–15。

**Dependencies:** None（接入依赖 Task 11）
**Files:** `src/browser-preview.ts`、`src/worker-local.ts`、`src/worker-runtime.ts`、`src/pi-session.ts`、`test/browser-preview.test.ts`
**Scope:** M

## Task 13: resident 瞬态预览协议

**Acceptance criteria:**
- [ ] 订阅/帧严格绑定 Agent 与订阅身份，旧 turn 不吞掉合法预览，也不串 Agent。
- [ ] 重复订阅、退订、关闭与异常清理对应资源，不写 SQLite。
- [ ] 不传 CDP URL、目标 ID、路径或浏览器输入。

**Verification:** `node --test test/browser-preview.test.ts test/pi-worker-runtime.test.js && npm run check`

**Dependencies:** Task 12
**Files:** `src/agent-protocol.ts`、`src/resident-worker.ts`、`src/resident-process.ts`、`src/agent-contract.ts`、`test/browser-preview.test.ts`
**Scope:** M

## Task 14: 主进程单预览订阅

**Acceptance criteria:**
- [ ] 全应用只有当前任务一条订阅，新订阅先停旧订阅。
- [ ] 非受信 frame、跨任务、非法订阅和跨任务帧被拒绝。
- [ ] preload 只暴露画面/状态与订阅，不暴露 CDP 或输入。

**Verification:** `node --test test/browser-preview.test.ts test/electron-ipc.test.ts && npm run check`

**Dependencies:** Task 13
**Files:** `src/workbench.ts`、`src/electron/main.ts`、`src/electron/preload.ts`、`src/electron/contract.ts`、`test/browser-preview.test.ts`
**Scope:** M

## Task 15: 卡片实时预览与生命周期

**Acceptance criteria:**
- [ ] 打开详情才订阅，切换/离开/隐藏/关闭停止推流。
- [ ] 预览失败不影响任务、截图、人工请求或介入，不用静态图冒充实时。
- [ ] 后台不弹系统浏览器、不抢焦点，无输入入口。

**Verification:** `node --test test/group-workspace-ui.test.js test/browser-preview.test.ts test/group-workspace-integration.test.ts`

**Dependencies:** Tasks 10、14
**Files:** `web/index.html`、`web/app.js`、`web/style.css`、`test/group-workspace-ui.test.js`、`test/group-workspace-integration.test.ts`
**Scope:** M

## Checkpoint: 预览闭环

- [ ] 真实页面变化进入正确卡片，跨任务/过期帧和全部清理路径通过。

## Task 16: 端到端与界面质量复核

**Acceptance criteria:**
- [ ] 两档窗口覆盖规划、运行、等待、简单/复杂介入、方案修订、截图、预览、失败和长文本。
- [ ] 弹窗焦点、草稿、隐藏停流、应用退出清理和后台无感经过真实 Electron 检查。
- [ ] 预览/截图失败、忙碌、过期身份不破坏其他任务。

**Verification:** 聚焦测试 + 隔离 `GOALLEAD_USER_DATA_DIR` 真实 Electron 两档检查；未覆盖项明确记录。

**Dependencies:** Tasks 11、15
**Files:** 规格内缺陷与相关测试，单次不超过 5 个文件
**Scope:** M

## Task 17: 文档、全量检查与人工验收交付

**Acceptance criteria:**
- [ ] 文档只声明实际能力，明确动态方案、只读预览、资源消耗和未覆盖范围。
- [ ] 全量测试、类型、构建和差异检查通过，缺陷按台账处理，独立审阅如实记录。
- [ ] 提供人工验收步骤，分别报告自动检查、Agent 审阅和人工验收。

**Verification:** `npm test && npm run check && npm run build && git diff --check`；用户明确反馈前保持待验收。

**Dependencies:** Task 16
**Files:** `README.md`、`docs/architecture.md`、`DESIGN.md`、`docs/validation.md`、`docs/human-acceptance.md`
**Scope:** M

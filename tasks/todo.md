# pi-browser-runtime 实施任务

## Task 1: 工具与事件失败回归

**Description:** 用受控 worker 定义 `browser_exec` 参数、宿主 ExecutionId、结构化结果、取消和 started/finished 事件。

**Acceptance criteria:**
- [x] 额外身份/路径字段被拒绝，合法调用保留有界结果与截图引用。
- [x] 取消只指向当前 ExecutionId，事件使用相同身份。

**Verification:** `node --test test/pi-browser-runtime.test.ts`：4/4 通过。

**Dependencies:** None

**Files:** `test/pi-browser-runtime.test.ts`

## Task 2: 工具与事件适配

**Description:** 实现 `src/pi-browser.ts`，向后兼容扩展现有 `AgentEvent`。

**Acceptance criteria:**
- [x] 工具 JSON 与 outcome 映射正确，事件不包含完整 stdout/stderr。
- [x] resident 和 stored event schema 保留合法 browser 元数据并拒绝非法值。

**Verification:** Task 1 测试转绿；`npm run check` 通过。

**Dependencies:** Task 1

**Files:** `src/pi-browser.ts`、`src/domain.ts`、`src/worker-runtime.ts`

## Task 3: 驻留 Pi 生命周期接线

**Description:** 注册工具、绑定当前 turn 事件、创建并关闭 Agent 专属 worker。

**Acceptance criteria:**
- [x] `fauxProvider` 工具回放后上下文包含真实结果，无重复通用开始事件。
- [x] 取消和 close 清理由工具与 worker 契约保证，事件观察者绑定当前 turn；后续真实集成继续覆盖 session。

**Verification:** `node --test test/pi-browser-runtime.test.ts test/pi-session.test.ts`：13/13 通过。

**Dependencies:** Task 2

**Files:** `src/pi-session.ts`、`test/pi-browser-runtime.test.ts`

## Task 4: 宿主配置与 IPC 验证

**Description:** 从 Electron 组合根提供固定 Browser Use 安装位置，验证现有 resident/SQLite/IPC 通道。

**Acceptance criteria:**
- [x] 工作目录按 Agent 隔离，renderer 和模型不能配置安装位置。
- [x] browser 事件经现有事件读取返回，旧 IPC 行为不回归。

**Verification:** Pi/PiHost/IPC 联合测试 24/24 通过；`npm run check` 与 `npm run build` 通过。

**Dependencies:** Task 3

**Files:** `src/agent-contract.ts`、`src/pi-host.ts`、`src/electron/main.ts`、`test/electron-ipc.test.ts`

## Task 5: 真实本地 Pi 集成

**Description:** 受控 Pi 工具回放驱动真实 Browser Use CLI，在合成网页执行并返回截图。

**Acceptance criteria:**
- [x] 工具结果和 started/finished 事件来自同一 ExecutionId，截图在工作区内。
- [x] close 清理测试资源，不使用真实模型、账号、Chrome Profile 或外部网站。

**Verification:** `node --test test/pi-browser-runtime-integration.test.ts`：真实本地集成通过，daemon PID 退出断言通过。

**Dependencies:** Task 4

**Files:** `test/pi-browser-runtime-integration.test.ts`

## Task 6: 文档与完整验收

**Description:** 更新实际完成状态和验证记录，审查 diff 并完成全量检查。

**Acceptance criteria:**
- [x] 文档不宣称群聊、卡片、Docker 或并行 worker 已完成。
- [x] 全量测试、类型检查、构建、差异和文档链接检查通过，新发现缺陷按规范登记。

**Verification:** `npm test` 338/338、`npm run check`、`npm run build`、`git diff --check` 通过；取消身份变异被回归捕获。

**Dependencies:** Task 5

**Files:** `README.md`、`docs/architecture.md`、`docs/validation.md`、`tasks/plan.md`、`tasks/todo.md`

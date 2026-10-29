# 本地 worker-runtime 实施任务

## Task 1: 建立 worker 契约与生命周期

**Description:** 定义 WorkerId/ExecutionId、执行输入与统一结果，使用注入的 fake 执行器验证单 worker 串行、取消、关闭和迟到结果。

**Acceptance criteria:**
- [x] 非法输入、busy、关闭后执行和执行器异常均返回明确结果。
- [x] 取消与关闭语义分离，重复操作安全，旧 ExecutionId 不污染后续执行。

**Verification:** `node --test test/worker-runtime.test.ts`：5/5 通过；`npm run check` 通过。

**Dependencies:** None

**Files:** `src/worker-runtime.ts`、`test/worker-runtime.test.ts`

## Task 2: 实现本地受控进程适配

**Description:** 用 fake CLI 实现本地进程组执行、stdin 代码传递、输出上限、超时清理、session 和工作目录隔离。

**Acceptance criteria:**
- [x] 非零退出、超时、取消和输出截断映射为统一结果，代码不经过 shell 拼接。
- [x] 超时清理整个测试进程组，不终止无关进程，截图引用不能逃逸工作目录。

**Verification:** `node --test test/worker-runtime.test.ts`：8/8 通过；`npm run check` 通过。

**Dependencies:** Task 1

**Files:** `src/worker-local.ts`、`test/worker-runtime.test.ts`、`test/fixtures/fake-browser-cli.mjs`

## Task 3: 打通真实本地 Browser Use CLI 与 Chromium

**Description:** 固定 uv/Python/Browser Use 依赖，实现隔离 Chromium launcher，通过真实 CLI 在合成网页执行完整 Python 并返回截图。

**Acceptance criteria:**
- [x] 真实本地模式完成读取、点击、输入和截图；session 保留浏览器状态但 Python 变量不保留。
- [x] 不连接真实 Chrome/Profile，不访问外部网站，依赖缺失时只给出可操作错误。

**Verification:** `node --test test/worker-runtime-integration.test.ts`：真实本地集成通过；`npm run check` 通过。

**Dependencies:** Task 2

**Files:** `workers/browser/pyproject.toml`、`workers/browser/uv.lock`、`workers/browser/launcher.py`、`src/worker-local.ts`、`test/worker-runtime-integration.test.ts`

## Checkpoint: 本地闭环

- [x] `node --test test/worker-runtime.test.ts test/worker-runtime-integration.test.ts && npm run check && npm run build` 通过。
- [x] 真实本地执行和清理已验证，未执行项明确记录。

## Task 4: 删除旧 Goal 契约与暂停的验证器草案

**Description:** 删除已无生产调用的 GoalSpec 契约、测试及不再实施的 Goal/Verifier/旧任务切片规格。

**Acceptance criteria:**
- [x] 旧 goal-contract 及其专属测试、GoalSpec/Verifier 草案不再作为项目文件保留。
- [x] 剩余源码无引用断裂，现有 Pi 与持久化行为不变。

**Verification:** `npm test`：329/329 通过；`npm run check` 通过。

**Dependencies:** Task 3

**Files:** `src/goal-contract.ts`、`test/goal-contract.test.ts`、`docs/goal-contract-spec.md`、`docs/verifier-contract-spec.md`、`docs/slice-b-spec.md`

## Task 5: 重写产品、架构与词汇入口

**Description:** 将 README、产品范围、目标架构和词汇改为个人 Browser Use 控制台、群聊与 worker 模型，明确 MVP 与未来边界。

**Acceptance criteria:**
- [ ] 不再出现把 Goal-Driven/Verifier 当作当前方向的入口叙述。
- [ ] 文档只声明 worker-runtime 已实际完成的能力，后续 Pi 与群聊仍标为待实施。

**Verification:** `rg -n 'GoalSpec|Candidate|Verifier|目标驱动' README.md docs GLOSSARY.md`，人工核对引用与实现状态。

**Dependencies:** Task 4

**Files:** `README.md`、`docs/product.md`、`docs/architecture.md`、`GLOSSARY.md`

## Task 6: 重置设计、缺陷与验证记录

**Description:** 用群聊 IM + 卡片工作展示更新设计入口和前端规范，重置旧缺陷台账及验证记录但保留缺陷维护规范。

**Acceptance criteria:**
- [ ] 设计文档不再要求 GoalSpec、候选谱系或验证搜索界面，保留可复用的交互与可访问性规则。
- [ ] 验证记录只包含本次实际检查，旧 Bug 不冒充新 worker 的已知问题或验证证据。

**Verification:** 人工核对四份文档与 `npm test` 实际结果。

**Dependencies:** Task 5

**Files:** `DESIGN.md`、`docs/frontend-guidelines.md`、`docs/bugs.md`、`docs/validation.md`

## Task 7: 删除剩余旧规划与评审文档

**Description:** 删除旧目标工作区、Agent 搜索运行时、供应商修复计划和旧方向 ADR，核对全仓链接。

**Acceptance criteria:**
- [ ] 旧规划与评审文件不再残留，现存文档无指向这些文件的死链接。
- [ ] 最终完整检查通过，工作区只包含新方向实施与必要基础设施。

**Verification:** `npm test && npm run check && npm run build && git diff --check`，并执行文档链接与差异核对。

**Dependencies:** Task 6

**Files:** `docs/goal-workspace-spec.md`、`docs/agent-runtime.md`、`docs/provider-page-repair-plan.md`、`docs/decisions/0001-goal-driven-verifiable-runtime.md`

## Checkpoint: 完成

- [ ] 所有任务与检查点完成，真实验证范围和本地执行风险已记录。
- [ ] 审查最终 diff 后提交；不提交临时浏览器 Profile、工作目录、截图或本机凭证。

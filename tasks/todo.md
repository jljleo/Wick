# goal-contract 实施任务

## Task 1: 结构边界与首次确认

**Description:** 新增真实导出契约，校验显式确认命令和草稿，在合法领域校验后形成版本 1；拒绝无效输入、缺少校验器、领域冲突和校验器异常。

**Acceptance criteria:**
- [x] 缺少字段、未知字段、空意图、非法预算/附件和 confirmed:true 不产生 GoalSpec。
- [x] 合法草稿仅在显式确认命令和有效领域校验后形成版本 1。
- [x] 正常领域问题与校验器异常使用不同结果。

**Verification:** `node --test --test-name-pattern='边界|确认命令|领域校验' test/goal-contract.test.ts`

**Dependencies:** None

**Files:** `src/goal-contract.ts`、`test/goal-contract.test.ts`

## Task 2: 内容身份与版本派生

**Description:** 实现规范化 JSON 和 SHA-256，完成重复确认、版本递增、过期基准和不同 Goal 冲突。

**Acceptance criteria:**
- [x] 对象键顺序不影响哈希，数组顺序和所有锁定内容类别影响哈希。
- [x] 重复内容返回未改变前一版本，实质改变产生 n+1，过期基准/不同 Goal 拒绝。
- [x] GoalId、版本和确认时间不进入 goalHash；固定文本匹配固定摘要。

**Verification:** `node --test --test-name-pattern='哈希|版本|基准' test/goal-contract.test.ts`

**Dependencies:** Task 1

**Files:** `src/goal-contract.ts`、`test/goal-contract.test.ts`

## Task 3: 不可变性与交付复核

**Description:** 保证输入输出引用隔离和嵌套运行时冻结，更新规格状态与验证记录，执行变异和完整检查。

**Acceptance criteria:**
- [x] 修改原草稿、嵌套领域输入、附件或预算不影响快照，直接修改输出失败。
- [x] 结果不包含候选通过/挑战状态，不触发进程、网络、模型或文件读取。
- [x] 至少一个拒绝条件变异被测试捕获；完整测试、类型检查、构建和差异检查通过。

**Verification:** `node --test test/goal-contract.test.ts && npm test && npm run check && npm run build && git diff --check`

**Dependencies:** Task 2

**Files:** `src/goal-contract.ts`、`test/goal-contract.test.ts`、`docs/goal-contract-spec.md`、`docs/validation.md`、`tasks/plan.md`、`tasks/todo.md`

# CodeLead 当前任务状态

> **唯一现行交付状态源。** 接手先看 [handoff](handoff.md)，稳定需求见 [REQ-029](../docs/requirements.md#req-029)，技术计划见 [Browser Agent 首版实施计划](plan.md)，运行证据见 [validation](../docs/validation.md)。2026-11-09 以前的旧任务保存在 [历史档案](todo-history-2026-11-09.md)，不再作为当前执行清单。

## CHG-20261111-browser-task-first：可监督 Browser Agent 工作台

- [x] 固定产品方向：无项目、单一内置 Browser Agent、完整任务管理；主路线为创建 → 执行 → 监督/介入 → 完成或继续 → 归档/取消归档/删除。
- [x] 用户批准 [Browser Agent 首版规格](../docs/browser-task-first-spec.md)、[实施计划](plan.md) 与 [ADR-0008](../docs/adr/0008-supervised-browser-workbench.md)。
- [x] A：删除项目、Agent Definition、Manager/Research/Review、添加 Agent 和自动委派运行时；建立 schema v8、固定 Browser Agent 工具、`Task → Session → Run` 身份及无迁移开发库。
- [x] A：实现创建、发送、暂停、取消、介入、人工问答、方案确认、重命名、停止后归档、取消归档、确认删除、截图和用量主链。
- [x] B：Renderer 去掉项目选择/筛选、Agent 管理和模板入口；新增当前/活跃/历史/已归档任务导航与完整生命周期详情；保留单 Agent 卡片、聚焦、待办、草稿和四档响应式布局。
- [x] C：用量只按 Task/Browser Agent/供应商/模型归因；删除旧项目/模板/委派页面、IPC、fixture 和测试。
- [x] C：React/Electron fixture 改为 13 个当前场景 × 4 档窗口：加载、工作区、导航、Tab/草稿、新建任务、未知创建结果、创建成功、人工待办、截图/完整记录、活动归档/取消归档/删除、空态、读取错误、用量/设置。
- [x] C：同步 PRODUCT、DESIGN、requirements、ADR、architecture、任务协议、数据字典、Pi runtime、README、人工验收与任务计划；数据字典按实际 schema v8 重写。
- [x] D：在同一最终源码快照完成 `npm run check`、`npm run build`、`npm test`（Vitest 6 个文件 95/95，Node/Electron/Chromium 205/205，无失败/跳过/取消/todo）、真实 Electron fixture 53/53、`npm run accept:browser -- --auto`、`git diff --check` 与 52 个文件/559 个链接检查；Browser 报告为 `work/browser-acceptance/run-qK7njs/report.md`，详见 [当前验证快照](../docs/validation.md#2026-11-11-browser-agent-首版当前工作区验证快照)。
- [x] D：完成干净上下文独立只读审阅；Dirac 未发现 P0/P1 并补出 BUG-0128 与三段测试证据缺口，主代理按 TDD 闭环；Tesla 最终复审确认核心修复与 BUG-0128 完整，无 P0～P2。
- [ ] D：准备最终人工验收步骤并等待用户明确反馈。自动检查、真实 Electron fixture 和独立审阅都不能代替人工验收。

## CHG-20261112-review-fixes：五项审阅修复

- 范围/授权：用户要求修复上一轮全部五项并清理指定 Vitest 缓存；沿 REQ-029 既有语义修 Bug，不新增产品能力，不提交、不推送。
- 影响与方案：停止后归档/删除/退出直接进入已有有界进程关闭路径，保留失败时身份与任务锁释放；界面重试和真实轮询恢复当前读取代次，未知介入事务独立提供核对入口；恢复 PID 安全服务测试并删除无调用者的旧方法。缺陷状态见 [BUG-0129](../docs/bugs.md#bug-0129)、[BUG-0130](../docs/bugs.md#bug-0130)、[BUG-0131](../docs/bugs.md#bug-0131)。
- [x] 修复进程关闭、两处界面恢复、补恢复门禁测试、清理四个死方法及指定缓存。
- [x] 当前快照完成聚焦 RED/GREEN、类型/构建、完整 UI 105/105、Node/Electron/Chromium 221/221、真实 Electron 65/65 和后端/界面独立审阅；证据见 [2026-11-12 验证](../docs/validation.md#2026-11-12-五项审阅修复当前工作区验证)，人工验收保持待用户。

## 当前已知边界

- 首版没有项目/任务分组、Agent 模板、领域 Agent、Manager、自动委派、多 Agent 并发、Computer Use、实时浏览器预览或人工浏览器接管。
- Task Space 继续按 Participant/Session 渲染卡片并保留定向消息路径，但当前构造只允许一张 Browser Agent 卡片；不能把容器或历史原型说成多 Agent 已实现。
- Browser Use Python 拥有当前 OS 用户权限，不是沙箱；真实账号、敏感提交、私有网络，以及附加文件访问范围或系统级隔离承诺仍须单独设计和授权。
- schema v8 不迁移旧项目/模板库。当前开发数据可重建；模型、Thinking、供应商和认证独立保留。
- 真实模型完整业务链、VoiceOver、Windows、公网发布、打包签名/公证及用户人工验收没有由本任务自动获得。

## 历史完成记录

2026-11-09 至 2026-11-11 的任务空间导航、shadcn/ui 迁移、视觉验证、六项 BUG 修复及旧多 Agent/项目方向的历史证据继续保留在 [validation](../docs/validation.md)、[历史任务档案](todo-history-2026-11-09.md)、ADR 与 Git 历史中。它们不再定义 schema v8 或当前通过条件。

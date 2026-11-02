# GoalLead能力地图

状态：执行中。2026-11-02用户选择首页A并授权[整体重构](workspace-refactor.md)。2026-10-29批准的本地browser-worker与Pi浏览器执行边界继续有效；此次新增的工作区能力按R1–R8实施，不追认为既有完成能力。产品唯一入口为[PRODUCT](../PRODUCT.md)。

| 模块 | 职责 | 依赖与状态 |
| --- | --- | --- |
| worker-runtime | WorkerId/ExecutionId、执行/取消/关闭、明确outcome与有界结果；本地完整Python、独立Profile与依赖检查。 | 已有基础，保持单worker串行和安全契约。 |
| pi-browser-runtime | Pi的browser_exec、取消映射、开始/结束事件与截图相对引用。 | worker-runtime；已有基础，绑定当前参与会话。 |
| task-workspace | Task、参与会话、请求/方案、迁移、真实状态与严格路由。 | 既有存储/Pi；R1/R2/R4扩展。 |
| agent-configuration | 通用/Manager/领域配置、职责/模型/固定工具/skills及参与快照。 | R1；装配R3，管理页R6。 |
| task-collaboration | 按需Manager、受控串行领域委派、父子等待/恢复/取消。 | R2/R3；R4，不开放跨任务广播。 |
| home-and-task-ui | 首页A跨项目待办优先，独立任务页和每任务群聊，问答/方案/介入/静态截图。 | R2/R4；R5，原动态问答有效能力保留。 |
| usage | SDKentry去重、失败取消结算、任务/项目/配置/模型归因及真实筛选。 | R1/R3；R6，不当供应商账单。 |
| browser-preview | 同一Chromium只读瞬态帧、单订阅、隐藏停流。 | 后续Task12–15，未完成，本轮不实施。 |

实施依赖与唯一勾选源见[plan](../tasks/plan.md)和[todo](../tasks/todo.md)，不在本地图复制完成清单。

## 继续有效的边界

- Pi负责推理，Browser Use CLI只负责浏览器控制，不增加第二套Browser Use Agent。
- 本地完整Python有当前OS用户权限；固定宿主进程配置、独立Profile与最小环境不构成沙箱。
- 全局一个实际执行任务、任务内串行委派；上下文/请求/截图/结果按任务及参与会话隔离。
- skills有限目录、按ID装配，不新增在线安装、工具权限或任意路径入口。
- 状态和用量来自真实宿主/SDK记录；Agent汇报不等于独立验证，截图不冒充实时。
- 不删用户历史来表示迁移完成；保持模型认证、恢复门禁、取消/超时和真实等待。

## 验证顺序

先迁移与身份隔离，再任务创建/继续和严格IPC，随后装配/用量、串行协作、真实截图与两档Electron界面；最后集成、独立审阅与人工交付。旧浏览器执行链已获人工验收的范围保留于[验证历史](validation.md)，不扩大为新工作区通过。

## 本轮范围外

Computer Use、手机/任意桌面控制、Docker、通用worker/插件市场、多人/云端/远程调度、定时任务、任务间并行、默认真实账号/Profile接管、实时预览输入与独立验证器。后续增加这些能力须单独规格与验收。

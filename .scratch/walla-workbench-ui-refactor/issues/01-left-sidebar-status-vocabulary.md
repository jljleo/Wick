# 01: 左栏导航与 Task 状态词典

**What to build:** 用户从左侧固定入口进入常驻对话，在下方搜索、分组和切换 Task；新建 Task 不再抢占实心琥珀主按钮。侧栏、详情和 Quick Look 使用相同的基础状态文案，左栏调宽方向符合桌面习惯。

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 仅拥有 WorkbenchView、TaskSidebar、共享 Task 状态元数据及其 TaskCard 兼容导出、Workbench UI 测试。不得修改 IPC、store、宿主、存储、PermanentChatView 的流结构或 TaskDetail/QuickLook 的调用行为。

**Canonical contracts (when shared across tickets):** TaskSummary.status 的现有八态保持不变；共享 TASK_STATUS_META 使用「待命 / 执行中 / 等待处理 / 已暂停 / 已完成 / 失败 / 已停止 / 已中断」。浏览器结果待核对统一显示「待核对浏览器结果」。现有 onSelectTask(null) 是返回常驻对话的唯一导航契约。

- [ ] TaskSidebar 在主工作区之前渲染，使用右边框；拖拽右边缘向右增加宽度，并保持 240–360px 边界。
- [ ] 「常驻对话」固定在新建、搜索和分组列表之外；点击后清除已选 Task 且不调用 createTask/sendTaskMessage。
- [ ] 常驻对话、新建 Task 草稿和已选 Task 的选中态互斥，选中状态具有可访问标记。
- [ ] 「新建任务」使用 secondary；活跃/归档、搜索、方向键、重命名、归档与删除行为保持原样。
- [ ] 侧栏不再显示每行模型名，分组间距为 20–24px；运行中和失败等状态与详情使用同一词典。
- [ ] 960×640 深浅主题无横向溢出、遮挡或截断；真实 Electron 无 console/page error。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset workbench --theme both --size 960x640`.

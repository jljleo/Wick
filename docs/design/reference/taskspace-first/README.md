# CodeLead · Task Space First（方案 B）交互原型

> **当前导航方向的视觉补充参考。** 方案 B 已由 [ADR-0007](../../../adr/0007-task-space-first-navigation.md) 接受：不设独立「全部工作」页，左侧任务导航直接切换 Task Space。本目录与 [统一任务空间视觉参考](../unified-task-space/README.md) 配合使用；本原型仍是合成演示，不代表实现或人工验收。

**状态：导航结构参考已采用；桌面、窄屏与空状态 PNG 用于对照布局，不表示 UI 已获验收。**

## 文件清单

| 文件 | 说明 |
| --- | --- |
| [codelead-taskspace-first-prototype.html](codelead-taskspace-first-prototype.html) | 自包含 HTML/CSS/JS，直接打开即可点击体验 |
| [codelead-taskspace-first-desktop.png](codelead-taskspace-first-desktop.png) | 桌面方案 B，1510×940 |
| [codelead-taskspace-first-medium.png](codelead-taskspace-first-medium.png) | 中等窗口，1024×720 |
| [codelead-taskspace-first-mobile.png](codelead-taskspace-first-mobile.png) | 手机宽度，390×844，默认突出 Agent 卡片 |
| [codelead-taskspace-first-mobile-nav.png](codelead-taskspace-first-mobile-nav.png) | 手机宽度下展开任务索引 |
| [codelead-taskspace-first-empty.png](codelead-taskspace-first-empty.png) | 清空演示任务后的空状态 |

## 相对旧原型的设计变化

- **取消独立「全部工作」页面**。应用启动直接恢复上次打开的任务空间（任务已失效时展示有效任务或空状态），左侧是常驻任务搜索、项目/状态筛选、活跃和已完成任务入口。
- 继续保留浅色导航、紫色主操作、中央点阵 Agent 卡片、右侧 Task Coordinator/对话/待办/成果/Composer。
- Agent 模板保留独立入口；设置保持次级入口，内含“预览无任务空状态”和“重置演示数据”按钮。
- 新建任务保留项目、模型、Thinking、自然语言、确认并创建。新任务直接进入 Task Space，不经过汇总页。
- 卡片支持演示拖动排序、尺寸、放大、模拟暂停及审批；宽窗口能同时看到多个卡片，窄窗口通过任务导航抽屉切换 Task。
- **所有卡片、网页和 Agent 运行状态均为合成数据**。没有连接真实 Browser Session、Pi Agent、SQLite、CDP、IPC 或执行权限。不能把模拟浏览器预览迁入生产代码冒充真实实时画面，也不能把模拟人工接管当作已实现能力。

## 当前使用方式

1. **先实际打开本 HTML**，体验任务筛选、任务切换、新建确认、卡片/对话、审批、Agent 聚焦、窄屏抽屉、空状态，再看 PNG。不要恢复旧原型中独立「全部工作」页面。
2. 新信息架构：`左侧任务导航 → TaskSpacePage(taskId)`。右侧固定任务协调面板，Agent 卡片映射同 Task 的真实参与实例。任务数据和执行权由现有宿主协议负责。
3. 与 [DESIGN](../../../../DESIGN.md)、[稳定需求](../../../requirements.md#req-026)、[工作区协议](../../../group-workspace-spec.md) 和 [ADR-0007](../../../adr/0007-task-space-first-navigation.md) 对照；不应再保留“全部工作 → Task Space”作为当前导航规范。
4. 在真实 Electron 构造同 Task 至少三个不同 Agent 参与者的可信 Fixture，对比 1500×960、1024×720 和 390×844，核查任务筛选、历史访问、导航恢复、空状态、卡片密度、Composer、审批、Tab/焦点与滚动。
5. **恢复上次选中任务只恢复导航，不恢复执行**。不改写 Pi/Browser Runtime、SQLite/IPC、安全审批或已有会话，不删除真实任务与历史。保持新任务创建与首次授权。
6. 本原型的视觉风格是设计输入，不是测试通过证据；当前进度以 `tasks/todo.md`，真实验收以 `docs/validation.md` 为准。

## 复现截图

在隔离浏览器上下文中打开 HTML，使用 1510×940、1024×720、390×844 三种窗口；390×844 下点击顶部“任务”可以查看侧栏展开效果。通过“设置 → 预览无任务空状态”查看空状态，通过“重置演示数据”恢复。浏览器本地可能存储模拟 Task、排序和草稿，测试初始状态时使用新上下文或清理该原型专用 localStorage。

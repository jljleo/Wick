# CodeLead 统一任务空间 · 视觉原型参考

**状态：用户已认可的任务空间视觉参考；不是正式应用、当前实现截图或功能规格。**

## 文件

| 文件 | 用途 |
| --- | --- |
| [codelead-unified-taskspace-prototype.html](codelead-unified-taskspace-prototype.html) | 自包含、可点击的 HTML/CSS/JS 原型；直接通过浏览器打开。 |
| [codelead-unified-preview-desktop.png](codelead-unified-preview-desktop.png) | 原型默认 Task Space，1510×940。 |
| [codelead-unified-preview-allwork.png](codelead-unified-preview-allwork.png) | 旧版「全部工作」视图，1510×940；仅作视觉历史，不再代表当前导航。 |
| [codelead-unified-preview-mobile.png](codelead-unified-preview-mobile.png) | 窄窗口原型，390×844。 |

## 来源、可复现性与准确性

- 参考原型来自本次用户对话中确认的 CodeLead 统一任务空间 HTML 原型；原型 HTML 已与用户提供的视觉参考包内对应 HTML **逐字节校验一致**（SHA-256 `ecba9abc1da7ea3e81e9c2a7f4dfee4bf7a9f5696f3384429d98da0cf430b701`）。
- 三张 PNG 是从仓库内上述 HTML 使用 Playwright Chromium **重新渲染**得到的，而不是复制原始 ZIP 的 PNG 字节。重新渲染保持对应的视图与窗口尺寸；由于渲染器/字体差异，少量像素可能不同。
- 这些任务、聊天、浏览器页面、状态和动作均为**合成演示数据**。HTML 为独立交互概念验证，不对接真实 Pi、Browser Worker、Chromium 会话、SQLite 或 IPC。屏幕上的模拟网页与标记不构成第三方官方内容授权、真实网页截图或运行证明。
- 本参考材料在仓库中保持为**设计素材**，不得直接将其中 mock 数据、浏览器视图、假状态、模拟执行逻辑加入正式 Renderer。

## 交给 Coding Agent 的用法

1. 先实际打开并操作 HTML，再对照 PNG 观察浅色任务索引、紧凑顶部栏、中央点阵 Agent 卡片画布、右侧固定任务协调区和 Composer。桌面与窄屏 Task Space 是当前视觉依据；`allwork` PNG 只用于追溯被替代的中间页。
2. 按 [DESIGN.md](../../../../DESIGN.md)、[ADR-0007](../../../adr/0007-task-space-first-navigation.md)、[REQ-029](../../../requirements.md#req-029)、[工作区协议](../../../group-workspace-spec.md) 和 [当前实施计划](../../../../tasks/plan.md) 理解哪些视觉结构继续有效。当前导航不再经过独立「全部工作」页，且原型中的项目、Agent 管理和多 Agent 卡片属于历史演示范围。
3. 在真实 Electron 中使用当前**单 Browser Agent** fixture，分别检查 1500×960、1024×720、390×844 和 390×610，并对照原型审阅浅色导航、点阵画布、任务协调区和覆盖层比例。不得为了对齐原型恢复项目、模板或多 Agent 功能。
4. 保留当前新建任务、任务消息、人工审批、安全、数据与权限限制。原型可作为**视觉与演示交互参考**，不能覆盖当前后端契约或验收条件。
5. 完工情况仅在 `tasks/todo.md`，验证证据仅在 `docs/validation.md`。只有用户明确确认时才能把真实应用标记为视觉验收通过。

## 本地打开或重新截图

直接使用浏览器打开 `codelead-unified-taskspace-prototype.html`。截图采用宽视口 1510×940（默认任务空间与旧版全部工作页）和窄视口 390×844（默认任务空间）。原型可能通过浏览器 localStorage 持久化演示交互；检查默认状态时建议在新的浏览器上下文打开。

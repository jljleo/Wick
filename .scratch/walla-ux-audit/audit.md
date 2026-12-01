# WALLA 全链路产品与桌面体验深度审计报告（Jobs Review）

Status: ready-for-human
Date: 2026-12-01
Scope: Electron 宿主 / macOS 桌面集成 / 伴侣小方盒与投喂口 / 交付纸条与 Quick Look / 常驻工作台 / 单任务详情与人工干预 / 设置、鉴权、用量、浏览器扩展及核心错误体验
Method: 源码逐行审计 + 隔离环境真实 Electron 运行时交互实测（`jobs-deep-dogfood.mjs`）

---

## 总览：先记住那 10 根最刺眼的刺（首轮直觉问题完整保留）

| 编号 | 痛点 | 对应明细 |
| :--- | :--- | :--- |
| **#1** | 首次冷启动是「哑炮陷阱」：未配模型时摆出 3 张快捷卡与派单框，收起侧栏后报错甚至彻底隐身 | → `UX-01` |
| **#2** | 伴侣交付卡「继续追问」欺骗用户心智：点进去却永远新建失忆任务 | → `UX-13` |
| **#3** | 主窗「双顶栏」暴露套壳感，顶栏纯图标零 Tooltip（已装未用），缺 macOS 原生菜单与快捷键 | → `UX-02`、`UX-03` |
| **#4** | 单击桌面小方盒像开盲盒：历史上只要回复过一次就再也点不开投喂口，且缺未读/已读概念 | → `UX-11` |
| **#5** | `@` 提及是半成品：打字不实时过滤、输入邮箱误触发、IME 组合态也劫持 | → `UX-20` |
| **#6** | 常驻流挂着静态硬编码建议条，且与右侧 Todo 栏左右重复堆叠全量任务卡片 | → `UX-21`、`UX-22` |
| **#7** | 点「新建任务」直接落盘僵尸空记录，且切进详情不自动聚焦输入框 | → `UX-23`、`UX-26` |
| **#8** | 发消息不自动滚底、执行中无思考呼吸感、执行记录直接暴露英文工程枚举 | → `UX-24`、`UX-27`、`UX-28` |
| **#9** | 设置页把「默认模型 + 超时轮次」放在「连接供应商」之前，切页丢未保存改动且缺连通测试 | → `UX-30`、`UX-31` |
| **#10** | 在常驻对话与单任务之间切换直接蒸发未发送草稿，界面残留工程师黑话 | → `UX-19`、`UX-36` |

下面是在此基础上对**全应用每个角落**深挖到底的全部 **36 项**已核实产品缺陷（全部附带源码精确坐标或真实 Electron 实测数据，无水字数、无空泛建议）。

---

## 一、致命阻断与信任破坏（P0）

### `UX-01` 冷启动哑炮陷阱与「报错隐身」
- **证据**：[WorkbenchView.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/WorkbenchView.tsx#L29-L43)、[PermanentChatView.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/PermanentChatView.tsx#L139-L189)
- **实测复现**：零配置冷启动下，主舞台中心摆着 `整理信息 / 调研网页 / 梳理计划` 三张大卡与输入框。点击 `整理信息`，报错 `"请先选择默认 Agent 模型。"` 只渲染在右侧 `.task-sidebar` 内；**当用户按顶栏按钮收起右侧栏再点击快捷卡时，页面上 `role="alert"` 为 `[]`（0 条任何反馈）**。直接在常驻框按回车，页面上还会出现两条重复红字报错且无直达设置按钮。
- **为什么不对劲**：用户第一次点你的主功能，软件既不干活也不告诉他为什么（或者连报错都藏起来），这是第一印象的灾难。
- **改进方案**：未就绪（`!agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model`）时，主舞台只提供清晰、温和的「点亮 WALLA」引导状态与一键配置入口；点击任意快捷指令或派单按钮直接引导配置，错误提示挂在主舞台全局可见位置，不依赖可折叠侧边栏。

### `UX-02` 无 macOS `ApplicationMenu`：`Cmd+W` 直接销毁伴侣窗，`Cmd+,` 缺失，默认暴露开发者菜单
- **证据**：[main.ts](file:///Users/wangli/CodeLead/src/electron/main.ts#L309-L368)、实测 `jobs-deep-dogfood.mjs`
- **实测复现**：
  1. Electron 实测 `Menu.getApplicationMenu()` 返回系统默认英文菜单：`GoalLead / File / Edit / View / Window`，其中包含 `Reload`（`Cmd+R`，运行中刷新直接断开内存态）、`Toggle Developer Tools`；而 macOS 标配的 **`Cmd+,` 偏好设置完全缺失**。
  2. `windows.main` 在 `close` 时做了 `preventDefault() + hide()`（`main.ts:367`），但 `windows.companion` 没有 `close` 拦截器——当用户聚焦在 `command` 或 `preview` 浮窗上按顺手的 `Cmd+W` 想关闭浮窗时，直接**销毁**整个伴侣 `BrowserWindow`（触发 `closed`），正在输入的草稿与挂载状态瞬间清零。
- **改进方案**：使用 `Menu.setApplicationMenu` 定制原生 WALLA 菜单（含 `关于 WALLA`、`设置… (Cmd+,)`、编辑快捷键、生产构建禁用 `Cmd+R`/DevTools、窗口切换）；给 `windows.companion` 补上 `close` 拦截（仅在 `!closed` 时 `preventDefault()` 并收拢为 `buddy`）。

### `UX-03` 伴侣 `GlanceBubble` 在固定 `368×224` 下被多题交互撑爆裁剪，连提交和关闭按钮都切没了
- **证据**：[window-topology.ts](file:///Users/wangli/CodeLead/src/electron/window-topology.ts#L13)、[GlanceBubble.tsx](file:///Users/wangli/CodeLead/src/renderer/companion/GlanceBubble.tsx#L95-L128)、[companion.css](file:///Users/wangli/CodeLead/src/renderer/companion/companion.css#L169)、实测 `jobs-deep-dogfood.mjs`
- **实测复现**：当后台任务发起 `request.kind === 'questions'`（最多 3 题、每题最多 5 个选项 + 输入框）时，固定 `368×224` 的伴侣窗内 `.glance-bubble` 内容高度达到 **`343px`**，容器可显示高度仅 **`210px`**，`footerBottom = 338.67px > 224px`，底层 `回复` 提交按钮与 `在工作台展开 / 收起` 底栏被 `.companion-card { overflow: hidden }` 彻底裁出视口之外；且 `GlanceBubble` 丢弃了 `question.description`、`question.placeholder`、`question.required` 和 `option.recommended` 提示。
- **改进方案**：为 `bubble` 模式增加基于内容的动态高度测量（如 `160px–420px` 区间），锁定头部与底部栏、仅中间交互区滚动；对于 2 题以上复杂问卷，在气泡里展示简洁引导并一键拉起 `preview` 或工作台填写，绝不硬塞进 76px 门缝里。

### `UX-04` 背景目录刷新错误锁定「默认模型与供应商」整块表单
- **证据**：[ModelUsageSection.tsx](file:///Users/wangli/CodeLead/src/renderer/settings/ModelUsageSection.tsx#L81,L126-L130)、[ipc-actions.ts](file:///Users/wangli/CodeLead/src/electron/ipc-actions.ts#L111)、[pi-host.ts](file:///Users/wangli/CodeLead/src/pi/pi-host.ts#L56-L57)
- **实测机制**：宿主边界 `ipc-actions.ts:111` 专门排除了后台目录刷新（`configurationLocked && !backgroundRefresh`），但前端 `ModelUsageSection.tsx:81` 只检查 `agent.locked || agent.configurationLocked === true`，漏掉 `!agent.backgroundRefresh`！结果每次应用启动或自动后台刷新目录时，设置表单突然整体变灰，并误报 `"任务运行或认证期间无法修改模型设置。"`。
- **改进方案**：前端同步排除 `agent.backgroundRefresh`，改为在刷新角标旁展示轻量的「正在更新目录…」微提示。

### `UX-05` `N+1` 跨窗 IPC 风暴 + 无保护的并发详情请求
- **证据**：[app-store.ts](file:///Users/wangli/CodeLead/src/renderer/store/app-store.ts#L89-L96)、[CompanionRoot.tsx](file:///Users/wangli/CodeLead/src/renderer/companion/CompanionRoot.tsx#L40-L44)、[PermanentChatView.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/PermanentChatView.tsx#L117-L121)
- **现象与影响**：伴侣窗与主窗两边都全量预加载所有未归档任务的 `getTask`。模型流式吐字期间每 90ms 触发一次 `sync: workspace`，主窗与伴侣窗会同时各自向主进程并发发起 `1 + N` 次 IPC + SQLite 读取（且包含静止不动的历史任务），既无请求去重/乱序保护，也从不清理已删除/已归档任务的 `taskDetails` 缓存。
- **改进方案**：仅对 `updatedAt`/`latestRun` 发生变化的活跃任务按需刷新详情；对 `sync` 按 scope 做 single-flight 合并；清理已归档/已删除任务缓存。

### `UX-06` 永久锁死的顶部红条 `lastError` 与死胡同启动报错页
- **证据**：[App.tsx](file:///Users/wangli/CodeLead/src/renderer/App.tsx#L42-L65,L141-L145)、[app-store.ts](file:///Users/wangli/CodeLead/src/renderer/store/app-store.ts#L107-L121)、[ErrorBoundary.tsx](file:///Users/wangli/CodeLead/src/renderer/components/ErrorBoundary.tsx#L14-L25)
- **现象与影响**：
  1. 任意一次后台同步失败触发 `lastError` 后，顶部红条会**永远粘在界面顶部**——没有关闭按钮、没有重试按钮、后续同步成功也不会清除它。
  2. `startupError` 渲染一个光秃秃的红字页面，没有任何重试/重启按钮，而且排在 `if (role === 'companion')` 之前，把 124×124 小方盒也一起卡成红色死页面；加上主窗关闭只是 `hide()`，用户甚至无法通过关窗重开自救。
  3. 退出期间（`main.ts:497` 已设 `ready = false` 但 `closed` 仍为 `false`）到达的 IPC 会误报 `"WALLA 正在恢复，请稍候。"` 而非 `"WALLA 正在退出。"`。
- **改进方案**：错误条提供关闭与重试动作并在下次成功刷新时自动清除；`startupError` 与 `ErrorBoundary` 提供真正的重新初始化按钮；`main.ts:144` 同时判断 `closing || closed`。

### `UX-07` `TaskDetail` 把阻塞型 `InterventionPanel` 放顶部、消息流又不自动滚底——用户在底栏被自己看不见的待办卡死
- **证据**：[TaskDetail.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/TaskDetail.tsx#L215-L265)、[TaskComposer.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/TaskComposer.tsx#L226)、实测 `jobs-deep-dogfood.mjs` (`scrollTop: 0`, `scrollHeight: 2157`)
- **实测复现**：打开 8 轮长对话任务，滚动条停在最顶端 `scrollTop = 0`。当用户在底部准备输入时，输入框锁死显示 `"请先处理上方待办。"`，但真正的 `InterventionPanel` 卡片却远在视口最上方两千像素外！
- **改进方案**：把活跃 `InterventionPanel` 锚定在输入坞正上方（紧邻动作入口），同时给对话流增加智能自动滚底与新待办自动滚动定位。

### `UX-08` 按需冷启动导航竞态与 Quick Look 模态遮挡新跳转页面
- **证据**：[main.ts](file:///Users/wangli/CodeLead/src/electron/main.ts#L369-L376)、[App.tsx](file:///Users/wangli/CodeLead/src/renderer/App.tsx#L34-L57)
- **现象与影响**：主窗从关闭/未创建状态按托盘「偏好设置」或伴侣「在工作台展开」拉起时，主进程在 `loadURL` 后同步 emit `navigate` 事件，但 React 的 `useEffect(() => bootstrap())` 在首帧挂载后才订阅 `onCompanionEvent`，存在丢失首条导航意图落回默认工作台的风险；另外当主窗开着 Quick Look 弹窗时从伴侣窗触发跳转到别的任务或设置页，`QuickLook` 弹窗不会被关闭，旧任务弹窗直接挡在新页面前面。
- **改进方案**：在 `preload`/`bootstrap` 阶段通过拉取/确认机制消费初始导航意图，并在响应 `navigate` 时主动关闭当前 `QuickLook` 弹窗。

---

## 二、macOS 桌面原生质感与外壳体验（P1 / P2）

### `UX-09` 系统身份与浏览器扩展全线暴露旧名 `GoalLead` / `CodeLead`
- **证据**：[main.ts](file:///Users/wangli/CodeLead/src/electron/main.ts#L381,L430)、[pi-worker.ts](file:///Users/wangli/CodeLead/src/pi/pi-worker.ts#L62)、[pi-auth.ts](file:///Users/wangli/CodeLead/src/pi/pi-auth.ts#L28,L31)、[pi-session.ts](file:///Users/wangli/CodeLead/src/pi/pi-session.ts#L176)、[manifest.json](file:///Users/wangli/CodeLead/extensions/chromium/manifest.json#L3-L12)、[popup.html](file:///Users/wangli/CodeLead/extensions/chromium/popup.html#L6-L131)
- **实测复现**：macOS 左上角菜单栏、活动监视器进程、浏览器 Chrome 扩展栏以及授权报错全文都还在用 `GoalLead` 或 `CodeLead`（例如 Chrome 弹窗写着「连接 CodeLead」来申请 `debugger` 高危权限），而桌面端窗口写着 `WALLA`。
- **为什么不对劲**：用户刚装完 WALLA，浏览器却弹窗说「CodeLead Bridge 请求控制所有网页」，安全感瞬间归零。
- **改进方案**：在桌面菜单、系统提示、扩展清单及弹出界面全面统一为 `WALLA`（仅保留内部物理存储兼容映射）。

### `UX-10` 主窗双顶栏、缺拖拽区、缺 Tooltip，且重开丢失窗口位置与大小
- **证据**：[main.ts](file:///Users/wangli/CodeLead/src/electron/main.ts#L355-L359)、[window-topology.ts](file:///Users/wangli/CodeLead/src/electron/window-topology.ts#L251-L255,L438)、[App.tsx](file:///Users/wangli/CodeLead/src/renderer/App.tsx#L31,L83-L139)、`@radix-ui/react-tooltip`（[package.json](file:///Users/wangli/CodeLead/package.json#L37) 已安装 0 使用）
- **现象与影响**：
  1. 原生标题栏 + `.app-topbar` 叠加浪费 ~72px 纵向空间，拖顶栏还拖不动窗口；
  2. 顶栏 3 个纯图标按钮（尤其用 `Layout` 图标代表「唤出投喂口」）没有任何 Hover Tooltip 与快捷键标示；
  3. 每次重启主窗固定回到主屏居中 `1220×780`，`todoPanelOpen` 也每次重置为打开；
  4. 点击 Dock 图标触发 `activate`（[main.ts](file:///Users/wangli/CodeLead/src/electron/main.ts#L488)）和二次启动（`main.ts:397`）强行 `{ view: 'workbench' }`，即使用户正在设置页登录 OAuth 也会被踢回工作台。
- **改进方案**：采用 `titleBarStyle: 'hiddenInset'` 融合单顶栏 + `-webkit-app-region: drag`；接入 Radix Tooltip；持久化 `mainBounds` 与 `todoPanelOpen`；`activate` 恢复已存在窗口时不覆盖当前路由。

### `UX-11` 伴侣小方盒：`screen-saver` 级过激置顶 + `bubble` 无焦点不响应 `Esc` + 情绪优先级倒置
- **证据**：[main.ts](file:///Users/wangli/CodeLead/src/electron/main.ts#L318-L319,L332-L338)、[CompanionRoot.tsx](file:///Users/wangli/CodeLead/src/renderer/companion/CompanionRoot.tsx#L24,L72-L74,L154)、[WallaBuddySvg.tsx](file:///Users/wangli/CodeLead/src/renderer/companion/WallaBuddySvg.tsx#L18-L28)、[companion.css](file:///Users/wangli/CodeLead/src/renderer/companion/companion.css#L108)
- **现象与影响**：
  1. **永远点不开投喂口**（原 `#4`）：`recentReply` 不区分是否已读，只要有过一次历史回复，单击小方盒就永远只能进纸条。
  2. **`bubble` 模式下按 `Esc` 失效**：点击打开 `bubble` 传入的是 `focus: false`，而 `main.ts` 仅监听聚焦面板上的 `before-input-event`，导致用户点了纸条后按 `Esc` 根本关不掉。
  3. **错误优先级高于运行态**：`CompanionRoot.tsx:72` 先判 `failed` 再判 `running`，一个陈年未归档的失败任务会让正在跑的新任务顶着一张红眼出错脸；且没有 hover 摘要提示当前跑的是哪个任务。
  4. **`screen-saver` 级别过高**：会压在 macOS Spotlight、系统权限框与全屏视频之上。
  5. **交互细节粗糙**：`.buddy-menu-trigger` 非 hover 时完全 `opacity: 0`，触控板轻晃 `4px` 就把点击吞成拖拽；瞳孔跟随 `mousemove` 只在 124×124 框内生效。
- **改进方案**：区分未读/已读交付状态决定单击行为，主动点击进 `bubble` 时聚焦以支持 `Esc`；修正情绪优先级为 `waiting > running > paused > recent_failed > idle` 并加 hover 轻量状态浮标；基础状态降级为 `floating` 置顶；放宽拖拽阈值至 `6–8px` 且移动中才切 `grabbing`。

---

## 三、桌面投喂口与 Quick Look 体验（P1 / P2）

### `UX-12` `CommandBar` 草稿锁死机制自相矛盾，换行输入像在门缝里打字
- **证据**：[window-topology.ts](file:///Users/wangli/CodeLead/src/electron/window-topology.ts#L12,L336-L341)、[CommandBar.tsx](file:///Users/wangli/CodeLead/src/renderer/companion/CommandBar.tsx#L38,L91,L199-L211)
- **现象与影响**：
  1. 选一个浏览器标签页或打 1 个字就设 `draftDirty = true`，之后点击外部不收起、按 `Esc` 也不收起还没有任何提示（像卡死了）；但点全球快捷键却能直接收起且不丢内存草稿！
  2. 固定 `560×196` 窗口里 `<textarea>` 只剩 ~68px（3 行），长输入极压抑；`maxLength=20000` 无计数器静默截断；点「在工作台展开」直接丢掉正在输入的草稿。
- **改进方案**：按内容行数平滑增高（`196px → 320px`）；`Esc` 支持二次确认或直接收起并提示「草稿已保留」；点「在工作台展开」时将草稿和选中的标签透传给工作台。

### `UX-13` `GlanceBubble` 「继续追问」打错靶、缺拒绝动作、隐藏多条待办
- **证据**：[GlanceBubble.tsx](file:///Users/wangli/CodeLead/src/renderer/companion/GlanceBubble.tsx#L26,L35,L56-L74,L133-L173)、[CommandBar.tsx](file:///Users/wangli/CodeLead/src/renderer/companion/CommandBar.tsx#L55)
- **现象与影响**：
  1. 点「继续追问」（原 `#2`）跳到永远 `createTask` 的 `CommandBar`，丢失当前任务上下文。
  2. 多条待处理任务只硬取 `[0]`，明明角标写着 `3`，打开却没有任何翻页或切换器；确认框只有「确认」没有「拒绝」，方案只有「接受方案」没有「暂不采用」；截图用 `.find()` 拿到最老的一张而非最新一张。
  3. 报错区还会干掉整个 `CommandBar` 的发送底栏（`CommandBar.tsx:213-237` 用 `error ? ... : <footer>` 二选一），选了未配模型或认证锁 `409` 时跳转目标还指向工作台而不是设置页。
- **改进方案**：给 `CommandBar` 增加目标任务选择态并将「继续追问」直绑当前 `taskId`（或直开 `QuickLook` 聚焦微调框）；补全 `拒绝/暂不采用` 与 `1 / N` 待办切换；保持发送栏始终在场并分离报错条。

### `UX-14` `CommandBar` 与 `TaskComposer` 选中浏览器标签被关闭后直接「隐身报 404」
- **证据**：[CommandBar.tsx](file:///Users/wangli/CodeLead/src/renderer/companion/CommandBar.tsx#L108-L197)、[TaskComposer.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/TaskComposer.tsx#L48-L54,L178-L203)
- **现象与影响**：用户在下拉框选好网页标签后如果去 Chrome 关掉了该标签，或者浏览器断连了，下拉框会变成**一片空白**（`CommandBar` 在 `tabs.length === 0` 时甚至连「移除网页」按钮都一起隐藏了），但内存里仍残留 `{ browserId, tabId }`，用户一点发送先创建一个空壳任务，紧接着报 `404 目标标签页不存在或已关闭`。
- **改进方案**：监听 `browserTree` 同步校验已选 `target`，标签失效时立刻给出可见失效徽标和清除按钮，且不在校验前置之前创建空任务。

### `UX-15` `QuickLook` 固定死盒不能拖/不能改大小，丢上下文、无阻塞说明、且 `Esc` 关大图顺手关整窗
- **证据**：[window-topology.ts](file:///Users/wangli/CodeLead/src/electron/window-topology.ts#L14)、[main.ts](file:///Users/wangli/CodeLead/src/electron/main.ts#L314)、[QuickLookView.tsx](file:///Users/wangli/CodeLead/src/renderer/components/QuickLookView.tsx#L59-L67,L113-L121,L159)、[CompanionRoot.tsx](file:///Users/wangli/CodeLead/src/renderer/companion/CompanionRoot.tsx#L56-L62)、[App.tsx](file:///Users/wangli/CodeLead/src/renderer/App.tsx#L174-L179)
- **现象与影响**：
  1. 桌面 `preview` 既不能拖动移开、也不能放大看宽表格/长代码。
  2. 只展示最后一条 `assistant` 回复，看不到「当时问了什么」、看不到为什么下方输入框被禁用（`blocked` 无任何原因提示）、看不到报错与待批准计划。
  3. 桌面 `preview` 中点开 `ArtifactGallery` 大图按 `Esc` 时，Dialog 消费了 `Esc`，但 `window` 冒泡监听器（`CompanionRoot.tsx:57`）同时触发，一并把整个预览窗砸回小方盒；而在主窗模态下，`Esc` 保护未发送草稿，点击遮罩层却直接销毁草稿。
  4. 「复制摘要」变成「已复制」后永不恢复。
- **改进方案**：为桌面预览顶栏增加拖拽区、展示提问+状态+阻塞原因摘要栏、放大框阻止 `Escape` 向外触发关窗、主窗 `QuickLook` 对点击外部与 `Esc` 保持一致保护或保留草稿。

### `UX-16` `SafeMarkdown`、代码块与消息气泡的多处体验断层
- **证据**：[SafeMarkdown.tsx](file:///Users/wangli/CodeLead/src/renderer/components/SafeMarkdown.tsx#L12-L65)、[code-block.tsx](file:///Users/wangli/CodeLead/src/renderer/components/ai-elements/code-block.tsx#L12-L35)、[app.css](file:///Users/wangli/CodeLead/src/renderer/styles/app.css#L222-L239)、[message.tsx](file:///Users/wangli/CodeLead/src/renderer/components/ai-elements/message.tsx#L17-L42)
- **现象与影响**：
  1. Markdown 中的 `http(s)` 链接点击后只偷偷写入剪贴板，在整篇长文最底端亮出永不消失的「已复制链接」四个字——用户不知道复制了哪个 URL，也没有「在默认浏览器打开」的直达方式；
  2. `img: () => null` 静默吞掉 Markdown 图片没有任何占位说明；
  3. 宽表格在 `680px` 预览或窄窗内缺 `overflow-x: auto` 包裹直接被挤变形；
  4. `CodeBlock` 提取代码文本只读顶层 text 节点（遇到带高亮 span 的节点会漏字甚至复制空字符串却仍提示「已复制」），复制状态不定时重置，复制失败完全无提示；
  5. `Message` 缺少悬停单条复制按钮，且容器缺失 `min-w-0`。
- **改进方案**：链接点击提供明确 URL 确认与 `openExternal`（仅白名单 `https?://`）/ 复制双动作，提示 2 秒自动消失；图片降级展示安全占位标签；表格包一层横向滚动容器；递归提取代码文本与定时复位复制按钮。

### `UX-17` `TaskCard` 在已失败/已停止任务上继续显示「42% 琥珀色脉冲运行条」
- **证据**：[task-card.tsx](file:///Users/wangli/CodeLead/src/renderer/components/ai-elements/task-card.tsx#L44-L52)、[progress.tsx](file:///Users/wangli/CodeLead/src/renderer/components/ui/progress.tsx#L12,L26)
- **现象与影响**：只要 `task.status !== 'succeeded'`，`TaskCard` 就给 `<Progress>` 传 `value={undefined}`——而在 `progress.tsx` 中 `value === undefined` 会渲染一条 `width: 42%` + `animate-pulse` 呼吸闪烁的琥珀色进度条，导致**已失败、已停止、已中断**的任务卡上全在不停闪烁进度条，旁边步骤也全挂着橙色时钟图标。此外卡片未限制正文高度且隐藏了 `task.error`。
- **改进方案**：只有 `running` 才播脉冲动画；失败/取消呈现对应终止态；限制卡片预览高度并直接露出错误摘要与待办按钮。

---

## 四、常驻工作台与 Todo 管理闭环（P1 / P2）

### `UX-18` 单任务详情与常驻工作台在多轮协作和列表管理中的系统性断层
整理并去重审计中已核实的其余工作台缺陷：
- **`UX-19` 常驻草稿蒸发 & 半创建孤儿任务**（原 `#10`）：[PermanentChatView.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/PermanentChatView.tsx#L70-L79,L160-L191) 将草稿与 `operation.current` 存在局部状态中，点右侧任务再返回草稿清零；`createTask` 成功后若 `sendTaskMessage` 报错，修改一个错别字即清掉 `operation.current` 留下空任务。
- **`UX-20` `@` 提及无法过滤、误触邮箱、缺 IME 保护**（原 `#5`）：[PermanentChatView.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/PermanentChatView.tsx#L314-L393)。
- **`UX-21` 时间线被 `updatedAt` 打乱并强塞折叠历史**（[PermanentChatView.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/PermanentChatView.tsx#L88-L115)）：后台任务一有风吹草动整个大卡片就瞬移到对话最底端，彻底破坏叙事顺序，且多轮任务只露出最后 1 问 1 答没有任何「还有 N 条历史」提示。
- **`UX-22` 冷启动硬编码建议条反复诈尸**（原 `#6`）：`suggestion = useState(true)` 每次回工作台都重置复活。
- **`UX-23` 僵尸 `"新任务"` 与侧边栏操控盲区**（原 `#7`）：[TaskSidebar.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/TaskSidebar.tsx#L47-L178) 单击直接写库；搜索只搜标题不搜回复和模型；列表顶部筛选栏会随长列表滚出视野；没有 hover/右键快捷重命名、归档、删除；`等你处理` 队列与下方 `'等你点头'` 分组重复展示，切到 `已归档` Tab 居然还挂着活跃待办；`relativeTime` 永不随时间流逝刷新。
- **`UX-24` 对话无自动滚底与思考呼吸态**（原 `#8`）：两处核心对话流发送和收信均不滚底，也没有字数/超限（20,000）反馈和 `running` 思考动效。
- **`UX-25` 隐形标题输入框与破坏性失焦**（[TaskDetail.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/TaskDetail.tsx#L49-L71,L113-L134)）：标题输入没有 hover 编辑图标提示，清空后失焦直接保留空白文本框并报错，不自动恢复原标题。
- **`UX-26` 新建或打开任务不自动聚焦输入区**（原 `#7`）。
- **`UX-27` 执行记录直吐英文枚举**（原 `#8`）：`status` / `finished` / `completed` 未做产品化中译。
- **`UX-28` 单并发 `409` 无排队与抢占恢复**（[TaskComposer.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/TaskComposer.tsx#L150-L155)）：只能失败后让用户手动重试，没有「当前完成后自动发送」或一键暂停前序任务的衔接路径。
- **`UX-29` `InterventionPanel` 无效点击沉默 & `ArtifactGallery` 重复拉图缺左右切图**：[InterventionPanel.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/InterventionPanel.tsx#L107-L129) 漏填必答题点提交毫无反应；[ArtifactGallery.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/ArtifactGallery.tsx#L23-L38,L81-L110) 每次新增截图都把历史截图全部重新 IPC 拉取一遍，且大图弹窗不支持键盘左右翻页或上一张/下一张按钮。

---

## 五、设置、鉴权、用量、浏览器扩展与系统文案（P1 / P2）

### `UX-30` 模型与供应商设置：流程倒置、切页丢未保存改动、缺连通测试
- **证据**：[ModelUsageSection.tsx](file:///Users/wangli/CodeLead/src/renderer/settings/ModelUsageSection.tsx#L39-L42,L121-L227)、[SettingsView.tsx](file:///Users/wangli/CodeLead/src/renderer/settings/SettingsView.tsx#L78-L88)、[pi-host.ts](file:///Users/wangli/CodeLead/src/pi/pi-host.ts#L104,L147)
- **现象与影响**：把「默认模型 + 超时/最大轮次」放在「供应商连接」上方，还允许选中未配置的供应商直到运行时才报错；修改表单后未保存就切去别的设置分组（甚至只是在当前页点一下「刷新」目录），所有未保存改动瞬间被卸载或覆盖清空；凭证保存完没有任何「测试连接」按钮，只能新建真实任务撞南墙验证。

### `UX-31` 数字输入框 `NaN` 陷阱与 OAuth/API Key 授权卡错位
- **证据**：[ModelUsageSection.tsx](file:///Users/wangli/CodeLead/src/renderer/settings/ModelUsageSection.tsx#L94-L100,L186-L214,L321-L404)
- **现象与影响**：全选删空 `超时（分钟）` 或 `最大轮次` 立刻写入 `NaN`，触发 React 受控告警并直接红字报错；连接供应商时，`provider-auth-card` 固定插在全部供应商卡片最下方且**不显示当前正在连接哪个供应商**，`cancelling` 状态既隐藏取消按钮又隐藏完成按钮导致 UI 僵在纯文本状态，`manual_code` 回调类型也缺少专门粘贴提示；未配置列表受限于 `6 - configured.length`，一旦配置够 6 个，其它所有可连接供应商全部从默认列表消失。

### `UX-32` 用量统计「时区错位」且缺少快捷筛选与有效维度
- **证据**：[ModelUsageSection.tsx](file:///Users/wangli/CodeLead/src/renderer/settings/ModelUsageSection.tsx#L45-L54,L413-L510)、[workspace-store.ts](file:///Users/wangli/CodeLead/src/storage/workspace-store.ts#L151-L168)
- **现象与影响**：前端调用 `getUsage(filter)` **压根没传 `timeZone` 字段**，导致筛选边界按本地午夜计算，但后端 `byDay` 按 UTC `timestamp.slice(0, 10)` 分组——东八区凌晨 01:00–07:59 的消费全算进「昨天」，与筛选条件互相打架，且 `< ${to}T23:59:59.999` 还漏掉最后一毫秒。同时没有「今天 / 近 7 天 / 近 30 天」快捷预设，输入Token/输出Token/缓存命中明细也全被丢弃，空数据时重复渲染 3 组空标题。

### `UX-33` 浏览器扩展引导极客化、状态误报绿灯、裸域名不可用
- **证据**：[BrowserSection.tsx](file:///Users/wangli/CodeLead/src/renderer/settings/BrowserSection.tsx#L45-L196)、[browser-bridge-contract.ts](file:///Users/wangli/CodeLead/src/browser/browser-bridge-contract.ts#L170-L181)、[background.js](file:///Users/wangli/CodeLead/extensions/chromium/background.js#L279-L284)
- **现象与影响**：点击 `打开扩展目录` 只弹出 Finder，没有「打开 `chrome://extensions` → 开发者模式 → 加载已解压扩展」三步图文向导，也未展示和提供复制扩展路径；只要本机端口监听起来了就显示绿色 `● 已运行`，即使一个浏览器都没连上；输入 `github.com` 直接报链接无效（未补全 `https://`），打开成功也不清空输入框；待审批 60 秒倒计时未显示，超时或拒绝后后台静默锁死重连却无桌面恢复引导。

### `UX-34` 快捷键管理「假选中」与通用设置页空壳化
- **证据**：[HotkeyCompanionSection.tsx](file:///Users/wangli/CodeLead/src/renderer/settings/HotkeyCompanionSection.tsx#L11-L64)、[window-topology.ts](file:///Users/wangli/CodeLead/src/electron/window-topology.ts#L379-L399)、[GeneralSection.tsx](file:///Users/wangli/CodeLead/src/renderer/settings/GeneralSection.tsx#L86-L93)
- **现象与影响**：只有 5 个固定选项无法自定义录制快捷键；如果所选热键已被占用，状态与托盘菜单依然把失败的热键当成已启用项展示且不提供一键备选；「通用 → 应用」卡片只有一行孤零零的 `WALLA · 本地桌面助手`，没有版本号、数据目录、日志目录入口。

### `UX-35` 核心层错误提示充满系统底层实现细节且把「取消」和「超时」混为一谈
- **证据**：[workbench.ts](file:///Users/wangli/CodeLead/src/core/workbench.ts#L149,L164,L194,L212,L309,L473-L476,L585,L693,L1046,L1060)、[pi-host.ts](file:///Users/wangli/CodeLead/src/pi/pi-host.ts#L62,L67)
- **现象与影响**：大量真实用户报错直接出现 `"SDK 目录"`、`"操作标识"`、`"请求标识"`、`"最多同时运行 4 个 Agent，请先退出空闲 Agent"`、`"Agent 进程退出状态尚未确认"`；因 `workbench.ts:585` 合并信号，超时与人工点停止都会统一报模糊的 `"本次请求已停止或超时"`；409 冲突不携带阻塞任务名/跳转线索，前端无法提供直接的恢复按钮。

### `UX-36` 界面残留工程师黑话与产品词不达意
- **证据**：[TaskDetail.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/TaskDetail.tsx#L211)、[ArtifactGallery.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/ArtifactGallery.tsx#L41)、[PermanentChatView.tsx](file:///Users/wangli/CodeLead/src/renderer/workbench/PermanentChatView.tsx#L394)、[UpcomingCapabilitySection.tsx](file:///Users/wangli/CodeLead/src/renderer/settings/UpcomingCapabilitySection.tsx#L31)
- **实例**：`交付物（Artifact）`、`新建任务 Todo`、`停止后台驻留`、`Phase 2 即将上线` 等表达属于团队内部研发词汇，不适合直接面向终端桌面用户。

---

## 六、分波次治理路线图建议

1. **Wave 1 — 桌面身份与基础信任（止血 P0）**
   - 统一 macOS `ApplicationMenu`（`Cmd+,`、`Cmd+W` 仅隐藏不毁窗）、统一 `WALLA` 系统/扩展身份、上线融合单顶栏 + Tooltip、持久化主窗几何尺寸与侧栏开关。
   - 修复 `lastError` 可关闭、启动出错可自救、`backgroundRefresh` 不再误锁设置表单、修复 `N+1` 同步风暴。
2. **Wave 2 — 交互闭环与智能体手感（打通核心主链路）**
   - 冷启动引导重构、懒创建（Draft-first）任务 + 自动聚焦、常驻草稿持久化与智能滚底 + 运行呼吸态、把 `InterventionPanel` 挪回操作区近端、中文人话化执行步骤与错误提示。
   - 伴侣小方盒区分未读/已读、直绑 `taskId` 的「继续追问」、`GlanceBubble` 动态高度与多待办翻页、修复 `Progress` 假运行动画及 `QuickLook` 拖拽/完整上下文/`Esc` 隔离。
3. **Wave 3 — 设置与扩展打磨（做到“第一次就能 30 秒跑通”）**
   - 模型页重排为「连接 → 选默认 → 测试连接（高级参数折叠）」、修复 `NaN` 输入与未保存丢失、修正用量统计 `timeZone` 对齐与快捷筛选、补全 Chrome 扩展安装向导与裸域名解析。

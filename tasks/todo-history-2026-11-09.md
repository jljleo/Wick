# 历史任务记录（归档；不再维护勾选）

> 2026-11-09 从现行任务源迁出，内部“当前/本轮/后续”等用语只适用于各原时间点。唯一现在任务状态见 [todo](todo.md)，本文件只用于查旧版本的范围、勾选与测试出处。

唯一当前勾选状态源。接手先看[最新范围与工作区](handoff.md)，需求/验收以[稳定REQ编号](../docs/requirements.md)追溯，各片覆盖见[归档的原 R1–R8 状态](#r1身份契约与v6原位迁移)。依据[整体方案](../docs/workspace-refactor.md)、[规格](../docs/group-workspace-spec.md)与[原版依赖已归档于 Git 历史](../docs/unified-task-space-plan.md)。2026-11-02 已完成阶段性实现与回归：**[x] 仅表示该条已有对应代码与测试证据；[ ] 表示尚需满足完整验收范围**。自动测试通过不能替代独立审阅或用户实际验收；明细见 [验证记录](../docs/validation.md)。

## CHG-20261109-unified-task-space：统一 Task Space 迁移

- 来源/授权：用户确认新卡片原型；先[完整实施计划](../docs/unified-task-space-plan.md)，再同步旧文档/删除证实废弃项，最后实施和测试。新的产品决策见[ADR-0006](../docs/adr/0006-unified-task-space.md)和 REQ-026～028。
- [x] D0 计划及产品/需求/设计/架构/导航历史协议文档已对齐。旧 ADR 与验证材料有唯一历史证据，已标为历史而非盲删。
- [x] U1 入口与搜索：一级导航只保留“全部工作/Agent”，用量和设置在次级入口；侧边栏按当前任务/项目搜索并进入 Task Space，当前/历史列表仍可访问；旧独立工作台及 CSS 已删除。
- [x] U2 Task Space UI：同任务多个参与 Pi Agent 以 sessionId 区分；新建成功进入空间，右侧已内联任务对话/待办/方案审批/成果与分 Agent 草稿，首次执行确认和不确定发送保护继续复用原逻辑；完整工作记录仍可打开旧任务详情。真正同模板多实例待 R1。
- [x] U3 布局切片：卡片拖动标题排序、前后键盘可操作按钮、单卡双列宽度切换，均按任务本地保存；Dockview 聚焦、Trace/Inspector、真实已登记浏览器静态截图按需加载（无实时帧时明确空态）及两档真实 Electron 溢出校验已接入。完整焦点恢复/VoiceOver 和多卡片人工视觉验收仍待进行。
- 2026-11-09 本轮结果：`npm run check`、`npm run build`、UI 44/44、完整 Node/Electron/Chromium 313/313；最后卡片尺寸 CSS 变更后再次 build 并真实 Electron 聚焦 95/95，通过两档窗口预览高度上限断言。实际无弹层卡片视觉/焦点/任务 Composer、全套 shadcn 及后端多实例并发仍待实施。证据在 [validation](../docs/validation.md)。
- [x] U1 “全部工作→Task Space”取代重复首页/任务/工作台一级入口，保留可搜索任务与历史；用户审阅后的最终视觉认可单独进行。
- [x] U2 一个 Task 的多个**已有参与会话**卡片、任务级对话/待办/成果与新任务创建行为已接通 UI；同模板多实例创建/并发执行另见 R1/R2。
- 2026-11-09 续做回归：视觉对齐至浅色三栏/中央点阵任务空间，任务侧栏/对话三 Tab；卡片拖拽及宽度保存、浏览器登记截图按需读取、Focus 内复用截图并拒绝非 PNG URL；`npm run check` / `npm run build` / React UI 51/51 通过。最后 Electron 实测、完整 Node 验证及人工多卡片复核记录见 [validation](../docs/validation.md)。
- [ ] U3 卡片排序、聚焦/返回、Dockview 详情及窗口/键盘/草稿行为完整。
- [ ] U4 shadcn/ui 对现有基础组件的增量替换、删除不再引用的旧组件/样式和历史实验工作台。
- [ ] R1 Agent Instance 模型允许同定义在一个 Task 中多实例及无损迁移。
- [ ] R2 有界并发与安全控制归属；[ ] R3 多会话实时预览与人工接管。
- 逐项要求：历史人工待办/多轮澄清/方案/群聊/暂停/静态截图/模型选择/用量与安全约束不回归；没接入的 Browser 帧不伪造；验收按新版 1500×960 / 1024×720 两档 Electron 及 Node/Chromium 测试分开记录。

## CHG-20261109-browser-workbench-ui：shadcn/ui + Dockview 增量工作台

- 来源/授权：历史探索片，用户最初选择 shadcn/ui + Dockview；此片的**独立工作台入口和深色三面板已被新版统一 Task Space 方向替代**，已完成证据仍保留。
- 类型/范围：新增独立 Browser 工作台入口和主题，不替换现有首页/任务页；本片不改变任务间并发、不接入新 CDP、人工接管或浏览器实时帧。
- [x] Dockview React 8.8.3 已安装；新增三面板可拖动工作区：浏览器会话、任务队列、执行动态；从现有 WorkspaceSnapshot 读取真实任务和参与者，不虚构实时预览。
- [x] 引入来自官方 shadcn/ui registry 的 Card（MIT），建立 components.json 和局部深色主题；由于自动初始化命令被运行环境阻止，其他 shadcn/ui 基础组件尚未迁移。
- [x] React 导航/打开任务/新建任务与现有 Shell 状态打通；新增 UI 回归，TypeScript 检查和生产构建通过；UI 43/43。
- [x] 完整自动测试：UI 43/43、Node/Electron/Chromium 313/313；`npm run check`、`npm run build`、`git diff --check` 通过。
- [ ] 1500×960/1024×720 实际视觉、键盘和人工验收仍待核对；独立评审与发布也未执行。
- 这一历史探索片的 `BrowserWorkbenchPage.tsx` 与 `browser-console.css` 已在新 Task Space 入口取代后删除；本条已完成证据只适用于历史版本，后续 U1–U4 与 R1–R3 以新版任务记录为准。

## CHG-20261109-ipc-action-catalog：收拢 IPC 动作定义

- 类型/范围：保持外部行为的重构；只整理 `src/electron/contract.ts` 已公开动作在 main/preload 内部的 channel、schema、handler 与测试适配层，不改 `GoalLeadApi` 的 30 个方法、签名、channel 字符串或用户行为。
- 通过条件：method 到 channel 只有一份共享真源；preload 仍只暴露 30 个显式业务方法；main 注册路径使用同一动作目录；契约测试锁住全部 wire 值且 channel 唯一；现有 IPC 回归保持。
- [x] 切片 1：新增无 Electron/Zod 依赖的 channel 目录，preload 改为引用共享值，并增加 30 项 wire 映射与唯一性测试。
- [x] 切片 2：main 的 schema/handler 注册已迁入 `ipc-actions.ts`，由 `main.ts` 注入应用服务与目录对话框、系统浏览器、renderer 日志 adapter；信任校验、就绪门禁、Zod 错误与日志仍由 main registrar 拥有。
- [x] 切片 3：生产 IPC 测试断言注册的 handler 集合与共享目录完全一致；`GoalLeadApi`、`IPC_CHANNELS` 与 `test/ui/mock-api.ts` 的键对齐由 `npm run check` 的 `satisfies` 约束覆盖；构建和聚焦 IPC/UI 回归通过。
- 独立审阅：干净上下文审阅确认 P3 已解决，P2 的对象结构约束已加入 `IpcWireInput<K>`；审阅同时指出 Zod 的 UUID/长度 refinement 不由 TypeScript 表达，已补 `tasks:get` 非法 UUID 和 `providers:reply` 超长值两条正式 IPC 拒绝回归，其余 refinement 漂移保留为残余风险。
- 验证/结果：2026-11-09 已通过 `npm run check`、`npm run build`、`git diff --check`；聚焦 IPC `11/11`、UI `42/42`；在正常桌面权限下完整 `npm test` 为 UI `42/42`、Node/Electron/Chromium `313/313`，覆盖真实 Electron 两档窗口、暂停/崩溃恢复、真实截图与驻留委派。新增项目 IPC 响应补足契约要求的 `busy: false`，`providers:connect` 仍拒绝未知字段，mock registrar 会在重复 channel 时立即失败。当前基线 HEAD `dd1202f`，开始时工作树干净。
- 下一步/限制：人工验收尚未完成；本轮仅本地提交，未推送；schema refinement 的运行时约束仍主要依赖现有拒绝测试。

## CHG-20261103-renderer-stack-migration：Renderer 与工程栈迁移

- 类型/范围：大需求；只替换 Renderer、构建、组件测试和旧入口，不重写 Workbench、PiHost、SQLite、Preload/IPC 或 Python worker。方案与逐项差距见 [迁移技术决策](../docs/adr/0005-renderer-stack-migration.md)。
- 通过条件：React/TypeScript 唯一生产入口；electron-vite 四入口构建；Tailwind/语义 CSS 不含旧 `web/` 活动依赖；核心页面/弹层/键盘/焦点/迟到响应/两档窗口等价；宿主、安全、数据和执行回归保持。
- [x] React 19 + TypeScript Renderer、TanStack Query、Zustand、Radix、Tailwind/electron-vite 已落地；首页、任务、Agent、用量、设置/供应商、新任务、任务详情和待办等已迁移。
- [x] 旧 `web/`、`scripts/build.mjs`、旧 CSS、旧 DOM fixture 和专用测试已删除；生产资源只由 `dist/renderer` 提供。
- [x] `npm run check`、`npm run build`、`git diff --check` 通过；`npm run test:ui` 38/38（5 个文件）；`npm test` 在正常桌面权限下为 Vitest 38/38、Node/Electron 270/270。
- [x] 真实 Electron 1500×960/1024×720 各 47 个场景，共 94 个通过；覆盖首页、任务、详情、待办/问答、暂停/介入、草稿隔离、迟到发送/暂停、设置/供应商、新任务、用量和失败恢复。
- [x] 回归过程中修复受控输入事件、焦点返还、授权闭包过期、Query 旧缓存、迟到响应、Dialog 迟到 close、项目菜单和筛选重置等迁移问题。
- [x] 独立审阅发现并修复空回答提交、设置分区滚动、标准快捷键、workspace-only 错误文案、供应商错误分区、认证 prompt 输入清理、菜单 Escape 冒泡误关宿主弹窗、陈旧 ARIA 引用和 Dialog 跨周期焦点恢复；新增组件/交互回归。
- [x] electron-builder 配置、`package:prepare`、`package:dir`、`package:mac`、`package:smoke` 已落地；未签名 `.app` 和 DMG 已生成，旧产物 DMG 校验/打包 smoke 通过；venv 脚本绝对 shebang 已修复，Windows 准备脚本明确拒绝。
- [x] 最新源码重建未签名 `.app` 后 `package:smoke` 通过；Pino 版 Renderer、Preload、Pi Worker、Python 和 Chromium 资源均在实际产物中验证。
- [x] Python 3.12 runtime、venv 相对链接、`browser_use_cli.py`、随包 headless Chromium 和 `extraResources` 已验证；打包后 Pi Worker 返回模型目录，随包 launcher 输出 CDP 地址。
- [x] 三份干净上下文独立审阅完成：Renderer 行为/状态、测试覆盖映射、发布链与 Python/Chromium/安全；发现与处置见迁移方案 14.2。
- [x] 审阅后的 OAuth 自动打开去重和模型菜单 `Shift+Tab` 回归已补失败测试并修复；同 URL 不重复打开，重试新 URL 重新打开。
- [ ] 用户人工验收、真实模型/账号/完整执行链、VoiceOver、Windows、签名/公证/自动更新、发布 CI。
- [x] Pino 结构化日志已接入 Main/Pi Worker；Python browser worker 使用 `worker_logging.py` 输出带 session/executionId/耗时/结果的结构化事件；Renderer 错误事件经窄 IPC 上报，敏感字段脱敏。
- [x] 追加四技能复审修复：新建任务授权后重新确认项目存在并提示忙碌竞态；项目/任务删除使用应用内确认并刷新宿主快照；恢复上次项目设置实际生效；Agent 读取错误内联呈现；工作区错误不再 Toast 双重播报；B token 合并为单一 `:root`。
- [ ] 完整 Playwright Electron E2E 和事件订阅；打包 smoke 已使用 Playwright，但完整用户流程仍由项目 fixture 驱动。

验证/结果：本轮自动证据见上文与迁移方案第 2.5/2.6 节；追加复审后 `npm run check`、`npm run build`、`git diff --check` 通过，`npm test` 在正常桌面权限下为 Vitest 38/38、Node/Electron 270/270；真实 Electron 两档 94 场景通过并查看首页与窄详情截图。默认沙箱的 Electron/Chromium/uv 权限失败保留为环境记录，不作为通过。三份独立审阅及追加干净上下文复审的范围见迁移方案 14.2；`base.css` 两组 `:root` 已合并，视觉仍采用 Tailwind + 语义 CSS 混合方案。未签名本地产物链已有历史通过证据，但本轮未重建；签名/公证/更新、真实账号和人工验收未完成，不能宣称整个产品已验收或可公开发布。

浏览器验收清理竞态：`scripts/browser-acceptance.ts` 第 6 步固定 5 秒断言曾偶发误报（`run-SiZ3Mu` 剩 87844/87848）。后续全量复现抓到真实身份为 `EdgeUpdater --wake-all/--wake`（存活 >95 秒的系统级共享更新器），不是会话进程；已把归属计算抽到 `scripts/browser-processes.ts` 并只排除外部共享进程，第 6 步改为 30 秒有界轮询并附存活进程命令。Anscombe 第三轮又发现并修复：验收第 6 步按 JSON `bu.pid` 读取；daemon 指纹按 Linux `/proc/<pid>/stat` 与 macOS `ps -ww lstart` 分平台校验；旧版裸 PID 用 `BH_RUNTIME_DIR` 归属复核；测试 fixture 使用真实平台格式并覆盖长命令行及 IPC 可用/消失。第七轮补齐 `daemonReady` 对端无换行关闭，以及通过 daemon 的 `BU_BROWSER_ID` 识别 remote stop、读取失败时不强杀。第八轮补齐 reload 返回 0 且 IPC 不可用时的本地清理：等待 2 秒后按同一 PID/指纹复核，仅强杀确认属于本地的 daemon，remote 保持存活。第九轮补齐陈旧 workspace 刷新、方案显式操作、模型选择刷新、旧项目迁移和未知 daemon 环境/无响应 IPC 清理断言，并移除未使用的 `daemonReady` 探测。第十轮补齐待确认项目跨陈旧/失败刷新、删除待确认项目、含 `/` 模型 ID、无模型思考状态和完整 daemon 环境调用点。第十一轮补齐仅在 `pendingProjects` 存在时打开新建任务、删除后清空选中 ID、裸 PID 注入环境三分支，并移除隐藏 `#project-filter` 测试垫片，改走真实项目选择器。`stopDaemon` 处理 reload 超时与快速非零退出，按启动指纹与 runtime 归属防陈旧 PID 误杀，runtime 内 `crashpad_handler` 不再被共享过滤掩盖。修复后 `test/worker-runtime.test.ts` 为 34/34，`npm test` 为 Vitest 38/38、Node/Electron 270/270，check/build/diff-check 通过。终审结论见 [验证记录](../docs/validation.md#2026-11-04-四技能复审收口)。

## CHG-20261103-direction-b：首页B运行监视台与任务工作区重设计

- 类型/范围：大需求；用户经阶段0～4确认，最终方向与页面边界见ADR-0004，本次任务模型见ADR-0002；REQ-001、002、025。保留四主导航、Task/Agent/Session身份、既有执行/认证/安全语义，仅对createTask做向后兼容的可选model扩展。
- 通过条件：首页只显示活跃待办/异常与Task+Session监视卡；任务页保留全部Task和历史成果，不复制Session监视；详情三区与按需群聊/日志可用；本次模型不回写全局默认；1500×960与1024×720真实Electron renderer检查。
- [x] 首页B、完整任务档案、详情三区及辅助页面一致性适配已实现，两档生产renderer+合成宿主截图已检查。
- [x] 本次任务模型跨renderer/preload/IPC/Workbench实现，严格拒绝非法模型字段，聚焦行为与真实Electron创建回归通过。
- [x] 顶栏项目选择改为应用内listbox并验证鼠标/Escape/焦点返回，详情参与状态中文化；任务页活跃/历史分组、卡片内容高度与长路径可读性已完成，两档截图已检查。
- [x] 当前B视觉与组件规范已写入DESIGN.md及.impeccable/design.json，旧首页A仅保留为历史。
- [x] 全量检查、独立审阅与文档证据完成；审阅者复核三项P2均为resolved，disposition为ship。
- [ ] 用户人工验收完成。

验证/结果：已执行聚焦RED→GREEN、两档Electron场景、`npm run check`、`npm run build`和Impeccable检测；低对比及小字项已修正。独立审阅三项P2均已补失败回归并修复，最终全量257/257、check/build/diff-check通过。全量结果与独立审阅见validation追加记录。已知供应商悬停偶发问题沿BUG-0011，不以隔离重跑通过关闭。

下一步/限制：合成宿主不证明真实模型/完整执行链；键盘全遍历、VoiceOver、Windows和用户人工验收未覆盖。

## R1：身份契约与v6原位迁移

需求关联：REQ-005～007、018、019。

依赖：R7文档先行部分。范围：workspace契约/存储、数据库升级及迁移测试。

- [x] 配置、任务、参与会话和用量身份分离；新建任务与首通用会话事务创建，配置快照不被后续编辑覆盖。
- [x] v5原位升级；旧Task同旧Agent ID、旧会话/JSONL/消息/轮次/请求/方案/事件/浏览器目录不变，幂等、失败回滚、不启动执行。
- [x] 迁移测试覆盖旧数据、待办、进程恢复门禁与失败路径，类型检查通过。

验证：运行新增真实SQLite迁移测试与`node --test test/agent-store.test.ts test/workbench.test.ts`；以迁移前后原始记录与路径比较为证，不在测试重写迁移逻辑。

## R2：任务创建、继续与定向路由

需求关联：REQ-002～005、007、008、011、012、024。

依赖：R1。范围：Workbench、Electron contract/main/preload及严格IPC测试。

- [x] 通用Agent为默认执行者；同任务继续原会话，不同任务复用配置而不共享上下文。
- [x] taskId/sessionId/definitionId显式区分，目标属于当前任务；多个请求保留独立发起者、RequestId或PlanId/revision。
- [x] 新建/发送未知结果不自动重试、不重复建任务；严格归属、旧身份和单实际任务冲突测试通过。

验证：Workbench、group-workspace、Electron IPC聚焦测试与`npm run check`；增加跨任务/跨项目和重复发送失败情形。

## R3：工具、skills与真实用量采集

需求关联：REQ-008、009、015～017、024。

依赖：R1；运行接入验证依赖R2。范围：Pi装配、skills catalog、resident协议与用量持久化。

- [x] 只装配配置允许的工具；有限宿主管理skills按ID读取，模型不能提供路径、安装或扩大权限。
- [ ] 在SDK持久化entry后提取真实usage，以sessionId+entryId去重；失败、取消及启动/恢复历史补齐不漏算或重复累计。
- [x] 用量不受普通文本截断影响，不累加累计sessionStats；缺失记录明确未采集，费用不冒充账单。

验证：受控SDK装配/真实JSONL entry回归，覆盖未绑定技能、禁止工具、失败/取消与重复通知；`npm run check`。

## R4：受控串行协作与生命周期

需求关联：REQ-008～010、013、024。

依赖：R2、R3。范围：request_agent、Workbench/resident协作生命周期及聚焦测试。

- [x] 只请求宿主提供的当前任务配置；父会话waiting_child暂停推理计时，子完成后受控恢复；循环、深度与调用次数有界。
- [x] 全局一个实际执行任务、任务内串行；全部等待人工可让槽，人工回答与父恢复重新取得执行资格。
- [x] 暂停/取消/退出等待活动链停止，父取消不转成普通子错误继续；崩溃/恢复不自动续跑中断委派。

验证：实际Workbench/驻留链覆盖委派成功、人工等待、竞争恢复、循环、取消、关闭和崩溃；保留过期身份与不广播回归。2026-11-05 按当前提交快照勾选：request_agent 只暴露宿主目录、父等待期间计时暂停/恢复、取消/关闭等活动链停止（父取消后无「父 Agent 已汇总 Research 结论」消息）、崩溃/恢复不自动续跑中断委派；循环/深度≤4/共享限额各场景断言齐备。证据：`test/resident-delegation-runtime.test.js` 15/15 与 `test/electron-real-pause.test.js` 崩溃恢复。

## R5：首页A与独立任务工作区

需求关联：REQ-001～004、011～014、018、020、021。

依赖：R2；协作与最终状态验收依赖R4。范围：React 工作区与真实 Electron 界面回归，保留设置/认证模块。

- [x] 首页跨项目/筛选，左待办/进行/成果、右用量/Agent；独立任务卡片页，每任务一个群聊，默认通用Agent、来源与定向目标清楚。
- [x] 保留动态问答、部分回答、多轮持续窗口、原始要求/已答上下文、方案确认、真实暂停介入、取消继续与安全删除；草稿/焦点按任务及请求隔离。
- [x] 静态截图只读合法登记事件并显示时间，缓存/空/错态真实；真实合成网页闭环及1500×960/1024×720关键状态通过，无实时预览假象。

验证：`node --test test/react-workspace-ui.test.js test/group-workspace.test.ts test/electron-ipc.test.ts`及新增集成 fixture；`npm run check`、`npm run build`；实际查看两档完整页面、长文本、失败/禁用与键盘焦点。2026-11-05 按当前提交快照勾选：动态问答/部分回答/方案确认/暂停介入见两档 94 场景与正式链测试两轮澄清+方案；草稿按任务及请求隔离（`draft-per-task`、`pending-poll-draft`、重开保持草稿）；截图只读登记+时间显示+未登记/跨任务拒绝（正式链测试+驻留 `browser-screenshot`）；用量页缓存/空/错/慢轮询两档场景齐备。

## R6：Agent配置与真实用量页面

需求关联：REQ-006、015～018、021。

依赖：R1、R3、R5。范围：配置/用量查询与 React 页面。

- [x] 配置职责、模型、固定工具及skills可保存/停用；配置编辑不改变已有参与会话快照或抹去历史。
- [x] 日期、项目、任务、配置与模型筛选使用真实记录，汇总与明细一致，输入/输出/缓存读取/缓存写入分开。
- [x] 删除任务仍保留已发生用量并清楚标注，不提供已删任务详情链接；缺失数据和查询失败状态真实。

验证：真实存储查询、去重/归因/删除后统计回归；两档Electron配置保存/停用/启用、日期/Agent/供应商/模型筛选与空态已通过正式链测试（`work/r6-full-retry-20261105.log`）；查询失败状态沿既有回归。

## R7：文档先行与旧入口清理

需求关联：全部需求的引用/替代关系；REQ-020、022。

依赖：文档先行可立即执行；最终代码清理依赖R2–R6。

- [x] PRODUCT为唯一产品方向入口，正式规格/架构/设计/术语和旧任务迁移关系同步，删除重复产品文档并清理全部引用。
- [x] 调用者迁移且等价回归覆盖后删除旧全局群聊/旧任务API无效入口；不删除历史数据库表或用户文件来伪装迁移。
- [x] 文档声明与最终实际能力一致，worker/Pi规格陈旧状态和归属同步；既有OAuth改动与历史验收保留。

验证：全仓旧路径/接口引用检索、文档相对链接核验、实际diff检查；源码清理后运行相关旧测试及构建。

## R8：集成、独立审阅与人工交付

需求关联：REQ-013、014、016、019～022、024。

依赖：R1–R7。后续实时预览不属于本轮完成条件。

- [x] 真实存储→宿主/驻留→受控SDK/worker→严格IPC→真实Electron闭环覆盖迁移、协作、问答、截图、skills、用量与恢复/清理。
- [x] `npm test`、`npm run check`、`npm run build`、`git diff --check`完成；失败保留并按台账处理。
- [x] 独立源码/安全及两档页面审阅完成（Hilbert 源码/安全、Hubble 界面/交互两轮干净上下文审阅，实证报告已归档）。
- [x] 按human-acceptance提供具体版本、操作与预期，自动检查/Agent审阅/人工结果分开。
- [x] 独立安全/界面审阅完成（Hubble 两项 P2 已修复并验证，Hilbert 源码审阅无新发现）；用户明确反馈前人工验收仍待完成。

验证：项目全量命令、独立审阅及[人工验收步骤](../docs/human-acceptance.md)。不以串行偶发全绿关闭BUG-0011/0015/0028/0034，BUG-0033真实模型文案复验单独保留。

## 收口剩余项与记录口径

- **R2**：当前工作区已完成两档真实 Electron renderer 授权竞态，以及生产主进程 IPC 的创建/首次发送响应丢失和写入前失败注入；不自动重放。完整执行链仍由 R4/R8 验收。
- **R3**：当前未提交测试覆盖真实驻留成功、失败、取消、关闭和宿主崩溃的受控 SDK 用量恢复及部分漏事件注入；真实 provider、所有中断时序与独立审阅仍未完成。证据见[驻留委派验证](../docs/validation.md#2026-11-04-真实驻留委派与用量进行中)。
- **R4**：真实驻留测试（15/15，已提交）覆盖委派成功、人工等待让槽、取消/关闭、父子进程及宿主崩溃恢复、循环/深度≤4和共享调用限额；正式 Electron 场景补页面暂停/介入与崩溃恢复。独立审阅仍未完成。证据见[驻留委派验证](../docs/validation.md#2026-11-04-真实驻留委派与用量进行中)与[2026-11-05-正式-electron-暂停与介入](../docs/validation.md#2026-11-05-正式-electron-暂停与介入)。
- **R5**：两档真实 Electron 94 场景覆盖主入口、群聊/问答、草稿按任务及请求隔离、截图读取、用量页与空闲任务删除；正式链测试已串联真实合成网页截图、两轮澄清和方案确认，真实驻留链覆盖页面暂停/介入与崩溃恢复；不用静态图片冒充实时。独立审阅与用户人工验收仍待完成。
- **R6**：配置保存/停用/启用与日期/Agent/供应商/模型筛选的两档正式应用交互及空态已补测（301/301）；查询失败状态沿既有回归。项目级筛选由全局项目选择器驱动，已覆盖于迁移两档场景。
- **R7**：2026-11-05 完成逐节比对：全仓旧入口（`web/*`、`build.mjs`、旧 fixture）无活动源码/测试引用；docs、PRODUCT、tasks 相对链接全部有效；组工作区规格的截图登记（realpath 包含、PNG 魔数、10 MiB、事件归属）、委派门禁（工具权限/角色/循环/深度≤4/共享限额）、停用 409 与启用保留均与 `src/workbench.ts`、`src/workspace-store.ts`、`src/electron/main.ts` 一致；pi-browser-runtime-spec 的截图/卡片归属已指向任务工作区规格与受控轨迹。历史 Bug 定位保留旧文件名。OAuth 呈现与保护沿 DESIGN 既有验收。
- **R8**：正式 Electron 测试已串联模拟 v5 升级→受控 SDK/驻留→真实浏览器截图→正式 IPC/React、两轮问答/方案、技能与用量及正常重启；崩溃恢复（SIGKILL 宿主→interrupted→页面群聊恢复父子执行）已补正式场景，覆盖与限制见[验证记录](../docs/validation.md#2026-11-05-正式-electron-暂停与介入)。剩余：独立安全/界面审阅（多次委派未返回）、真实 provider 复验（R3）、用户人工验收、签名/公证/自动更新与 Windows/VoiceOver。
- **后续**：Task 12–15 的同一 Chromium 只读实时预览继续不勾选；它与本次真实静态截图验收是两条任务线。

## 原Task迁移记录

历史状态表示旧范围，不计为R1–R8已完成。验证详情保留在[验证历史](../docs/validation.md)，不抹掉失败或待验收事实。

| 原Task | 原范围与实际状态 | 当前处置 |
| --- | --- | --- |
| 1 | 2026-10-31任务详情A左右分栏、行动痕迹/人工待办/暂停与方案获用户确认；不代表功能实施。 | 保留历史；2026-11-02首页A为另一次选择。 |
| 2 | 有界工作区DTO已完成，旧TaskId复用AgentId。 | 完成历史保留；身份/读取迁移为R1/R2。 |
| 3 | 单执行任务/不广播/禁止同行协作已完成。 | 单执行/隔离保留；绝对禁止协作由R4受控串行委派替代。 |
| 4 | 动态方案、RequestId、PlanId/revision契约已完成。 | R2/R4补任务内发起会话归属并回归。 |
| 5 | 等待、响应、恢复与过期身份控制已完成。 | R4迁入父子链生命周期，不弱化真实等待。 |
| 6 | 暂停介入和敏感确认IPC已完成；完整UI未完成。 | 后端成果保留，R5接完整交互。 |
| 7 | 已登记PNG、realpath、10MiB与跨任务校验已完成。 | R2/R5补参与会话归属并继续使用。 |
| 8 | 严格受信截图IPC已完成。 | R2/R5保留，不能扩大任意文件能力。 |
| 9 | 群聊/待办/草稿/首次披露实施完成；当时完整371/371及两档11/11，整体人工验收未完。 | 旧全局群聊布局被替代；有效能力迁入R5，保留实现历史。 |
| 10 | 动态问答和持续澄清实施完成，用户最终人工验收未完；完整行动痕迹/方案/暂停详情仍未完成。问答片当时聚焦45/45、Electron15/15、完整382/382；后续记录另见validation。 | 已完成能力保留并回归；其余详情并入R5，人工验收纳入R8。 |
| 11 | 静态截图展示与真实合成网页完整闭环未完成。 | 并入R5/R8，保留真实证据要求。 |
| 12–15 | 同一Chromium只读实时预览未完成。 | 保留下列独立未完成任务，本轮不实施。 |
| 16 | 整体端到端/两档/后台无感复核未完成。 | 静态截图及新能力扩展为R8；实时部分随Task12–15。 |
| 17 | 最终文档、全量检查、独立审阅与人工交付未完成。 | 文档先行转R7，最终交付转R8，不能因写文档标整体完成。 |

## Task 12：CDP只读实时预览技术关卡（后续）

依赖：可独立技术验证；正式接入依赖R1/R2/R5及真实静态截图闭环。

- [ ] 同一headless Chromium当前页面可读取screencast，不新建网页冒充；帧率/尺寸/单帧/ack/队列有界，无Input.dispatch、DOM执行或renderer任意CDP参数。

验证：后续`test/browser-preview.test.ts`与真实合成Chromium技术关卡，成功后才解锁13–15。

## Task 13：resident瞬态预览协议（后续）

依赖：Task12、R1/R2。

- [ ] 任务、参与会话、执行资源与订阅身份严格关联；不写SQLite、不泄露CDP/路径；重复订阅/退订/异常/关闭释放资源，旧帧不串任务。

验证：预览协议与驻留生命周期聚焦测试，覆盖任务复用同一配置时的隔离。

## Task 14：主进程单预览订阅（后续）

依赖：Task13、R2。

- [ ] 全应用仅当前任务一条订阅，新订阅先停旧；拒绝非受信frame/跨项目任务/非法帧，preload不提供CDP或输入能力。

验证：预览与Electron IPC拒绝路径、单订阅生命周期及类型检查。

## Task 15：任务详情实时预览与生命周期（后续）

依赖：Task14、R5。

- [ ] 打开详情才订阅，任务/项目/页面切换、隐藏、关闭/退出停流；失败不破坏任务/截图/请求，不用静态图冒充实时，不弹浏览器或抢焦点。

验证：两档真实Electron及受控Pi→真实合成网页集成，页面变化进入正确任务，全部停止/清理路径通过；实时预览另行人工验收。

## DOC-2026-11-03：需求与工程治理（文档任务）

用户明确要求本轮不改代码；该任务不改变R1～R8或原Task12～15的完成结论。

- [x] 稳定需求ID、来源、行为、验收条件与交付片映射；保留旧需求替代和后续范围。
- [x] 分离产品/规格/设计、通用标准、当前任务和历史证据；清理重复进度及历史首片权限歧义。
- [x] 建立前后端/UI/交互/测试/协作/文档规范与根/目录AGENTS路由；注明人工规则与自动门禁区别。
- [x] 冷启动审阅、链接/锚点/ID和工作区基线核验完成，记录实际证据；本任务只修改Markdown。

验证与审阅见[文档治理历史验证](../docs/validation.md)及validation对应记录；最新指纹与下一动作见handoff。

## CHG-20261103-change-workflows：三类变更的通用执行规范

- 类型/范围：小需求（文档）；用户提出大需求/重构、小需求、Bug分流并通用化。仅新增/调整规范和接手入口，不改代码或原重构验收状态。
- 通过条件：分类依据、各路径最小记录/执行/收口、升级与复杂Bug归属明确；复用现有缺陷状态；小需求无需完整文档套件；规范独立于当前首页方案；根AGENTS可找到且相关规则一致。
- [x] 分流规范、入口及相邻规则更新完成，链接/状态/工作区核验与文档审阅完成。
- 验证/结果：见[validation三类变更记录](../docs/validation.md#2026-11-03-三类变更执行规范chg-20261103-change-workflows)；完成规则自查、独立文档审阅及本地链接/锚点/编号/代码基线核验。文档工作完成不代表用户已验收或规则已自动执行。
- 下一步/限制：只完成文档范围；不自动继续R1～R8代码工作。

## CHG-20261103-ui-standard：独立UI规范与带图设计入口

- 类型/范围：小需求（文档/精选视觉资产）；用户要求独立UI规范并询问纯文字如何准确展示样式。不改业务代码或重新决定首页方向。
- 通过条件：UI通用规则有独立入口；与前端实现/交互/当前DESIGN分工明确且可达；需求关联可看图/状态；参考资料标来源/尺寸/类型/认可和缺口，旧图不当新运行证据；已有有效规则保留。
- [x] UI规范、图册、需求/设计及AGENTS入口同步；图片/链接/编号/代码基线检查和文档/图像审阅完成。
- 验证/结果：见[独立UI规范与视觉表达记录](../docs/validation.md#2026-11-03-独立ui规范与视觉表达chg-20261103-ui-standard)；主代理/独立审阅者均查看全部8图，机械检查通过；不代表新运行或用户认可。
- 下一步/限制：现有图为历史合成实现参考，生成源码版本未封存；正式UI稿/原型及真实运行/人工验收缺口随原R5/R6/R8继续，不由文档任务勾完。

## CHG-20261103-readme：完善项目首页与首次使用指引

- 类型/范围：小需求，仅文档；用户要求优化README。调整产品介绍、能力边界、安装与首次使用、开发命令及文档导航；同步本条与handoff，不改业务代码或既有需求。
- 通过条件：读者能找到启动与首次任务步骤，区分当前限制和目标能力；命令、界面名称与本地链接有对应来源，保留安全及验收边界。
- [x] README调整及静态核对完成。
- 验证/结果：HEAD `38c3ff4`加本轮未提交差异；主代理对照package.json、worker依赖、验收脚本、前端入口及PRODUCT/todo/testing完成文字自评；28个本地链接路径、npm脚本和测试文件路径有效，保留human-acceptance引用的`README.md#环境与安装`锚点，`git diff --check`通过。开始时已有的文档/界面差异保留；期间观测到GLOSSARY.md并发变化，本执行者未编辑。
- 下一步/限制：使用documentation-and-adrs与ponytail落实来源核对、最小文档调整和措辞复核；未运行安装、npm test/check/build、Electron或真实模型，未独立审阅、人工验收或提交。静态核对不证明新环境安装成功；原R1～R8及Bug状态不变。

## CHG-20261103-monitor-ux-repair：B 运行监视台体验修复

- 范围：详情读取与成果语义、参与者摘要、首页密度、产品说明一致性、BUG-0011 复现与 fixture 修复。执行片见 [当时的回归记录](../docs/validation.md)。
- [x] 实现与自动回归完成，独立源码复核及两档渲染证据见 [验证记录](../docs/validation.md#2026-11-03-b-运行监视台体验修复)。
- [ ] 真实模型/账号、完整键盘与 VoiceOver 及用户验收按 [当前人工验收步骤](../docs/human-acceptance.md)（原 B 专项步骤见 Git 历史）记录。


## CHG-20261103-critique-followup：B 运行监视台评审五项优化

- 类型与范围：局部优化与 [BUG-0093～0095](../docs/bugs.md#bug-0093) 修复，承接 [评审快照](../.impeccable/critique/2026-11-03T06-03-54Z__web-index-html.md)。不引入调度队列，REQ-001 同步当前单执行行为。
- [x] 实现卡片焦点连续性、待办直达、暂停介入入口和宿主门禁，精简监视卡与档案，忙时保留草稿并等待用户主动提交。
- [x] 在两档 Electron 复验焦点、忙碌、迟到响应、草稿和介入。独立代码复核及宿主 IPC 验证见 [验证记录](../docs/validation.md#2026-11-03-评审五项优化)。
- [ ] 真实任务、辅助技术与用户验收按 [当前人工验收步骤](../docs/human-acceptance.md)（原 B 专项步骤见 Git 历史） 记录。

## CHG-20261103-monitor-clarity：运行状态、待办与任务收尾

- [x] 小需求，关联 REQ-001、013。延续 B 运行监视台，按本轮评审优化首页动作分类、详情暂停表达、回复和记录入口、窄窗空侧栏与用量文案。仅变更 renderer 呈现和交互，保留执行门禁与成果语义。
- 通过条件：两档 Electron 显示可区分的待办与异常；暂停动作与历史活动分开；已完成任务可从成果空态直达回复或工作记录；窄窗无待办时主栏占满，执行详情和任务操作仍可达。
- [x] 自动验证：在 `38c3ff4` 加当前工作区，类型检查、构建、差异检查通过，全量测试 279/279，含两档窗口各 43 个合成 IPC 的真实 Electron 场景。新增断言在修复前复现首页只显示「处理」。已目视核对首页分类、暂停、待办、最新回复焦点和用量。证据见 `work/monitor-clarity/final.log` 与 `work/task-workspace-ui/`。
- [ ] 人工验收：在 1024×720 打开已暂停任务，确认顶部能找到「调整并继续」，先前活动单列为「最近动作」，滚动可见执行详情和任务操作。再从已完成任务的概览分别打开「查看最新 Agent 回复」和「打开工作记录」，核对跳转目标与焦点。最后回首页确认待答、方案确认和异常的动作词可以直接区分。

## CHG-20261103-detail-distill：精简任务详情待办与截图信息

- 类型/范围：小需求，关联 REQ-001、011、014、021；沿用 B 运行监视台及既有回答、成果和截图证据语义。仅改 renderer 呈现与对应 Electron fixture。
- 通过条件：待办问题只在回答表单呈现，中栏保留等待状态与先前动作；每张截图的来源和操作共用一次时间；两档窗口原回答、草稿、焦点、截图读取和错误恢复不回归。
- [x] 实现完成：等待状态去除重复色块；截图来源不再重复时间；真实 Electron 场景覆盖待办单一问题入口及时间计数。
- [x] 聚焦自动检查：`npm run check`、`npm run build`、`git diff --check` 通过；两档真实 Electron renderer + 合成 IPC 各 43 场景通过，日志在 `work/detail-distill/electron.log`。主代理目视核对待办和刷新失败画面。
- [ ] 全量测试 192/193：唯一失败为 BUG-0096 已登记首次授权竞态，见 `work/detail-distill/full.log`；不得以本轮聚焦通过宣称全量通过或关闭该 Bug。
- [x] 独立审阅：Confucius 只读核对本轮 renderer/CSS/fixture 增量和两档截图，未发现本轮目标回归；提示既有读取失败横幅会推移内容、成果入口在新内容到达时可能丢焦点，未在本轮扩展修复。
- [ ] 用户人工验收待反馈；BUG-0096 不在本次详情修复范围。

## CHG-20261103-review-cleanup：工作区独立评审收口

- 类型/范围：小需求；按用户要求处理 `38c3ff4` 加当前工作区的独立 UI 与 ponytail 评审，删除已替换首页 A 的无引用 CSS，不改变任务行为或设计。
- [x] `frontend-ui-engineering` 与 `ponytail-review` 两位独立 subagent 分别审阅；主代理复核 ponytail 的四项初步发现并全部撤回，隐藏页签的程序化点击不作为用户可达缺陷。
- [x] 清理旧首页布局及对应媒体查询；当前源码和测试无相关选择器引用。
- [x] 自动验证：聚焦 renderer 测试 22/22、类型检查、构建及差异检查通过。全量两次 192/193 复现 BUG-0097 后，修复 fixture 焦点握手，同入口最终 279/279；已查看 1500×960 首页及 1024×720 项目菜单的实际 Electron 合成 IPC 画面。
- [ ] 用户人工验收仍待完成；真实模型、VoiceOver、Windows 与发布包不在本轮覆盖范围。

## CHG-20261104-review-entry-fixes：三项入口缺陷修复

- 类型/授权：用户明确要求修复同轮 Standards/Spec 的三项发现；Bug 状态唯一维护在 [BUG-0098](../docs/bugs.md#bug-0098)、[BUG-0099](../docs/bugs.md#bug-0099)、[BUG-0100](../docs/bugs.md#bug-0100)。不自动推进 R1～R8 或其他未关闭缺陷。
- [x] 沿 CLI 子进程、产物内 Python 入口和 Main 窗口/IPC 边界逐片红→绿，补齐调用者与回归；保留既有迁移变更。
- [x] 类型、生产构建、10 个 Main 聚焦回归、全量 38 个组件与 277 个 Node/Electron 测试通过；真实 Vite/Electron 的生产 IPC 与 React HMR、重建 `.app` 的正式 Python/Chromium 入口及生产页面 smoke 通过。详细版本、替身与限制见 [验证记录](../docs/validation.md#2026-11-04-三项入口修复bug-00980100)。
- [ ] 独立审阅未完成：Mencius 多次等待及催告后未返回可用报告，已停止；主代理自评已完成，不计为独立通过。用户人工验收、DMG/签名/公证、Windows/VoiceOver、真实账号/模型不在已完成证据范围。
- 下一步：在审阅环境可用时补独立审阅；若需发布，另行重建 DMG 并做发布验收。修复尚未提交或推送，旧 DMG 不含本轮修复。

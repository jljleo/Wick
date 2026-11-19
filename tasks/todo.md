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

## CHG-20261112-live-acceptance：真实模型主链运行检查

- 范围/授权：用户授权运行真实应用与 computer-use 类测试；仅使用隔离 Profile、现有模型认证副本和本地合成网页，不修改真实任务库，不提交、不推送。
- [x] 真实 Electron 创建/继续任务、真实 output、有效截图文件、用量、重命名、归档/取消归档和删除完成检查；删除后用量保留。
- [x] 修复 [BUG-0132](../docs/bugs.md#bug-0132)：工具说明回归先 RED 后 GREEN；真实模型生成、登记并可在卡片与完整记录打开截图；完整 UI 105/105、Node/Electron/Chromium 222/222 通过。
- [ ] 完成真实模型暂停/介入与活动生命周期专项检查。
- 证据/状态：见 [BUG-0132 修复与真实复验](../docs/validation.md#2026-11-12-bug-0132-修复与真实复验)。修复轮不是独立审阅或用户人工验收；整体仍为待验收。

## CHG-20261112-ui-verification-gate：UI 视觉契约与测试流程

- 范围/授权：用户指出共享按钮默认边框与侧栏筛选宽度问题，要求从规范层避免同类视觉回归；保留当前未提交工作，不提交、不推送。
- [x] 修复 [BUG-0133](../docs/bugs.md#bug-0133)：共享 Button 清除浏览器默认边框，单一状态筛选与搜索框同宽。
- [x] 真实 Electron fixture 增加全场景原生控件边框扫描、布局关系、按钮变体、键盘焦点及清理前截图；新增 [T-016](../docs/standards/testing.md#t-016-ui-视觉缺陷回归闭环)。
- [x] `npm run verify:ui` 端到端通过：类型检查、Vitest 105/105、正式构建、真实 Electron 65/65；证据见 [UI 视觉契约记录](../docs/validation.md#2026-11-12-ui-视觉契约与测试流程收口)。
- [ ] 独立审阅、VoiceOver/Windows、完整 `npm test` 与用户人工验收仍待明确执行；自动截图复核不代替验收。

## CHG-20261113-ui-state-matrix：UI 状态矩阵、启动锁与真实模型复验

- 范围/授权：用户要求继续按前端、UI、交互三条线审计，发现问题就修，并用真实模型测试；保留当前未提交工作，不提交、不推送，不执行 `git reset`、`git clean` 或 stash。
- 影响：修复 [BUG-0134](../docs/bugs.md#bug-0134) 启动刷新/驻留进程锁误拦截、[BUG-0135](../docs/bugs.md#bug-0135) 读取失败条被滚动区遮挡、[BUG-0136](../docs/bugs.md#bug-0136) 窄屏待办详情竖排、[BUG-0137](../docs/bugs.md#bug-0137) 覆盖层隔离/焦点/Escape、[BUG-0138](../docs/bugs.md#bug-0138) 长对话不跟随底部、[BUG-0139](../docs/bugs.md#bug-0139) 创建中菜单仍可操作。
- [x] 该阶段真实 Electron 五档与完整 `npm test`：Vitest **127/127**、Node/Electron/Chromium **280/280**（含真实 Electron UI **122/122**）；正式入口固定串行，避免 GUI 资源竞争伪失败。
- [x] 补同一 `BrowserWindow` 的 1024×720 → 390×610 跨断点回归，修复 [BUG-0146](../docs/bugs.md#bug-0146) 缩窗后覆盖层关闭却不回到仍可见入口；该阶段 Vitest **127/127**、Node/Electron/Chromium **280/280**（含真实 Electron UI **122/122**）。
- [x] 修复交互复审的 [BUG-0140](../docs/bugs.md#bug-0140) 关闭后残留 `aria-modal`、[BUG-0141](../docs/bugs.md#bug-0141) 弹窗关闭回焦到隐藏侧栏及 551–830px 错误回退；补真实 Electron `⌘K`、390/600/1500px 回焦与 Vitest RED→GREEN。
- [x] UI 复审发现并修复 [BUG-0143](../docs/bugs.md#bug-0143) 390×610 读取失败条“重试”竖排；真实 Electron 先 RED 行数 2，修复后单行。
- [x] 修复 [BUG-0142](../docs/bugs.md#bug-0142)：窄屏任务导航保持遮罩式模态抽屉，补 `role="dialog"`/`aria-modal`、背景 `inert` 与关闭恢复。
- [x] 修复 [BUG-0144](../docs/bugs.md#bug-0144)：读取时间绑定任务身份，切换任务后不显示上一任务的时间。
- [x] 修复 [BUG-0145](../docs/bugs.md#bug-0145)：任务搜索的 IME 组合态 Escape 不再清空搜索；真实 Electron 改用原生组合态判断。
- [x] 修复 [BUG-0148](../docs/bugs.md#bug-0148)：窄屏长标题增加键盘/指针可用的完整标题披露，保留正文与操作区宽度。
- [x] 修复 [BUG-0149](../docs/bugs.md#bug-0149)：窄屏导航排除 `body`/`documentElement` opener，真实 Electron 从 `body` 打开后回到可见触发按钮。
- [x] 修复 [BUG-0150](../docs/bugs.md#bug-0150)：空任务抽屉先关闭抽屉再打开新建任务；390/600px 回归同时修复中宽窗口弹窗关闭后的焦点回退。
- [x] 修复 [BUG-0152](../docs/bugs.md#bug-0152)：生产入口与 fixture 共享 `src/electron/csp.mjs`；每窗口用阻断内联脚本和无哈希 `<style>` 证明策略生效，`test/csp.test.ts` 从 Radix 依赖源码复算 Select 哈希；manifest 记录策略 SHA-256、构建指纹与请求窗口集合，自动重读 PNG 校验 IHDR 与 SHA-256。
- [x] 修复 [BUG-0151](../docs/bugs.md#bug-0151)：生产 CSP 只增加 Radix Select viewport 的精确 SHA-256，不使用 `unsafe-inline`；五档真实 Electron 均无 CSP/console 错误。
- [x] 修复 [BUG-0154](../docs/bugs.md#bug-0154)：设置变更期间显示不可创建原因，并关联禁用控件。
- [x] 修复 [BUG-0155](../docs/bugs.md#bug-0155)：最新成果只取成功 Run 的 `result`，过程消息留在对话入口；测试让两个候选字段取不同值。
- [x] 修复 [BUG-0156](../docs/bugs.md#bug-0156)：自由输入待办不再把问题原文重复为 placeholder；Vitest 与真实 Electron 同步断言。
- [x] 修复 [BUG-0157](../docs/bugs.md#bug-0157)：后台自动刷新期间刷新与供应商操作统一禁用，并说明具体原因。
- [x] 修复 [BUG-0158](../docs/bugs.md#bug-0158)：共享文本按钮使用明确禁用色；真实 Electron 断言计算样式并新增 `settings-provider-refreshing` 目标态截图。
- [x] 修复 [BUG-0147](../docs/bugs.md#bug-0147)：模型失败保留认证、额度、网络、中止和未知原因分类及原始详情；所有有失败 Run 文本的类别可载入上次要求且不自动发送；认证恢复先退出空闲驻留进程，再打开供应商设置。Vitest 134/134、真实 Electron 五档 127/127，真实失效凭证任务 `5ffcc2f0…` 验证 `locked=true→false`、参与者 `idle→exited`、供应商刷新可用。
- [x] 修复 [BUG-0160](../docs/bugs.md#bug-0160)：发送自动核对仍 pending 时只显示“正在发送，等待任务记录确认”，隐藏手动核对，并在处理函数内拒绝 `sending`；持久化恢复的 `phase=sending` 事务仍允许人工核对。Vitest 134/134。
- [x] 跨断点场景补 `1024×720 → 390×610 → 1024×720 → 390×610` 往返；回宽后断言无活动模态、背景隔离恢复、对话保持打开且可聚焦输入。
- [x] 真实模型成功、启动后立即创建 3/3、真实待办 1 项并在 390×610 确认归零；控制台错误为空。
- [x] 新增 [T-017 UI 状态矩阵](../docs/standards/testing.md#t-017-ui-状态矩阵)、[T-018 真实模型验收分层](../docs/standards/testing.md#t-018-真实模型验收分层) 与 [I-010 浮层活动层栈](../docs/standards/interaction.md#i-010-导航和浮层)。
- [x] 主代理实际查看读取失败、窄屏待办、长对话、覆盖层、启动锁、创建冲突、截图记录及对应桌面截图。
- [x] 三名独立代理对上一源码指纹 `826e0406…` 复审：前端、UI、交互均“无可阻塞新增发现”；交互另列 BUG-0145 与截图 manifest 自动化两项非阻塞优化，均已在后续修复。该结论不覆盖本轮跨断点与最终文档差异。
- [x] 上一轮三名干净上下文代理对 `sourceTestSha256=5bf8b2cd…` 静态终审：未确认产品 P0/P1，发现 BUG-0149、BUG-0150 与 BUG-0148；这三项已在后续修复并完成真实 Electron 回归。测试规范代理列出的 CSP、console 检查时序、构建指纹与反向 resize 缺口已补；后续指纹已由当前三路复审覆盖。
- [x] 截图 fixture 生成结构化 `manifest.json`，记录 HEAD、工作区/差异指纹、场景、窗口、图片 SHA-256，并自动校验；审阅状态保持 `pending-review`，实际查看另记验证文档。
- [x] 长标题披露条件改为实际溢出测量，短标题无空控件；真实 Electron 覆盖 390×610、390×844、600×800 折叠/展开。
- [x] 修复 [BUG-0162](../docs/bugs.md#bug-0162)：核对门禁按 `failed`、`cancelled`、`interrupted` 终态判断，不再依赖 `failure` 元数据；`succeeded`、无浏览器事件、浏览器 `unavailable` 不误阻塞。`test/workspace.test.ts` **29/29**；`test/electron-ipc.test.ts` 覆盖暂停和取消后核对前后行为。
- [x] 修复 [BUG-0163](../docs/bugs.md#bug-0163)：内联恢复卡“查看工作记录”通过 `TaskPane` 直接进入证据页并选中“完整工作记录”；Vitest 与真实 Electron 同场景断言。
- [x] 修复 [BUG-0164](../docs/bugs.md#bug-0164)：暂停/取消后待核对时，介入表单在核对前禁用并说明原因，核对后恢复提交并保留草稿；状态标题优先显示“动作结果待核对”。
- [x] 修复 [BUG-0165](../docs/bugs.md#bug-0165)：取消竞态不再丢弃带 `browser` 的完成事件；修复前 `browserEvents=[]`，修复后保留 `started`、`finished(completed)`、截图并阻塞再次发送。
- [x] 修复 [BUG-0166](../docs/bugs.md#bug-0166)：待核对时待办回答、方案确认和持久化介入重试与普通发送共享门禁；核对后恢复草稿和提交。
- [x] 修复 [BUG-0167](../docs/bugs.md#bug-0167)：内联恢复卡把实际按钮作为证据页 opener，关闭详情后焦点回到“查看工作记录”。
- [x] 关闭 [BUG-0153](../docs/bugs.md#bug-0153)：生产 CSP 改为每次启动 UUID nonce，正式 preload/renderer/Radix/滚动锁共用；真实 Electron 断言 nonce 样式生效、动态滚动锁可运行且无 console 错误。
- [x] 关闭 [BUG-0168](../docs/bugs.md#bug-0168)：开发模式增加与生产等价的 CSP，Vite、正式 preload 与主进程共用 nonce；真实开发 Electron 负向探针确认无 nonce 样式/脚本均被阻止，生产构建不携带开发 nonce。
- [x] 关闭 [BUG-0169](../docs/bugs.md#bug-0169)：窄屏任务导航的品牌入口和“用量”统一先关闭抽屉再切页，焦点回到可见 `#toggle-task-nav`；Vitest 390px 两入口先 RED 后 GREEN。
- [x] 关闭 [BUG-0170](../docs/bugs.md#bug-0170)：生产 CSP 的 `connect-src` 修正为完整 `'none'`，`test/csp.test.ts` 增加指令边界精确断言。
- [x] 当前完整门禁：`npm test` 退出 0，Vitest **146/146**、Node/Electron/Chromium **304/304**（含真实 Electron UI **127/127**，25 个常规场景 × 5 档窗口，另含同窗口往返跨断点场景）；`npm run check` 与 `git diff --check` 通过。截图清单 **185** 张且与场景结果一一对应，`sourceTestSha256=13c00487e6f3acd17d732954a915166aa780c15a7b19179c27be15ace7ba69bd`、`build.sha256=25e402663a514f1e05d2076c670ab92e1ae71911edb7de5bbf55b974e80cf507`、`policySha256=d86afd4e1d1849ecd00379c5b77f947352ded43095200cd1ad341786e8372348`、`partial=false`。主代理实际查看 `390x610-model-failure-inline-outcome.png`、`390x610-model-failure-inline-record.png`、`390x610-narrow-pending-detail.png`；manifest 仍为 `pending-review`。
- [ ] 真实模型暂停→调整并继续、暂停/取消后产生待核对浏览器结果、活动归档/删除专项、VoiceOver/Windows 与用户人工验收仍未完成。
- [ ] Windows/Linux 真实 Electron 仍需验证经典滚动条、缩放比例与嵌套模态；nonce 已移除固定文本哈希依赖，但没有平台实机证据。
- [x] 修复 [BUG-0159](../docs/bugs.md#bug-0159)：浏览器动作可能已生效但响应丢失时，宿主以完整 Run 事件拒绝普通重发；持久化按 Run 核对，长 Run 不受详情 500 条窗口截断影响；核对门禁统一覆盖介入、恢复后的待办回答和方案确认。聚焦 `test/workspace.test.ts` **27/27**。
- [x] 修复 [BUG-0161](../docs/bugs.md#bug-0161)：宿主摘要派生 `browserOutcomeUncertain`，详情在待核对时补回最新 Run 的完整浏览器事件与截图，UI 不再从截断历史自行推断。先复现 UI RED，修复后 `task-lifecycle` **49/49**，宿主长 Run 回归断言摘要、旧 `started` / `finished(completed)` 与截图均保留。
- [x] 当前 diff 完成三路干净上下文复审：Arendt（安全/宿主/CSP）、Russell（UI/交互）、Darwin（契约/测试真实性）未发现新增可提交阻塞项；两处有证据问题已修复为 BUG-0169/0170。基线既有的 Browser Python 高权限、删除任务文件清理、非 `UserError` 原始错误透传仍开放，不能把复审写成整体通过。

## CHG-20261114-settings-model-menu：修复设置页模型选择器

- 范围/授权：用户反馈“设置 → 通用 → 新任务默认模型”无法正常选择；只修复设置选择器的 Portal 样式、层级与回归，不扩大产品能力。
- [x] 修复 [BUG-0171](../docs/bugs.md#bug-0171)：模型菜单通过 Portal 渲染后仍可命中共享样式并位于设置对话框之上，移除导致右移的错误绝对定位，补齐搜索框样式；真实 Electron 空默认值场景先 RED 后 GREEN。
- [x] 当前快照完成 `npm run check`、Vitest **146/146**、真实 Electron **127/127**（五档窗口，**190** 张截图）；主代理实际查看 1500×960、1024×720、390×610 模型菜单截图，`git diff --check` 通过。
- 证据/状态：见 [设置页模型菜单 Portal 修复](../docs/validation.md#2026-11-14-设置页模型菜单-portal-修复)。当前为 `main@42c374c` 加未提交工作区，未提交、未推送；独立审阅、VoiceOver、Windows/Linux、真实键盘遍历和用户人工验收未执行。

## CHG-20261114-provider-surface：清理供应商页底色

- 范围/授权：用户要求去除模型供应商页顶部操作区和分组标题的浅灰背景；只调整现有 CSS 与真实 Electron 视觉契约，不变更供应商行为和列表信息。
- [x] 顶部工具区、分组标题改为白色吸顶遮挡，刷新和帮助图标统一为 14px，帮助图标 hover 不再铺底色；焦点轮廓、tooltip 和滚动遮挡保留。
- [x] 当前快照完成 `npm run check`、Vitest **146/146**、真实 Electron **127/127**（五档窗口，**195** 张截图）；主代理实际查看 1500×960、1024×720、390×610 供应商页截图，`git diff --check` 通过。
- 证据/状态：见 [供应商页背景清理](../docs/validation.md#2026-11-14-供应商页背景清理)。当前为 `main@42c374c` 加未提交工作区，未提交、未推送；独立审阅、VoiceOver、Windows/Linux、真实键盘遍历和用户人工验收未执行。

## CHG-20261114-browser-supervision-plan：日常浏览器中的监督与介入方案

- 类型/授权：大需求的规划阶段；用户经 wayfinder 确认复用日常浏览器及登录态、应用内只读实时画面、真实浏览器人工介入、启动任务不弹出或激活浏览器、保留关键截图，工具沿用现有做法并可结合结构化动作；交付排序交由主代理提出。未授权本轮实施或连接真实浏览器。
- [x] 将已确认输入与尚待决定的边界分开，建立[本地决策地图](../.scratch/browser-agent-supervision/map.md)及四个子决策。依 local-markdown tracker 使用 `.scratch/`；此前提及 `work/wayfinding/` 的地图并未创建，OpenSwarm 调研按用户要求不写入地图。
- [x] 记录用户最新范围：Chrome 优先；同时支持交付已有页面及应用内直接输入目标、由 Agent 创建后台页从零执行。具体决定与执行建议见[范围决策记录](../.scratch/browser-agent-supervision/issues/05-multi-browser-scope.md#comments)，不代表浏览器能力已实现。
- [x] 整理已确认的连接/页面范围与人工交接，收敛工具/恢复边界、最小交付证据，再形成正式规格并同步拥有文档。决策细节与依赖仅在地图子条目维护。
- 本次检查：两轮分别由一名只读机制代理核对入口/恢复与实际 worker/CLI 停止边界；主代理补充连接/目标代次、重绑定、停止与未知结果、重试及截图触发草案，更新交付排序与六类合成页验收。未运行应用或测试，不记为技术通过。
- 最新确认：用户在四类剩余决策及推荐之后回复“都按建议，继续梳理方案”，确认受控动作方向、两次自动恢复与累计预算、截图隐私/本地保留/任务删除清理，以及先当前平台单配置验证后定支持矩阵；[来源](../.scratch/browser-agent-supervision/issues/03-agent-execution.md#已确认取舍--2026-11-14)。已同步四份草案，并准备[六项受控技术验证方案](../.scratch/browser-agent-supervision/issues/04-delivery-evidence.md#受控技术验证方案--2026-11-14)。一名只读 workflow 代理静态核对真实源码：现行人工等待后会恢复整段超时/重置部分轮数，删除任务未同步清理数据库外文件；已记录缺口，不算修复。主代理复用 spec-driven-development 与 UI-quality/现有 DESIGN，仅同步政策未制作视觉。10 个规划文件链接/锚点及 diff 格式检查通过，源码/测试/依赖无 diff；没有运行原型或测试。
- 技能衔接：用户调用 using-agent-skills 后，实际加载并沿用 spec-driven-development；已准备[能力职责与依赖表](../.scratch/browser-agent-supervision/issues/04-delivery-evidence.md#proposed-capability-map--2026-11-14)。已形成 [Chrome 接入草案](../.scratch/browser-agent-supervision/specs/chrome-access.md)（CA-01～08）、[Agent 执行草案](../.scratch/browser-agent-supervision/specs/task-execution.md)（TE-01～40）、[任务监督草案](../.scratch/browser-agent-supervision/specs/task-supervision.md)（TS-01～10）及[人工交接与恢复草案](../.scratch/browser-agent-supervision/specs/human-resume.md)（HR-01～12）。执行草案细化两入口循环、派发门禁、工具/业务/停止分别核验及数据兼容；监督草案沿 DESIGN 基线补充状态矩阵、宽窄内容线框、只读/帧来源与关键截图建议；交接草案明确停止确认、未知结果单独核对、明确继续后重新观察、请求去重与取消竞态，以及断连/关页/重启恢复。撤销交接意图不自动恢复执行。受控动作与截图政策、两次恢复和累计预算已获本轮明确确认；约束方法、预算持久化/帧参数、清理实现与最终视觉/原型待验证设计。此前单独“继续”未视为收权批准，本轮依据四项推荐后的“都按建议”更新；仍未展开代码实现或运行原型。
- 草案验证（main@10e5ff7 工作区）：chrome-access、task-execution 和 task-supervision 各完成一轮 workflow 只读审阅，范围分别为接入所有权/命令、执行门禁/未知结果及监督状态/隐私/交互，均未报告可确认的契约问题。执行审阅附带自动分类器超时提示，不将其计为额外安全审查；监督审阅实际读取 UI 技能、DESIGN 与 UI/前端/交互规范，不含源码审计或视觉验收。human-resume 另完成一轮只读 workflow 审阅，核对停止、未知结果、重复请求/取消竞态与前置草案、设计/交互规范，未提出具体契约问题；未检查源码或运行行为。主代理检查 10 个规划文件的本地链接与标题锚点均无失效，`git diff --check` 通过，源码/测试/依赖路径无 diff。此次为文档审阅，不是实现、安全隔离或运行通过。
- 受控接口细化（2026-11-14）：按用户要求在现有执行草案新增[模型动作/宿主派发/去重/错误契约](../.scratch/browser-agent-supervision/specs/task-execution.md#受控动作接口细化)及[停止请求/证据/核对通道](../.scratch/browser-agent-supervision/specs/task-execution.md#停止接口与优先级)，补充 TE-13～20，V-03 已链接。实际应用 api-and-interface-design 技能；一名只读源码核对代理确认当前仍是任意 Python/CLI cancel 路径，一名独立只读契约审阅代理未提出需修改问题。未做适配器原型、运行或安全隔离验证；实际 schema 大小限值、适配器可靠收敛和持久化/传输边界仍需设计实证。文档链接/锚点与格式检查、源码基线检查见本轮交付，不将审阅记为技术通过。
- 适配器与账本细化（2026-11-17 接续）：沿 api-and-interface-design/spec-driven-development，新增[适配器能力/收敛回执](../.scratch/browser-agent-supervision/specs/task-execution.md#浏览器适配器能力与收敛回执)、[动作账本/事务/崩溃恢复](../.scratch/browser-agent-supervision/specs/task-execution.md#动作账本与恢复持久化)和 TE-21～28，V-03～05 引用已同步。普通账本只保存脱敏摘要与 HMAC 指纹；密钥故障拒绝新派发但仍可停止，Pi JSONL 原参数残余副本明确保留为缺口。只读源码调查确认 executionId 未贯穿 IPC/CDP、daemon shutdown/清理不能证明 drain、worker close 的 allSettled/清引用不能证明停止，以及当前 v8 尚无通用旧库迁移器。上轮 workflow `wf_4445df4d-eff` 两路均因 429 额度中断，journal 没有完成结果，审阅未完成；本轮 `wf_6d3d074b-7ad` 两路独立审阅加逐项反驳核验共 5 名代理全部完成，去重确认两处草案缺口：JS 上下文销毁不能证明目标级输入收敛；替代页面不能绕过 Session 停止未确认。已收紧销毁证据与候选页语义并同步 TE-23/24；这些是规划修订，不是运行缺陷已修复。另澄清执行参数来自本次内存输入、账本仅提供身份/指纹，report 持久化后仍重新检查发送门。最终稿 `wf_8081361f-3b0` 由一名干净上下文代理完整阅读执行/接入/人工恢复三稿，交叉核对工程、后端、文档、测试及缺陷规范，实际应用 ponytail 最小审阅范围，未发现新的具体契约问题；未编辑、未运行或联网，不是安全隔离/运行验收。主代理对改稿后的 12 份 Markdown 检查 209 个本地链接/锚点、TE-01～28 连续性、10 个规划文件空白、`git diff --check` 及 tracked/untracked 修改范围，全部通过，源码/测试/配置/依赖无改动。Context7 核对 Electron v44.9.3 官方 safeStorage 文档（项目声明 ^44.9.0），将 macOS 钥匙串提示/签名、Linux basic_text 拒绝、显式准备阶段解锁及密钥不可用错误语义补入草案；仅文档依据，无本机密钥操作/实测。
- 累计预算细化（2026-11-17）：按用户要求，沿 api-and-interface-design/spec-driven-development 在执行草案补齐[任务账户/活动边界](../.scratch/browser-agent-supervision/specs/task-execution.md#累计预算的所有权与快照)、[滚动预扣/租约](../.scratch/browser-agent-supervision/specs/task-execution.md#持久化预扣与有期限执行许可)、[事务与消息](../.scratch/browser-agent-supervision/specs/task-execution.md#预算记录与事务)、[明确追加](../.scratch/browser-agent-supervision/specs/task-execution.md#明确追加与竞争顺序)及旧数据/重启兼容，新增 TE-29～40，V-05 和 human-resume 预算引用同步。时间按活动区间并集，已确认/异常保守消耗分列，5 秒滚动预扣为待原型验证工程候选；SDK 轮数、单步两次恢复分别持久占用，不因换 Run/继续/重启补满。workflow `wf_bed45fb9-b79` 两名只读代理完成计时/安装SDK 1.3.0及存储/恢复调查，实际应用 repository-research；确认会话 subscribe 不 await、公开 prepareRequest 可组合但须保留路由/投影、三层现行补满、重启待办/新 Run 写入分离及 v8 历史不可普遍重建。主代理另经 Context7 核对 Pi v1.3.0 官方 prepareRequest/Agent.subscribe 文档；没有供应商网络或模型调用。独立审阅 `wf_b3baa539-868` 一名干净上下文代理完整读取执行/交接/交付条目，实际应用 ponytail，按时间线/算式检查预扣、退款、等待/失联、最后一轮、恢复占用、追加与旧库，未报告具体契约缺陷；仅文档一致性，不是实现/运行通过。首次提交因分类器不可用未启动，稍后重试完成；完成结果附分类器超时提示，主代理核对 journal 及完整工具轨迹，确认实际仅 git/rg、Read、Skill 和结构化报告，无写入/联网/运行；不记为额外安全审查。主代理对 12 份 Markdown 检查 218 个本地链接/锚点（含显式 HTML ID）、TE-01～40/CA-01～08/TS-01～10/HR-01～12 连续唯一、10 个规划文件空白、`git diff --check` 及源码/测试/配置/依赖基线，均通过；首次内联检查漏识别需求文档的 HTML 锚点，补齐检测后复核通过，未修改需求锚点。一次 rg 调用遇本机 CLI 原生程序缺失，未安装/修环境，改用独立 Python 只读核对轨迹完成。累计预算契约及全部新验收场景仍未实施/运行，5 秒候选、SDK/租约自主到期和休眠恢复待受控技术证据。
- 接入与停止验证细化（2026-11-17）：按用户要求，沿 spec-driven-development/api-and-interface-design 在[现有交付条目](../.scratch/browser-agent-supervision/issues/04-delivery-evidence.md#接入与停止的受控验证细化--2026-11-17)新增 V01-01～08、V03-01～10 共 18 组场景及必测变体；列明真实宿主/外部替身/单配置 Chrome 分层、资源所有权、三组合成页、B1～B5 握手屏障、逐来源/命令停止证据、观察器校准与非干扰对照、脱敏证据包及 failed/blocked/inconclusive 判据。预期 unconfirmed 负例与真实输入已收敛分别判断，用户指定手动关页与应用关闭分别记录，不换任务/库掩盖旧发送源。workflow `wf_a046bd5a-2a2` 一名只读代理完成观察证据设计，仅阅读规格/规范并给建议；没有实现或运行探针。一名干净上下文只读代理完成交付/接入/执行/人工恢复四稿与文档/测试/协作规范交叉审阅，发现同代次适配器回执重复/乱序/跳号/错误归属尚未成为必测变体；主代理核对执行规格回执/持久化条款后，在 V03-02 补齐真实 report 入口负例、正常连续回执对照、账本/事件/后续派发判据。原审阅者只读复核修订，确认该规划覆盖缺口已补齐；未作源码、安全隔离、技术运行或人工验收。主代理对修订及状态入口检查 12 份 Markdown、224 个本地链接/锚点、TE-01～40/CA-01～08/TS-01～10/HR-01～12 与 V01-01～08/V03-01～10 连续唯一、10 个规划文件空白/不可见字符、tracked/untracked 范围及源码/测试/配置/依赖基线，均通过；`git diff --check` 通过。本片仅编辑交付条目及 todo/handoff，既有 bugs 与其他规划保留，无运行资源、认证操作、安装、提交或推送。下一入口仍为规划收敛：细化 V-02/V-04～06 与正式规格所需证据，不自动实施或运行测试入口、探针或浏览器。
- 其余关口验证细化（2026-11-17）：按用户要求，在[交付条目的新节](../.scratch/browser-agent-supervision/issues/04-delivery-evidence.md#其余关口的受控验证细化--2026-11-17)补齐 V02-01～08、V04-01～10、V05-01～16、V06-01～10 共 44 组场景/必测变体，与前轮合计 62 组，均为 not_run。新增 B6～B9 帧提交/恢复/预算/文件屏障、候选参数定稿前置、合成资源/删除边界、分层证据与同快照组合判据。沿用 spec-driven-development/api-and-interface-design；主代理实际读取 UI-quality 及 DESIGN、UI/前端/交互规范以设计只读画面、键盘/焦点及响应式验证，没有制作或运行界面。预算设计由一名只读代理读取执行/恢复/交付草案和规范，实际应用 documentation-and-adrs，提供 16 组候选，主代理压缩整合；未写文件或运行。一名干净上下文代理完成新增四关口及前段依赖、四份规格与文档/测试/协作/UI规范的独立只读审阅，实际调用并读取 UI-quality；发现删除链缺少独立的归属篡改/链接竞态负例。主代理核对监督/执行草案的仅清所属约束，在 V06-08/09 增真实 cleanup 入口拒绝变体、B9 检查后替换、首次清理/显式重试及 T2/哨兵原对象与摘要保留判据；原审阅者只读复核这两行，确认原规划覆盖缺口已补齐。审阅及定点复核完整完成，无工具失败，未查源码或运行，不能证明清理实现安全。代理报告未自动送达主代理，最终读取其已完成的本地报告及定点结论取得证据，不凭 idle 状态推测结果。主代理对修订稿及状态入口检查 12 份 Markdown、240 个本地链接/锚点、四类规格 ID 与六关口场景连续唯一、全部显式 ID 引用范围、62 行表结构、10 个规划文件空白/不可见格式、tracked/untracked 范围及源码/测试/配置/依赖基线，均通过；`git diff --check` 通过。表结构检查初版误设五列，按各表实际四列表头修正检查器后通过，未改文档迎合检查。仅编辑交付条目与 todo/handoff，未实施/运行、连接浏览器、读取真实认证/任务数据或删除资源；未安装、提交或推送。
- 正式规格与状态原型方案（2026-11-17）：按用户要求，新增[正式化与原型方案](../.scratch/browser-agent-supervision/formalization-and-prototype.md)，并在[交付入口](../.scratch/browser-agent-supervision/issues/04-delivery-evidence.md#正式规格与状态原型入口--2026-11-17)链接；列出 PRODUCT/需求/四能力模块/工作区/Pi/worker/数据字典/架构/词汇/DESIGN/验收的唯一归属与旧条款替代范围、目标/现状/候选/验证层级，拟正式模块尚未创建，未分配新 REQ 或同步正式基线。沿用 spec-driven-development/api-and-interface-design；实际读取 UI-quality、设计基线参考及 DESIGN/UI/前端/交互规范，查看 taskspace-first 桌面/窄屏历史参考图，仅借视觉分区，不恢复旧项目/模板/Coordinator/多卡；unified-task-space 只读索引，未查看图片/打开 HTML。方案含多维宿主事实与资格、宽窄文本线框、SP-01～16 合成状态、四条演练路径及五档窗口/键盘/IME/草稿/焦点要求，区分停止与业务未知、预览与业务观察、查询与新派发、追加与继续；没有制作或运行可操作原型。独立只读代理完成方案、四草案、六关口及相关正式来源/规则交叉审阅，发现 REQ-015 工具/权限验收替代漏项及 SP 验收编号偏移；主代理核对正式来源，补保留固定 skill/不扩权和旧路径披露义务、明确新模式受控装配验收，并按实际语义修正 SP 引用。原审阅者只读定点复核正式归属段和 SP-01～16，确认两项文档问题均已收口，无残留具体问题；完整审阅与复核无工具失败，两次宽检索输出截断后已用定点 Read 补足依据，未查源码或查看视觉材料，不是实现/视觉/运行或人工验收。主代理对最终 13 份 Markdown（11 个规划文件及 todo/handoff）检查 275 个本地链接/锚点、CA/TE/TS/HR/SP 与 62 组场景的连续唯一/范围、428 行表格和空白格式、tracked/untracked 范围及代码基线，均通过；`git diff --check` 通过。上述是文档修订，不是实现或运行修复。只编辑新方案、交付入口及 todo/handoff，保留原 bugs 与其他规划；未启动应用/Chrome/模型、运行测试、连接浏览器、读取真实认证/任务库、安装/删除/提交或推送。
- 正式同步与状态文本方案已完成（2026-11-17）：新增 REQ-030，同步 PRODUCT、工作区、架构、术语、Pi/worker、人工验收、DESIGN 与文档入口；四能力正式规格现覆盖 CA-01～08、TE-01～46、TS-01～20、HR-01～18，数据字典集中目标字段/关系/保留且实际 schema 仍 v8。SP-01～16 与四条合成路径为文本方案，未制作/运行可操作原型。六关口正式迁入 docs，62 组全部 not_run；新增 Run 映射、saved/rejected、SDK 等待升级、证据生产代次、文件分阶段与清理墓碑均已有目标验收追踪。scratch 六份原稿以迁移头 + details 冻结保留，地图/相关 issue 指向正式所有者。正式化 workflow `wf_69c1d9ec-eaf` 首轮 429 后以 Sonnet 续行完成两个独占分支；独立审阅 `wf_8f3d1217-902` 两路完整完成，主代理核实并修订其全部具体发现；定点复核 `wf_a7674b86-e48` 两路完成，Run/数据无剩余具体缺陷，监督侧最后两条 TS 反向引用已补。最终机械检查覆盖全部 33 个变更 Markdown 的本地链接/锚点、表格、连续唯一 ID、62 组场景、六份 details、迁移验收保留、空白/不可见字符及变更范围，`git diff --check` 通过；所有变更均为 Markdown，无源码/测试/配置/依赖修改。以上是文档审阅与静态检查，不是技术运行、安全隔离、视觉或人工验收。
- 实施拆解已完成（2026-11-17，仅计划）：在[现有计划追加 REQ-030 实施段](plan.md#req-030-实施拆解2026-11-17仅计划)，保留首版全部历史项，并将首版删库/假数据表述限定为原阶段历史授权。新拆解含依赖图、22 个 Medium 任务、逐任务验收/验证/依赖/预计文件和 10 个检查点；第一片 F1～F9 以 V01 八组 + V03 十组共 18 组真实关口为出口，后续依次是从零闭环、已有页交付、完整人工恢复。已定点核对当前 `browser_exec`、worker cancel/close、CLI/daemon/launcher、resident 与 Workbench 生命周期；它们仍不满足新停止证据。一名干净上下文只读代理首审提出四项计划缺口：F3 正向派发早于完整预算、证据产生到安全清理之间的删除窗口、继续/追加缺 Electron IPC、F1 迁移漏外部历史文件与副作用探针；主代理逐项修订后，同一代理定点复核确认四项收口，仅发现 F8 的旧 H1/H2 引用，已改为 H1/H4。主代理另核对固定 27 个 channel 的现有测试，将原 H2 拆成宿主 IPC/catalog 与 Renderer 窄 API 两片，避免单片静默超过约 5 个文件；同一代理再次定点复核，确认拆分、编号、依赖及 todo/handoff 一致，无影响当前计划的旧引用。上述均为静态文档审阅和计划修订，未编辑源码或运行；本轮只改 plan/todo/handoff，未改源码/测试/配置/依赖，未运行测试、构建、应用、模型或 Chrome，计划完成不等于实施、真实 Chrome 或删除测试已批准。
- REQ-030 实施（2026-11-17）：用户在计划交付后要求“继续下一步”并再次“继续”，据此开始 F1；后续片尚未开始。完整验收与验证见 [plan](plan.md#req-030-实施拆解2026-11-17仅计划)，不得因任务拆小降低迁移、跨层集成、独立审阅或六关口要求。真实 Chrome/模型、真实库迁移和数据删除不在本片运行范围内。
- [x] **R30-F1**：已建立严格动作/身份契约、v8→v9 非破坏性增量迁移和真实临时 SQLite 最小有限许可。最终聚焦 **29/29**、`npm run check`、既有存储兼容 **12/12** 通过；四轮独立审阅发现均已修复或补回归；首次预占版本测试已分别验证 grant/state 门禁变异失败并恢复，覆盖结算原回执、持续撤权、独立 CAS、事务启动失败的跨所有者隔离及固定时钟防到期掩盖。实际结构见[数据字典](../docs/data-dictionary.md#req-030-基础存储映射)，命令/指纹/中断与未覆盖见 [validation](../docs/validation.md#2026-11-17-r30-f1-基础切片已完成)。仅基础切片完成，未装配 Pi/worker 或真实 Chrome；不自动进入 F2。
- [ ] **R30-F2**：显式 Chrome 握手、元数据清单、目标绑定、后台建页及只读观察已有实现。2026-11-20 的四项阻塞缺陷与 DDL 重复已修复，合成测试与临时库回归通过。完整执行门与既有页交付依赖 F3/F5、E1 及宿主装配。[验证命令、审阅与真实探针边界](../docs/validation.md#2026-11-18-r30-f2-接入目标与观察探针有限机制探针完成真实关口未通过)。
- [ ] **Checkpoint F-A**：F1～F2 聚焦验证与独立只读审阅已执行，有限真实机制探针也验证了清单、目标引用和后台建页回执；但阳性观察、活动标签证据、权限拒绝/撤销和完整不激活结论仍未取得。停在 F-A，等待用户手动准备并聚焦独立测试 Chrome 完成校准，不继续 F3。
- [ ] **R30-F3**：实现七类受控动作、原子账本、HMAC 去重和适配器回执门禁。
- [ ] **R30-F4**：实现 converge/detach、StopReceipt 和逐来源/逐命令停止证据判定。
- [ ] **R30-F5**：把同一停止所有者接入暂停、取消、归档、删除、退出与 resident 生命周期。
- [ ] **Checkpoint F-B**：F3～F5 替身/宿主回归及独立审阅通过；无旁路或错误 confirmed。
- [ ] **R30-F6**：实现 Task 累计账户、滚动租约、异常保守结算和持久恢复计数。
- [ ] **R30-F7**：接通真实 Pi SDK 1.3.0 的可等待模型准入与最终发送复查。
- [ ] **R30-F8**：实现 V01/V03 所需的最小继续/追加 Run、待办、预算原子事务，不开放完整人工 UI。
- [ ] **Checkpoint F-C**：真实 SDK await/到期、崩溃结算与继续/追加原子事务就绪，不隐式依赖 H 阶段。
- [ ] **R30-F9**：在单独授权下执行 V01-01～08、V03-01～10 及全部必测变体。
- [ ] **Checkpoint F-D**：第一片 18 组真实关口有完整证据并经用户审阅后，才允许进入 Z 阶段。
- [ ] **R30-Z1**：完善受控模型工具和新观察循环，不回退任意 Python。
- [ ] **R30-Z2**：实现从零执行、独立核验、同一步最多两次恢复与可诊断失败。
- [ ] **Checkpoint Z-A**：无界面执行主链及行动/核验/未知投影通过完整回归与独立审阅。
- [ ] **R30-Z3**：实现有界、只读、不落连续帧的应用内实时画面。
- [ ] **R30-Z4**：实现四类关键截图、敏感抑制和分阶段证据归属；安全清理就绪前禁止新模式永久删除。
- [ ] **R30-Z5**：完成从零入口、五档 Task Space 状态及 V02/V04/V05 本片适用验收。
- [ ] **Checkpoint Z-B**：从零闭环经真实证据和用户确认后，才进入已有页交付。
- [ ] **R30-E1**：实现已有标签页的清单、单页明确授权与交付入口。
- [ ] **R30-E2**：完成已有页断连、撤权、重启、候选页和明确继续恢复及回归。
- [ ] **Checkpoint E-A**：已有页与从零入口均无越权/停止回归，经用户确认后进入人工恢复。
- [ ] **R30-H1**：实现人工交接原 Run interrupted、新关联 Run 与继续原子事务。
- [ ] **R30-H2**：实现继续/追加的严格宿主 IPC、channel catalog 与越权输入回归。
- [ ] **R30-H3**：向 Renderer 暴露继续/追加窄 GoalLeadApi 与 preload 显式桥接。
- [ ] **Checkpoint H-A**：H1～H3 宿主事务、严格 handler、channel 与 preload 回归通过，无通用转发或宿主身份泄露。
- [ ] **R30-H4**：实现 SP-01～16 的完整人工状态、恢复、核对和 SDK 等待升级交互。
- [ ] **Checkpoint H-B**：Run/待办/预算/新观察有真实证据，完成实际视觉及独立 UI/交互审阅。
- [ ] **R30-H5**：在单独删除授权下实现证据保留、任务删除、在途采集隔离与清理墓碑。
- [ ] **R30-H6**：在同一最终快照执行 62 组关口、完整工程门禁、三路独立审阅和人工验收准备。
- [ ] **Checkpoint H-C**：全部实际支持范围和限制可审阅，用户人工验收通过后才标记 REQ-030 已验收；不自动提交或推送。
- 验证/限制：仅文档与只读调查；正式目标不改变源码和真实能力，BUG-0172/0173 状态仍由缺陷台账拥有。不弹窗、不激活、后台取帧与外接浏览器安全清理尚无运行验证。

## 当前已知边界

- 首版没有项目/任务分组、Agent 模板、领域 Agent、Manager、自动委派、多 Agent 并发、Computer Use、实时浏览器预览或人工浏览器接管。
- Task Space 继续按 Participant/Session 渲染卡片并保留定向消息路径，但当前构造只允许一张 Browser Agent 卡片；不能把容器或历史原型说成多 Agent 已实现。
- Browser Use Python 拥有当前 OS 用户权限，不是沙箱；真实账号、敏感提交、私有网络，以及附加文件访问范围或系统级隔离承诺仍须单独设计和授权。
- 当前实际 schema v8 不迁移旧项目/模板库；开发假数据可重建仅属原首版阶段。REQ-030 的目标迁移保留当前数据/证据与独立配置，本轮不授权迁移、重建或清理；模型、Thinking、供应商和认证独立保留。
- 限定本地合成网页的真实模型主链及截图登记已实测；暂停/介入真实模型专项、活动生命周期、VoiceOver、Windows、公网发布、打包签名/公证及用户人工验收仍未覆盖。
- 模型失败已按认证、额度、网络/供应商、主动中止和未知原因分类；真实失效认证的恢复链已验证。真实额度、断网/5xx、主动中止仍未做真实供应商复验。

## 历史完成记录

2026-11-09 至 2026-11-11 的任务空间导航、shadcn/ui 迁移、视觉验证、六项 BUG 修复及旧多 Agent/项目方向的历史证据继续保留在 [validation](../docs/validation.md)、[历史任务档案](todo-history-2026-11-09.md)、ADR 与 Git 历史中。它们不再定义 schema v8 或当前通过条件。

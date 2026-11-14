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

## 当前已知边界

- 首版没有项目/任务分组、Agent 模板、领域 Agent、Manager、自动委派、多 Agent 并发、Computer Use、实时浏览器预览或人工浏览器接管。
- Task Space 继续按 Participant/Session 渲染卡片并保留定向消息路径，但当前构造只允许一张 Browser Agent 卡片；不能把容器或历史原型说成多 Agent 已实现。
- Browser Use Python 拥有当前 OS 用户权限，不是沙箱；真实账号、敏感提交、私有网络，以及附加文件访问范围或系统级隔离承诺仍须单独设计和授权。
- schema v8 不迁移旧项目/模板库。当前开发数据可重建；模型、Thinking、供应商和认证独立保留。
- 限定本地合成网页的真实模型主链及截图登记已实测；暂停/介入真实模型专项、活动生命周期、VoiceOver、Windows、公网发布、打包签名/公证及用户人工验收仍未覆盖。
- 模型失败已按认证、额度、网络/供应商、主动中止和未知原因分类；真实失效认证的恢复链已验证。真实额度、断网/5xx、主动中止仍未做真实供应商复验。

## 历史完成记录

2026-11-09 至 2026-11-11 的任务空间导航、shadcn/ui 迁移、视觉验证、六项 BUG 修复及旧多 Agent/项目方向的历史证据继续保留在 [validation](../docs/validation.md)、[历史任务档案](todo-history-2026-11-09.md)、ADR 与 Git 历史中。它们不再定义 schema v8 或当前通过条件。

# Wick V1 → V2 迁移记录

## 迁移总览

2026-12-26 首次盘点。V1 封板基线为 `9e393d049f5ff3be81174ab618499679f6877e6c`。M2 验收版为 `0.2.0-m2.0`（`54d1809bf470`）。2026-12-31 更新至 M3 语音、按消息看屏和 Esc 中断开发版。

- **本地验证方式**　2026-12-29，V2 真实窗口回归默认由 [Tart 命令](README.md#隔离回归) 在 `wick-test` 中串行执行。主机保留构建和无窗口测试。自动验证与真机验收分开记录。
- **当前阶段**　M3 首版在 `57c9493e` 上接入 [macOS 语音输入与播报](README.md#macos-语音输入与播报)。按语音快捷键（默认左 Option）打断朗读，长按启用本机中文识别，松开将最终文本提交至原 Home。取消不留原音、不发消息。已接入[语音与文字看屏](#屏幕截图与消息关联v17v31v47)。[Esc](#esc-中断当前操作) 可取消输入、停止播报或停止执行。[输入字幕](#实时输入字幕)默认关闭。模型下载和付费语音 API 留待后续。M2 验收不覆盖本次改动。
- **界面与图标**　[设置主窗和灵动岛恢复灰色背景](#设置主窗和灵动岛恢复灰色背景)。收起时保留三种状态和动效。新版外观待人工验收。
- **M2 阶段回顾**　2026-12-30，用户确认 [M2 整体验收通过](M2-SUMMARY.md)。文字对话与语音播报共用一个长期 Home。灵动岛可以发消息、插话、停止、回看和复制。已发布的完整回答默认由本地 MeloTTS 朗读。重开后沿用 Pi 上下文，保留未完成轮次的用户消息与状态。空闲时不向模型服务商重发上下文。没有接入看屏、录音、工具、后台任务或工作台。
- **M1 阶段回顾**　点击顶部菜单栏图标或 Dock 图标优先恢复已有设置窗，没有设置窗时唤起灵动岛，从岛上完成激活、编辑本页草稿、连接服务商、选择多模态模型和主动测试文字连接。三项权限已齐但未选模型时，只显示「设置模型」主操作，选好后显示空会话插画、底部草稿框和右上角设置入口。用户确认的银蓝曲线已打入独立开发包（682624e99d81）。登录保存后立即展示已连接，模型列表后台加载，可单独重试。权限页只保留原三项引导，已打开的模型设置不因撤权中断。三项权限均有引导，麦克风通过系统开关授权，原宽引导条只放在设置窗口外。M1 仅支持草稿，M2 已接入发送。
- **V02、V03、V06、V08、V09、V15、V30、V31、V47 启动、权限与长历史性能优化**　独立签名包 `v2/release/wick-perf-10x/Wick V2.app`（`e967acacdf40`）。启动查模型状态改为纯 JSON + 静态索引快路径（由 `check-pi-sdk` 校验一致性并含 OAuth `requireLocalAuth`），首次 `send` 按需加载宿主；`wick-helper` 屏幕查询与建窗并行并在首次定位前 `await` 避免跳变；权限校验采用 300 ms 仅正向突发缓存（主动交互 `hover`/`pinned`/`send`/`copy`/`read-aloud`/`stop` 仍强制实时探测，切焦与辅助功能通知立即失效）；`diskAnswer()` 改尾部定长深度校验、`prepare()` 改单次 JOIN、每轮使用静态资源加载器配全新 `createExtensionRuntime()` 并记忆化消息项；保留 MeloTTS 女声，空闲回收延至 10 分钟。最终交替对照中，`island:model-status` 从 135.7 降至 1.89 ms（71.8x，签名包 0.5 ms），启动阶段主进程停顿从 135 降至 0 ms，启动到首次悬停可输入从 559 降至 392 ms（-30%），热态单轮媒体权限探测从 24 次（263.6 ms）降至 6 次（86.6 ms）、出字从 105 降至 41 ms（-61%），1,000 轮尾部验盘 0.34 ms（27.4x）。双轴独立审阅 7 项问题及复审（`PASS+NOTES`）建议均已闭环；442 项 Node 测试、9 组 TEAR 各 300 轮、8 项预览 Electron 回归及独立签名包冷启/Pi/语音验证全部通过，待人工验收。[测量与验证记录](../work/verify-evidence/wick-perf-10x-20261229/README.md)
- **V02、V03、V06、V08、V09、V10、V15、V30、V45 石墨灰与 B 版对话**　独立签名开发包 `ddba136b877f`。完整回答保留阅读起点，思考和失败就地反馈。设置区分凭据与文字测试，模型目录可单独重试，全停用后可直接恢复。最终串行回归 435 项通过，9 个 TEAR 模型各 300 轮通过。签名包留存 241 张截图，外部编辑器插入点一次偏移，连续两轮复测通过，原因待查。[本轮验证](../work/verify-evidence/wick-native-20261228/README.md) · [全窗口对照](../work/verify-evidence/wick-native-20261228/compare.html)，待人工验收。
- **V03、V08、V09、V15、V30 首次展开与输入**　开发包 `6f8811a63c3a` 在权限齐全后读取本地模型状态，已配置空对话一次展开到位。输入时只刷新输入区，发送和播报减少重复读取。五组新进程对照中，启动至可输入中位数从 1046 降到 766 ms。首次运行和个别长帧仍需关注。该包使用单行输入框，待人工验收。[版本、测量与验证](../work/verify-evidence/wick-perf-7f48xt/README.md)
- **V09、V11、V30、V45 设置分类和消息气泡**　开发包 `fdd620f4368a`。应用设置导航使用「模型」「对话」两个分类，窄窗顶部横排。服务商归模型页，文字操作悬停只变底色。恢复左右双侧气泡，保留多行编辑。替代上一版的服务商侧栏与无边框回答，OpenCode 请求逻辑不变。[隔离验证](../work/verify-evidence/wick-nav-1798466075150/README.md)，本轮待人工验收。
- **V09、V30 对话与模型设置重构（上一版）**　开发包 `8cac8725c6b0`。宽窗使用服务商列表和默认模型双栏，窄窗和首次连接使用单栏。回答可用整行，多行草稿支持 Shift + Enter。OpenCode Go 和 OpenCode 通过 Pi 携带随机会话标识。每次连接测试单独生成，Home 按服务商、连接版本隔离。已验证 [Pi 请求头与窗口交互](../work/verify-evidence/wick-vibe-1798464351721/README.md)，真实 OpenCode 复测和本轮人工验收待完成。
- **V09、V30 模型错误**　开发包 `0.2.0-m2.0`（`3e2154abe9e3`）在设置、灵动岛和对话记录说明失败原因与处理方法。设置和对话可展开查看已识别的错误码。文字测试失败时当前服务商显示警告。该版保留 OpenCode Go 原请求方式，后由上方重构版替代。摘要请求遇到 HTTP 400 或 404 时，原文仍能放入就继续回答，否则提示上下文超限。[隔离验证](../work/verify-evidence/wick-errors-31UlV1/README.md)使用模拟响应，待人工验收。
- **V09、V15 展开对话**　开发包 `0.2.0-m2.0`（`f4b1c9914272`）移除展开时的播报提示和停播按钮，以及所有回答旁的朗读、复制按钮。保留自动播报、收起时的停播和用户消息的复制入口。回答可选中文字复制。预览和签名包窗口回归、Home、中断和 36 项语音检查通过，待人工验收。[隔离验证](../work/verify-evidence/wick-quiet-WRtMaX/README.md)
- **V02、V03、V09、V10 结束提示**　开发包 `0.2.0-m2.0`（`8c7c082c0323`）。收起时仅进行中的状态持续显示。结束提示共用 3.5 秒计时，报错在刘海或胶囊下方显示原因，保留静音系统通知。替代上一版刘海两侧的失败提示。已用模拟产物验证文件名与剩余数量。真实产物、后台任务和人工验收待完成。[隔离验证](../work/verify-evidence/wick-results-3zVzvt/README.md)。
- **V03、V09、V30 操作精简**　开发包 `0.2.0-m2.0`（`2bb7c1da3718`）移除单独的图钉和「撤销更改」。点击输入框或标题栏空白处保持展开，历史消息操作按需出现。关闭模型详情丢弃未保存的勾选，取消断开保留草稿。380 项 Node 测试、9 组 TEAR 各 300 轮、预览和签名包窗口回归通过。[隔离验证与审阅](../work/verify-evidence/ux-fZCP2k/README.md)。本次改动待人工验收。
- **V02、V03、V09 收起状态**　开发包 `0.2.0-m2.0`（`457aeaf8cb1d`）按用户确认的方案，用[3.5 秒提示和静音系统通知](../work/verify-evidence/home-failure-20261228-4KL5z3/README.md)替换[此前的常驻失败短线](../work/verify-evidence/compact-state-20261228-OrJMP5/README.md)。两侧不拦截鼠标，点通知可定位到失败轮次。379 项 Node 测试、9 个 TEAR 模型各 300 轮通过。真实通知授权、投递、冷启动点击及跨屏菜单操作待人工验收。
- **V30 模型批量勾选**　根据用户反馈，[单按钮](../work/verify-evidence/provider-toggle-20261228-HlkamQ/README.md)取代[原双按钮](../work/verify-evidence/provider-bulk-20261228-Wob6oB/README.md)。可编辑项都已勾选时显示「全部停用」，否则显示「全部启用」。当前默认模型不参与判断和批量更改。当时沿用保存与撤销，后续由关闭详情取代单独撤销。366 项 Node 测试及 8 个 TEAR 模型各 300 轮通过。开发包 `0.2.0-m2.0`（`da46270e766a`）待人工验收。
- **V30 本地模型回归**　[独立测试命令](README.md#本地真实模型回归)已接入模型链路验收，复用 M1 加固包。默认目录和显式路径均已用同一款本地模型验证。[记录](#本地模型回归)
- **M1 加固**　开发包 `eae3b88c7844`。223 项 Node 测试和 6 个状态模型各 300 轮通过。新增宿主与凭据轮换回归。独立包已用本机 Qwen3-4B 实测文字及重启。原有 M1 验收记录保留，本轮待人工验收。[复验依据](#m1-本地加固)
- **V2 状态回归（接入时）**　2026-12-27 在 `ddb7c694` 上接入 [TEAR](README.md#隔离回归)。[本地验证](../work/verify-evidence/v2-tear-1798382134637/README.md)通过 218 项 Node 测试和 4 个模型各 300 轮，共 21,600 步。[V2 全量探索](../work/verify-evidence/tear-full-20261227-225537/V2.md)每个模型 10,000 轮，合计 40,000 轮、720,000 步，未发现反例。外部服务、系统权限和窗口使用模拟接口，人工验收状态不变。
- **V30 模型启停（原验收版）**　开发包 `5a91901f97b9`，215 项测试通过。[行内重连](../work/verify-evidence/m1-row-reconnect-20261227/README.md)只在服务商凭据失效时显示，目录与网络故障保留警告，不触发授权。[保存选择](../work/verify-evidence/m1-save-models-20261227/README.md)取代服务商模型勾选的即时保存，关闭或 Esc 放弃修改。默认模型和推理档位仍即时保存。[设置页精简](../work/verify-evidence/m1-less-copy-20261227/README.md)保留操作名称和费用说明，模型切换使用箭头，服务商状态与测试反馈使用图标。[刷新反馈](../work/verify-evidence/m1-refresh-icon-20261227/README.md)使用原位图标与读屏播报，成功不再增加提示行。[详情布局](../work/verify-evidence/m1-provider-layout-20261227/README.md)将刷新目录移至列表上方，勾选框靠左，原登录方式旁的重连入口已移除。[后端与测试](../work/verify-evidence/m1-enabled-20261227/README.md)已支持按服务商连接启停模型。新增模型默认启用，当前默认模型需先切换再停用。[服务商详情](../work/verify-evidence/m1-model-choices-20261227/README.md)原先使用原生复选框，本轮统一接入 Wick 的 Base UI 复选框。
- **M2 确认范围**　2026-12-28 用户取消上下文保温，取代此前允许全局开启 Pi `idle` 的决定。保留正常请求的前缀缓存和历史用量。2026-12-28 根据 Astra 和 Carbon 的独立审阅及用户确认修订。成功轮沿用 Pi 原生插话历史，Home 仅发布最终回答。当时取消失败和中断消息的重试入口。后续仅恢复[最近失败消息的手动重发](#失败重发与模型设置反馈)。[实施规格](M2.md)已整理。2026-12-29 调整中断语义，Pi 保留已接收的输入和终态，模型自行判断后续意图。[应用实测](#m2-home)单列临时探针与正式执行结果。
- **M2 设计预览**　[灵动岛交互原型](design/home.html) 使用预设问答和本地合成语音，已选定 B「连续对话」。模拟重启只保留页内状态，开发与验收进度不变。
- **界面组件**　已选定 shadcn/ui Vega + Neutral，恢复 Wick 蓝色交互强调。新增或重做通用控件时，凡 Base UI 已覆盖的都通过 Wick 组件层使用，见[组件选用规则](../DESIGN.md#v2-界面组件)。M1 已接入 [Wick 组件层](renderer/ui/)，保留柔和灰阶，[搜索和权限引导打磨](../work/verify-evidence/m1-polish-1798380322814/compare.html)已获用户整体认可，专项验收范围见 [M1 Vega 界面](#m1-vega-界面)。
- **盘点进度**　V1 共 48 项，已完成 6 项，部分完成 8 项，未开始 34 项。另有 3 项 V2 新增能力，均已实现。每行按一个可核对的功能范围计数，工作量不同，不折算工期或完成百分比。
- **验收边界**　2026-12-27 用户明确确认 [M1 整体验收通过](M1-SUMMARY.md)，真实账号路径未逐项确认。M1 加固、首次授权和升级保权仍须分别确认。下方各开发包的人工验收状态保留当时记录。语音输入、识别和语音截图留在 M3。后台共享进程和产物范围沿用[已定方案](SPEC.md)，这两项留待后续实施。V2 不导入 V1 数据。开发包默认使用 Apple Development 签名。

## V1 逐步退出

按功能逐项解除依赖。V1 保持封板，清理意向不构成删除授权。V2 不导入旧数据，退役代码时仍保留原认证、设置、模型配置、用量和用户资料。

1. M1-00 已将 Pi 1.12.0 独立锁定在 V2，根目录保留 1.6.0。V2 模型链路不新增对 V1 运行时、安装补丁或适配代码的依赖。其他模块随各自阶段推进。
2. 每项迁移记录旧能力的替代方案或已确认的废弃决定，列出剩余源码、构建、测试和打包引用。当前[主进程](main/index.ts)仍复用 V1 的原生助手和岛布局，[权限模块](main/privacy.ts)引用旧系统设置地址，[构建命令](../package.json)仍调用根目录原生助手脚本。Pi 独立后也不能直接移除这些文件。
3. 对应 V2 能力通过回归和必要的人工验收后，复查调用者、干净构建和独立包运行，记录可回退版本。无剩余依赖的旧模块才列为清理候选。实际移除前单独确认具体范围及封板规则变更，禁止绕过冻结检查。

## 功能迁移记录

功能列描述封板时的能力。备注中的 V2 目标只确定已讨论的行为，整项迁移策略仍可待评估。V 编号对应封板时的功能，N 编号只记录 V2 新增能力。盘点依据为 [V1 使用说明](../README.md)、[宿主操作清单](../src/electron/ipc-manifest.ts)、[设置入口](../src/renderer/settings/SettingsView.tsx)、[数据字典](../docs/data-dictionary.md)及各行链接。V1 测试用于核对功能边界。本次未运行 V1 专项评测。列入清单不代表已决定迁移。

开发、自动验证和人工验收三列只描述 V2。「M2 范围整体通过」仅涵盖 [M2 实施规格](M2.md#范围与交付顺序)列出的部分，未单独验证的场景见[遗留问题](#遗留问题)。`—` 表示暂无对应记录。自动验证的「部分」表示有未覆盖路径，见备注和遗留问题。人工验收的「局部认可」仅指用户在 `8dc544c6` 对应的独立开发包上认可了移除箭头后的激活界面体验。

### 应用、灵动岛与首次使用

| 编号 | 模块 | 功能 | 迁移策略 | 开发状态 | 自动验证 | 人工验收 | 备注与依据 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| V01 | 应用 | 冷启动、Dock 激活、二次启动与菜单唤起灵动岛 | 复用改造 | 已完成 | 部分 | 待验收 | [V1 窗口](../src/electron/window-shell.ts) · [V2 唤起入口](main/wake.ts)支持 Dock、菜单栏图标和二次启动，优先恢复已有设置窗，否则复用原岛并保留草稿。应用菜单和托盘右键菜单支持显示与退出。[菜单测试](test/wake.test.mjs)覆盖命令接线，系统图标实点待验。[验证记录](../work/verify-evidence/m1-dock-20261227-164358/README.md) |
| V02 | 灵动岛 | 透明顶层窗口、刘海与无刘海布局、显示器变化时定位 | 复用改造 | 已完成 | 部分 | 待验收 | [布局与屏幕事件](main/index.ts)复用原生助手与布局计算，收起时短文字和动效分居摄像头两侧，每侧最多 64 px。无刘海时沿用静息尺寸。错误和产物提示向下延展，提示区不拦截点击，跨屏实机待验。[本轮界面](#设置主窗和灵动岛恢复灰色背景)收起保持黑色，展开过渡到石墨灰。 |
| V03 | 灵动岛 | 悬停展开、点击固定、收起、焦点释放与透明区穿透 | 重建 | 已完成 | 通过 | 待验收 | [状态机](core/island.ts) · [回归](../test/wick-v2.test.ts)覆盖收起后抑制重开。停留约 400 毫秒展开。直接单击可固定并输入，Esc 或箭头收起。[失败态回归](scripts/home-journey.mjs)检查菜单与提示区穿透、焦点、超时恢复和展开后不再提示。打开模型设置即收起，加载失败留在原处重试 · [Vega 岛面](#m1-vega-界面) · [灵动岛状态转换](test/island.tear.ts) · [静止时降频](#m1-本地加固) · [首次展开耗时](../work/verify-evidence/wick-perf-7f48xt/README.md)。[本轮界面](../work/verify-evidence/wick-native-20261228/README.md)　悬停与固定展开共用新岛面，减少动态效果时停用过渡。 |
| V04 | 灵动岛 | 全局文字唤起、语音与听写快捷键录制、冲突处理 | 重新设计 | 部分完成 | 部分 | 纯修饰键及带字母组合的两种松键顺序和短按通过 | [快捷键设置](../src/renderer/settings/HotkeyCompanionSection.tsx) · [按键仲裁](../src/electron/hotkey-arbiter.ts)。V2 支持[录入语音快捷键](#自定义语音快捷键)，全局文字唤起和听写另行评估 |
| V05 | 灵动岛 | 专注或投屏时隐藏灵动岛 | 待评估 | 未开始 | — | — | [隐身开关](../src/renderer/settings/HotkeyCompanionSection.tsx)与语音响应模式分开 |
| V06 | 首次使用 | 辅助功能、屏幕录制、麦克风状态与授权引导 | 重新设计 | 已完成 | 部分 | 局部认可 | [V1 按需判断](../test/permission-readiness.test.ts)改为[草稿页三项激活](renderer/PrivacyGuide.tsx)，麦克风首次主动请求，后续显示开关引导，权限受限制时单独提示。真实授权待验 · [Vega 权限](#m1-vega-界面) · [权限读取与请求隔离](test/privacy.tear.ts)。[本轮界面](../work/verify-evidence/wick-native-20261228/README.md)　临时拖动条弱化访达快捷键，三项权限页及策略不变。 |
| V07 | 首次使用 | 录屏注册、提示重启与应用重启 | 待评估 | 未开始 | — | — | [V1 原生注册](../src/electron/main.ts)使用 `triggerMacScreenRegistration`，V2 只读状态并引导用户操作 |
| V08 | 灵动岛 | 编辑文字、按会话切换草稿与发送 | 重建 | 部分完成 | 部分 | M2 范围整体通过 | [V1 草稿](../src/renderer/companion/use-island-drafts.ts) · [V2 输入](renderer/index.tsx)在空会话页（[银蓝曲线开发包](../work/verify-evidence/m1-silk-package-20261227/README.md) · [旧版](../work/verify-evidence/m1-empty-20261227/README.md)）底部保留本页一份草稿，未选模型时隐藏，重新选好后恢复，打开或关闭模型设置不丢失，重载或退出即丢弃。V2 悬停直接查看 Home，主动编辑才取焦点 · [Vega 草稿](#m1-vega-界面)。[M2 输入与历史](renderer/conversation.ts)已接入发送、插话和停止，保存失败保留原文。没有多会话草稿切换 · [长历史输入](../work/verify-evidence/wick-perf-7f48xt/README.md)。[本轮界面](../work/verify-evidence/wick-native-20261228/README.md)　插话按轮次分组，多行编辑保留阅读位置。 |
| V09 | 灵动岛 | 抽屉、悬停速览、运行状态、切换关注任务与待处理队列 | 重新设计 | 部分完成 | 部分 | M2 范围整体通过 | [V1 岛内组件](../src/renderer/companion/) · [Home 状态与历史](renderer/home.tsx) · [双侧气泡、多行编辑与回看](scripts/reading-journey.mjs)。已接入思考、停止、失败、中断和播报反馈。可展开查看本次运行中[模型错误](renderer/model-errors.tsx)的诊断信息。[结束提示](../work/verify-evidence/wick-results-3zVzvt/README.md)在 3.5 秒后消失，历史不重播。失败原因向下显示，并沿用[静音通知](../work/verify-evidence/home-failure-20261228-4KL5z3/README.md)。已用模拟通知验证跨页定位，系统投递待验。[阅读时](scripts/reading-journey.mjs)可选中回答文字复制，仅用户消息按需显示复制按钮，悬停回看和分页保持阅读位置。未接入多任务与待处理队列 · [状态刷新](../work/verify-evidence/wick-perf-7f48xt/README.md)。[本轮界面](../work/verify-evidence/wick-native-20261228/README.md)　采用 B 版填充气泡。思考在回答处显示，长答首行可见，主动追问时跟随新一轮。保留历史回看和失败定位。 |
| V10 | 灵动岛 | 岛内审批、交付卡、查看结果与确认收到 | 重新设计 | 部分完成 | 部分 | M2 范围整体通过 | [V1 审批](../src/renderer/companion/IslandApprovalCard.tsx) · [V1 交付](../src/renderer/companion/IslandDeliveryCard.tsx)。[M2](#m2-home)普通回答保持紧凑。[产物摘要](../work/verify-evidence/wick-results-3zVzvt/README.md)已用模拟的文件名验证展示和超时。实际文件生成、打开、审批和任务交付留待后续。[本轮界面](../work/verify-evidence/wick-native-20261228/README.md)　交付摘要仍用模拟文件名，保留后缀和剩余件数。 |
| V11 | 工作台 | 从岛打开工作台或设置，传递目标与草稿并确认接收 | 重新设计 | 部分完成 | 部分 | 待验收 | V2 已可从岛打开单个[应用设置窗](main/settings.ts)，首次打开「模型」页。复用窗口时普通设置保留分类，设置、重连或重选模型回到模型页。未接入工作台或草稿交接。 [岛内交接与回执](../src/renderer/companion/IslandDrawer.tsx) · [工作台](../src/renderer/workbench/WorkbenchView.tsx) · [Vega 首次设置](#m1-vega-界面) |
| N01 | 开发环境 | 终端预览、独立 Wick V2.app 与烟测资料隔离 | 新增 | 已完成 | 通过 | 待验收 | [打包](package.mjs) · [启动说明](README.md)，原 M1 包已在 Apple Silicon 验签和启动。开发签名变更见[复测](../work/verify-evidence/m1-signing-20261227-60270/README.md)，未公证 |
| N02 | 激活 | 草稿页启动锁定、展开复查、撤权或读取失败重新锁定，恢复后保留草稿 | 新增 | 已完成 | 部分 | 待验收 | [页面状态](renderer/index.tsx) · [权限处理](main/privacy.ts) · [设置来源校验](main/settings-ipc.ts)。按用户新决定，设备权限变化影响灵动岛入口，不锁已打开的模型设置。旧版撤权锁定设置的证据不再适用 |
| N03 | 激活 | 系统设置旁的授权引导、拖动预览与单击或回车定位访达 | 新增 | 已完成 | 部分 | 待验收 | [拖动](main/drag.ts) · [定位](main/placement.ts) · [原生跟随](native/settings.swift)。辅助功能与录屏提供拖放，麦克风仅显示图标、应用名与开关提示。[授权验证](../work/verify-evidence/m1-mic-guide-20261227-1798362271665/README.md) · [遮挡修复](../work/verify-evidence/m1-mic-placement-20261227-sidebar/README.md)，麦克风引导保持 350 点原宽，窗口外放不下时隐藏，腾出空间后恢复 · [Vega 引导浮窗](#m1-vega-界面) |

### 语音、现场与操作能力

| 编号 | 模块 | 功能 | 迁移策略 | 开发状态 | 自动验证 | 人工验收 | 备注与依据 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| V12 | 语音 | 按住说话、松开识别、取消、复核草稿或直接发送 | 重新设计 | 部分完成 | 部分 | 按住说话、松开提交、改口、输入字幕显隐及左 Option 配合 Esc 取消通过 | [语音协调](../test/voice-coordinator.test.ts)区分岛、工作台、任务和外部提问。[M3 语音输入](main/dictation.ts)按住说话，松开直接提交，取消不投递。按需开启[输入字幕](#实时输入字幕)，中间结果只在录音时预览 |
| V13 | 语音 | 本地与 Apple 识别、语言提示、原生语音识别权限 | 重新设计 | 部分完成 | 部分 | 待验收 | [语音设置](../src/renderer/settings/VoiceSettingsSection.tsx)，Apple 识别另需授权。M3 首版只用 macOS 端侧中文识别，不额外调用模型润色 |
| V14 | 听写 | 原始转写或智能整理，回填原编辑框且不发送 | 待评估 | 未开始 | — | — | [听写](../src/voice/dictation.ts) · [原生回填](../native/macos-helper/Dictation.swift) |
| V15 | 语音 | 回答播报、回执摘要、语速、打断及正常、专注、静音口令 | 重新设计 | 部分完成 | 部分 | M2 范围整体通过 | [V1 播报摘要](../src/voice/voice-summary.ts) · [V1 语音口令](../src/electron/voice-coordinator.ts)。M2 验收包使用 MeloTTS。M3 使用[系统朗读](main/voice-engine.ts)，按下左 Option 可打断。完整回答先发布，展开时等全文呈现，收起时可单独显示字幕。展开后隐藏播报文字和按钮。提交文字或按 Esc 停播，悬停展开后移出指针或切到其他应用继续朗读。退出不续播。语速、口令和多音色不在本轮 · [播报耗时](../work/verify-evidence/wick-perf-7f48xt/README.md)。[本轮界面](../work/verify-evidence/wick-native-20261228/README.md)　收起时区分旧回答播报与当前失败。 |
| V16 | 语音 | 离线模型选源、下载、取消与删除 | 待评估 | 未开始 | — | — | [模型管理](../src/voice/voice-models.ts)。后续与付费语音 API 一并考虑 |
| V17 | 看屏 | 岛内发送或全局语音提交时匹配目标窗口，按需附当轮画面 | 重新设计 | 部分完成 | 部分 | 语音和打字看当前屏幕通过，自然语言双图对比复测通过 | [V1 自动上下文](../src/screen/auto-context.ts)。M3 语音松键与新发文字均截取指针所在屏幕，按消息编号查看，已看图随原轮回放。重发不截屏 |
| V18 | 看屏 | 手动选窗截图、附图、撤销、随会话保存或仅当轮使用 | 待评估 | 未开始 | — | — | [捕获与暂存](../src/screen/screen-capability.ts) · [保存设置](../src/renderer/settings/ScreenSettingsSection.tsx) |
| V19 | 文件上下文 | 选取或拖入本地文件、暂存、移除与随消息引用 | 待评估 | 未开始 | — | — | [拖放区](../src/renderer/companion/IslandDropZone.tsx) · [文件能力](../src/local/local-file-capability.ts)，区别于长期目录授权 |
| V20 | 桌面 | 观察前台应用、打开应用或网址、辅助功能操作、点击、输入与滚动 | 待评估 | 未开始 | — | — | [桌面控制](../src/desktop/desktop-capability.ts)，仅专属对话可用 |
| V21 | 桌面 | 控制开关、互斥、审批、运行提示与紧急停止 | 待评估 | 未开始 | — | — | [互斥](../src/desktop/desktop-mutex.ts) · [控制提示](../src/renderer/companion/IslandDesktopControlBanner.tsx) |
| V22 | 浏览器 | Chromium 扩展定位、桥接配对、撤销与重启 | 待评估 | 未开始 | — | — | [设置](../src/renderer/settings/BrowserSection.tsx) · [桥接](../src/browser/browser-bridge.ts) |
| V23 | 浏览器 | 查看日常浏览器标签树、打开或聚焦标签、指定目标并执行网页操作 | 待评估 | 未开始 | — | — | [驱动](../src/browser/browser-driver.ts) · [执行范围](../test/home-handoff.test.ts)，保留用户已有标签和进程 |
| V24 | 网络 | 直接读取网页内容 | 待评估 | 未开始 | — | — | [网页读取](../src/web/web-fetch-capability.ts)独立于日常浏览器连接 |
| V25 | 本地文件 | 文件夹授权与撤销、枚举、搜索、读取和访达定位 | 待评估 | 未开始 | — | — | [授权回归](../test/local-folder-grant.test.ts) |
| V26 | 本地文件 | 写入、编辑、移动、移入废纸篓及备份恢复 | 待评估 | 未开始 | — | — | [文件操作](../src/local/local-file-capability.ts) · [恢复入口](../src/renderer/settings/LocalFilesSettingsSection.tsx) |
| V27 | 命令 | 命令开关、受限执行与沙箱约束 | 待评估 | 未开始 | — | — | [命令能力](../src/local/command-capability.ts) · [沙箱回归](../test/seatbelt-sandbox.test.ts) |
| V28 | 技能 | 添加或撤销目录、刷新、逐项启停与调用 | 待评估 | 未开始 | — | — | [技能注册](../src/local/skill-registry.ts) · [调用](../src/local/skill-capability.ts) |
| V29 | MCP | 导入或编辑服务、测试连接、信任、逐工具启停与调用 | 待评估 | 未开始 | — | — | [管理界面](../src/renderer/settings/McpSettingsBlock.tsx) · [执行](../src/mcp/mcp-capability.ts) |

### 对话、任务、资料与外部交办

| 编号 | 模块 | 功能 | 迁移策略 | 开发状态 | 自动验证 | 人工验收 | 备注与依据 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| V30 | 模型 | 首次配置、服务商认证与断开、连通测试、模型刷新和选择 | 重新设计 | 已完成 | 部分 | M1、M2 与新版界面整体通过，M1 加固待验 | [分类导航和模型页服务商列表](scripts/settings-journey.mjs) · [OpenCode 会话标识及测试恢复](scripts/error-journey.mjs) · [本地模型回归](#本地模型回归) · [本地加固](#m1-本地加固) · [凭据失效时行内重连](../work/verify-evidence/m1-row-reconnect-20261227/README.md) · [设置页精简](../work/verify-evidence/m1-less-copy-20261227/README.md) · [刷新反馈](../work/verify-evidence/m1-refresh-icon-20261227/README.md) · [详情布局](../work/verify-evidence/m1-provider-layout-20261227/README.md) · [模型启停](../work/verify-evidence/m1-model-choices-20261227/README.md)在服务商详情勾选后点[保存](../work/verify-evidence/m1-save-models-20261227/README.md)统一生效。[批量按钮](../work/verify-evidence/provider-toggle-20261228-HlkamQ/README.md)随可编辑项的勾选状态切换，始终跳过当前默认模型。[模型详情](scripts/settings-journey.mjs)关闭即放弃编辑，断开连接与保存位置固定。停用后不可选，重新认证成功后重置。[V2 宿主](main/model-host.ts) · [独立设置窗](renderer/settings-app.tsx)。权限页不设模型入口，已打开的设置窗不复查设备权限。[单入口引导](../work/verify-evidence/m1-single-entry-20261227/README.md)取代原双入口。[首次配置与图标实拍](../work/verify-evidence/m1-setup-icons-20261227/README.md)覆盖灵动岛引导、重试及明暗主题。39 个服务商条目中 38 个使用本地品牌图标，Radius 显示 R。受控两类认证和文字测试已覆盖，真实账号待验。V1 [认证](../src/pi/pi-auth.ts) · [模型设置](../src/renderer/settings/ModelUsageSection.tsx)。V2 以独立锁定的 Pi 1.12.0 从灵动岛引导配置，按认证分支筛选 Pi 原生目录，无自定义地址入口。推理强度直接显示在默认模型下方，初始优先选中档，不设“默认”档。[M2 模型服务](main/model-service.ts)已接入 Home，普通换模从下次新执行生效，账号变更使旧授权失效。后台任务将复用同一服务，不提供逐任务选模。[模型设置原型](design/settings.html)方向已认可，见 [M1 实施与验收](M1.md) · [Vega 模型设置与回调](#m1-vega-界面) · [授权取消与重开](test/interaction.tear.ts) · [设置窗口过期回包](test/settings.tear.ts) · [本地模型加载](../work/verify-evidence/wick-perf-7f48xt/README.md)。[本轮界面](../work/verify-evidence/wick-native-20261228/README.md)　凭据与文字测试分别反馈，目录加载时固定完成与选模位置，窄窗报错时测试按钮不移动。全停用可直接进入管理。 |
| V31 | 对话 | 常驻专属对话、历史、流式回复与失败反馈 | 重新设计 | 已完成 | 部分 | M2 范围整体通过 | [V1 专属对话](../src/renderer/workbench/PermanentChatView.tsx) · [Home](main/home-host.ts) · [消息与恢复](M2-SUMMARY.md)。单个常驻 Home 复用当前 Pi 会话。底层处理流式响应，插话按检查点消费，只发布最终回答。失败、停止和中断保留用户原话及执行状态，排除未发布助手候选。Pi 原生压缩上下文，切换模型和重启后可继续。空闲时不请求模型。暂不删除历史。M3 支持[按消息查看屏幕](pi/voice-windows.ts)。通用工具清理和产物未接入 |
| V32 | 编排 | 主会话批量派发、续接、改派、查询任务和接收回执 | 待评估 | 未开始 | — | — | [编排工具](../src/core/home-orchestration-tools.ts) · [改派与回执](../src/core/workbench.ts)。V2 Home 自主分派，可中途转交，成功后回执，完成后呈现结论 |
| V33 | 任务 | 创建、搜索、筛选、改名、归档、恢复与删除 | 待评估 | 未开始 | — | — | [侧栏](../src/renderer/workbench/TaskSidebar.tsx) · [生命周期](../src/core/workbench.ts)。每个独立任务有自己的可恢复会话，可在任务内生成和查看产物。V2 详情内可直接追问，续接原任务时新增执行 |
| V34 | 任务 | 独立模型与消息、并行运行、暂停、取消、续发与空闲回收 | 待评估 | 未开始 | — | — | [调度](../src/core/execution-scheduler.ts) · [并发回归](../test/chat-lifecycle.test.ts)，V1 后台不能操作浏览器、桌面或再派任务。V2 仅 Home 派发。内部任务共享后台进程，通过主进程的模型服务调用模型。各任务独立持有 AgentSession，可按授权使用独立浏览器，默认不接管日常浏览器或桌面 |
| V35 | 任务 | 回答追问、确认计划、批准或拒绝操作 | 待评估 | 未开始 | — | — | [干预协调](../src/core/intervention-coordinator.ts) · [处理面板](../src/renderer/workbench/InterventionPanel.tsx)。V2 普通任务不强制审批计划，关键歧义由 Home 询问，授权单独处理 |
| V36 | 工作台 | 查看任务详情、执行时间线、提交内容、截图与产物，复核浏览器结果 | 待评估 | 未开始 | — | — | [详情](../src/renderer/workbench/TaskDetail.tsx) · [产物](../src/renderer/workbench/ArtifactGallery.tsx)。V2 详情按工作阶段展示依据与结果，容器待定 |
| V37 | 桌面资料 | 将回答、图片或 Codex 简报放到桌面，置顶、查找、回到来源与引用 | 待评估 | 未开始 | — | — | [资料卡](../src/renderer/material/MaterialPanel.tsx) · [语音查找](../test/material-voice.test.ts) |
| V38 | 桌面资料 | 文字编辑、选区改写、版本恢复、图片批注与保留成果 | 待评估 | 未开始 | — | — | [资料回归](../test/material-library.test.ts)，原回答和原图保持不变 |
| V39 | 个人偏好 | 明确保存全局偏好、查看、编辑、忘记与停用注入 | 待评估 | 未开始 | — | — | [偏好面板](../src/renderer/workbench/CognitionPanel.tsx) · [偏好模块](../src/core/cognition-module.ts)，偏好不授予权限 |
| V40 | Codex | 连接本机服务、确认共享范围与项目目录、初次交办 | 待评估 | 未开始 | — | — | [开发工具](../src/renderer/settings/ExternalAgentsSection.tsx) · [项目解析](../src/codex/project-resolver.ts)。V2 工程开发优先交给已接入的外部 Agent |
| V41 | Codex | 列出会话、打开原生会话、跟进或停止跟进、追加要求与排队回执 | 待评估 | 未开始 | — | — | [会话协调](../src/codex/codex-coordinator.ts)，停止跟进后外部任务仍可能运行。V2 统一协调任务，停止跟踪不等于终止外部执行 |
| V42 | Codex | 托管审批、回答问题、断线只读核对与用户确认重投 | 待评估 | 未开始 | — | — | [审批与重投回归](../test/m1-observation-approval.test.ts)，投递未确认时不可自动重发 |
| V43 | Codex | 核对自报、命令记录、授权文件差异与证据缺口，生成简报 | 待评估 | 未开始 | — | — | [结果核对](../src/codex/codex-verifier.ts)，确认工作目录不授予读差异权限 |
| V44 | 用量 | 查看模型用量，按会话记录并保留历史 | 重新设计 | 部分完成 | 部分 | M2 范围整体通过 | [V1 用量](../src/storage/saved-session-usage.ts) · [HomeStore](main/home-store.ts)。主进程按请求 ID 记录服务商实际返回的用量，新请求区分回答和压缩，保留旧用量。保留停止前已收到的计量。未做用量界面 |
| V45 | 设置 | 主题、减弱动效、窗口及快捷键偏好持久化 | 重新设计 | 部分完成 | 部分 | M2 范围整体通过 | [V1 通用设置](../src/renderer/settings/GeneralSection.tsx) · [持久化契约](../docs/data-dictionary.md#wick-v2-home)。M2 在「设置 → 对话」保存语音回答和回答字幕两个开关。M3 增加独立的输入字幕开关。设置窗启动时跟随系统，临时切换主题不持久化。语音快捷键保存在 Home，窗口偏好未接入。[本轮界面](../work/verify-evidence/wick-native-20261228/README.md)　对话页说明收起时显示回答字幕。 |
| V46 | 诊断 | 定位数据与日志目录、记录错误和脱敏诊断 | 待评估 | 未开始 | — | — | [日志](../src/core/logging.ts) · [诊断回归](../test/doctor.test.js) |
| V47 | 数据 | 会话、事件和附件持久化、启动恢复、升级、任务删除与失败回滚 | 重新设计 | 部分完成 | 部分 | M2 范围整体通过 | [V1 存储](../src/storage/) · [V2 数据字典](../docs/data-dictionary.md#wick-v2-home)。Pi JSONL 保存执行历史，独立 SQLite 保存正式消息、执行与恢复进度。[中断恢复](M2.md#中断恢复协议)按消息 ID 补齐未消费输入，追加执行状态。未打开 V1 任务库。M3 [语音截图](main/voice-scenes.ts)只存内存。手动附件、后台任务、升级和删除另行评估 |
| V48 | 分发 | macOS 应用打包、签名及原生工具与浏览器扩展随包交付 | 待评估 | 未开始 | — | — | [V1 打包配置](../electron-builder.yml)，N01 仅覆盖独立开发预览 |

**历史兼容数据**　[数据字典](../docs/data-dictionary.md)说明旧主动提醒、认知历史表已停止读写和调度。保留表结构不计为当前产品功能，也不授权删除旧数据。V2 全新配置，不导入 V1 数据。原地保留 V1 模型配置、`data/pi/settings.json`、`data/pi/auth.json` 和 `usage_records`。

### V2 验证依据

#### 按住语音键时用 Esc 取消

2027-01-02，V04、V12、V17。用户反馈在签名包 `41666ef3cd7c` 按住左 Option 时，Esc 未取消录音。Home 消息 208 至 211 已提交，执行随后停止。日志没有按键时间。模拟通用助手漏掉取消通知时，单独注册的 Esc 无法处理 Option 和 Esc 的组合，松手仍会截屏并提交。

单个修饰键和纯修饰组合共用 [V2 原生按键检测](native/voice.swift)。检测到 Esc 时先取消，按键计数可以发现两次检测之间的短按，不记录所输入的文字。[语音输入](main/dictation.ts)丢弃取消后的转写。带字母、数字或空格的快捷键继续由 Electron 注册。此次未更改语音识别、对话存储和系统权限。

**自动验证与交付**　2027-01-02，签名开发包 `0.3.0-m3.0`（`11ef00bdece4`）已打开。工程检查、747 项测试、12 组各 300 轮状态验证、Tart 源码与签名包窗口回归、49 项语音回归通过，独立只读审阅未发现阻塞。[验证记录](../work/verify-evidence/ptt-esc-20270102-1514/README.md)包含按键模拟、单键助手启动检查及主机进程核对。四个模拟取消场景均未截图或发送，两次正常松手各发送一次。空闲时约 40 毫秒检查一次，极短点按可能未停播，打字后立即按住也可能被当作组合键而不启动。

**人工验收**　2027-01-02，签名包 `11ef00bdece4`。输入字幕开启，用户确认按住左 Option 说话时点按 Esc 可以取消，随后松手未误发。15:34:58 核对 Home，旧版消息 211 后没有新增消息。该记录验证取消后没有提交。未触发截图由模拟测试覆盖，主机未记录截图调用。

#### 撤销录屏权限与历史图片

2027-01-01，V06、V17、V31、V47。用户在签名包 `74f9a5b46bbd` 关闭录屏权限后，灵动岛仍显示对话。系统拒绝原生助手采集，消息 194 仍提交，回复指出当次截图不可用。日志无法确认旧图是否随这次请求发送。[受控复现](../work/verify-evidence/revoke-20270101-0634/README.md)中，旧授权状态使已查看的合成图进入后续请求。

打包版由[主进程](main/privacy.ts)在独立的[原生进程](native/voice.swift)中检查录屏权限。检测到拒绝或检查失败时清空截图和回放，灵动岛回到三项权限引导。重新授权保留文字和草稿，旧图不恢复。[发图前](pi/voice-windows.ts)再检查整批图片，覆盖已组装的历史回放和工具结果。

撤权会使尚未提交的截图令牌失效。即使权限随后恢复，等待模型加载的文字和迟到的语音转写也不能继续提交。普通截图失败仍可发送文字并标记截图不可用。Wick 空闲时不轮询，若关闭和恢复都发生在两次检查之间，旧图可能仍可用。

签名包 `0.3.0-m3.0`（`41666ef3cd7c`）通过工程检查、741 项测试、12 组状态测试和独立复审。Tart 首次等待窗口失焦超时，同包按原时限复跑通过，窗口与对话分别留存 178 和 51 张截图，语音通过 49 项检查。[验证记录](../work/verify-evidence/revoke-20270101-0634/README.md)区分了模拟撤权与主机实测。

**主机人工验收**　2027-01-01，用户确认关闭录屏权限时启动新版，灵动岛正确显示权限引导。系统日志显示 07:14:13 原进程已获授权，07:14:21 同一签名包以新进程启动，权限仍为允许。启动引导通过。

用户报告撤权前截图编号为 S196，撤权后展开灵动岛出现权限引导。系统日志显示同一进程（PID 26568）在 08:17:42 允许录屏，08:18:50 拒绝录屏，08:21:48 恢复允许。运行中撤权引导通过。

**恢复后回看旧图**　撤权前回答 197 只给出第一行数字和 S196。恢复后消息 199 明确要求查看 S196，回答 200 说明该图不可用，没有给出第二行数字。用户确认回看不可用，全程未重启。两轮各记录两次回答用量。此项验收通过，日志不能证明内存释放的具体时刻。

**恢复后采集新图**　同一进程（PID 26568）保持录屏授权。08:37:45 语音消息 201 询问第三行数字和截图编号，未包含答案。08:37:50 回答 202 给出第三行的四位数字和 S201，用户确认读对。本轮记录两次回答用量。运行中撤权、恢复后旧图不可用和新图可读均通过人工验收。

#### 主动停止与跨应用 Esc

2027-01-01，V02、V04、V09、V15。用户在签名包 `a9f935cc587c` 反馈朗读中按 Esc 未停，另提供了主动停止后刘海下沿的灰色短线截图。系统日志显示播放期间多次切换焦点，没有记录那次按键是否送达。旧版遇到快捷键注册冲突后，同一段朗读即使恢复可用也不会再尝试注册。

[快捷键处理](main/playback-escape.ts)在后台操作仍有效时重试，操作结束或焦点回到 Wick 时取消重试。[收起状态](renderer/home.tsx)保留「已停止」读屏提示和对话记录，移除灰色短线。普通完成和意外中断的提示保持原样。

**自动验证与交付**　签名包 `0.3.0-m3.0`（`74f9a5b46bbd`）已启动。检查、728 项测试、12 组状态验证、Tart 源码与整包回归、Home 和 49 项语音检查通过。独立审阅未发现阻塞问题。[验证记录](../work/verify-evidence/esc-playback-20270101-0448/README.md)区分双应用注册和模拟注册失败。虚拟机通过 macOS 投递 Esc，核对编辑器前台停播、冲突解除后的同一播放 ID 和[停止后的刘海外观](../work/verify-evidence/esc-playback-20270101-0448/voice/00-background-stop-notch.png)。

**人工验收**　2027-01-01，签名包 `74f9a5b46bbd`。用户确认两项通过。切到浏览器后按 Esc，朗读立即停止且不续播，焦点保留在浏览器。思考中按 Esc，执行停止，刘海下沿不再出现灰色短线。本轮未验证系统读屏。

**岛内 Esc 与草稿**　同一签名包，用户确认停止、再次收起和展开后保留草稿正常。Home 消息 178、179 的小说请求均为已停止，没有发布回答。用户确认 06:14:53 的消息 180「这是我的草稿」是后来主动发送的。

**句间停播**　2027-01-01，签名包 `74f9a5b46bbd`。用户确认在句间按 Esc 后朗读停止且未续播。Home 消息 181 对应一次已完成的执行，保留一份 531 字符的回答（消息 182）。按键时机和停声效果以用户反馈为准。

**静音松键与点击取消**　2027-01-01，签名包 `74f9a5b46bbd`。用户反馈静音松键和后续正常说话均无异常，Home 未见静音产生额外消息，消息 185 获得回答 186。按住左 Control 和左 Option 时点击取消仍待验收。两句取消测试语音均已提交，消息 183 获得回答 184，消息 187 在提交后停止。日志无法确认鼠标是否命中聆听区域。

**单独左 Option 复测**　同一签名包，用户改为左 Option 后确认点击取消正常。Home 快捷键为 `left_option`，消息 187 后仅新增锁屏测试消息 188 和回答 189，未见额外提交。此结果只覆盖单键。

**语音打断与取消**　同一签名包，用户确认 D4 和 D1 的取消部分通过。朗读期间按住左 Control 和左 Option，旧朗读立即停止，输入字幕正常出现。仍按住组合键时按 Esc 再松手，字幕清除，未发出新消息。旧朗读未恢复，原回答保留。改口另验。

**语音改口**　2027-01-01，签名包 `74f9a5b46bbd`。用户确认改口后的故事符合要求。Home 记录显示，第一份回答于 05:36:12 发布，改口于 05:36:20 提交，分属两次执行。新回答保留西湖场景并改用小狗。此轮验证了跨轮改口，未覆盖思考中收到补充后只发布一次的场景。

**思考中语音插话**　2027-01-01，签名包 `74f9a5b46bbd`。用户确认通过。Home 中消息 145（05:41:25，文字请求火星故事）、146（05:41:30，语音改成三句话）和 147（05:41:44，最终回答）属于同一次执行。两条输入均保留，只发布了一份回答，故事正文为三句话。该执行有三条模型用量记录，未向用户展示中间稿。

**朗读中打字追问**　2027-01-01，签名包 `74f9a5b46bbd`。用户确认 D5 的文字追问场景通过。发送总结请求时，旧朗读立即停止，只播报新回答。Home 中原故事和总结分别保留为消息 149 和 151，两次执行均已完成。

**朗读中退出与重启**　2027-01-01，签名包 `74f9a5b46bbd`。用户确认重启后未自动续播，追问代号时回答正确。重启前后，Home 均保留原提问和故事（消息 152、153）。追问（154）未包含代号，回答（155）包含正确代号。2027-01-02 用户回忆新回答应该有正常朗读，未单独复测出声。

**语音回答和字幕**　2027-01-01，签名包 `74f9a5b46bbd`。用户确认 D3 的四种语音回答与回答字幕组合均符合预期。输入字幕不受影响，展开灵动岛可读到完整回答。测试结束后语音回答和输入字幕开启，回答字幕关闭。

#### 纯修饰键组合

2027-01-01，V04、V12、V45。旧版在录入第二个修饰键时清空候选，导致 Control + 左 Option 被拒绝。现在可组合 2 至 4 个左右可区分的 Control、Option、Shift 或 Command。沿用 Home 的 `voice_key`，不变更表结构。只在启用这类组合期间运行 [wick-voice 按键检测](native/voice.swift)，不读取普通按键的具体内容。单个修饰键和带主键的组合沿用原有路径。

**自动验证与交付**　2027-01-01，签名开发包 `0.3.0-m3.0`，应用归档摘要前缀 `a9f935cc587c`。独立审阅发现启动失败可能覆盖原键，复审指出等待保存时取消可能误报。均已修正并复核。工程检查、724 项测试和 12 组状态测试通过。Tart 源码、签名包各 177 张截图，Home 51 张，语音 47 项。一次本地服务测试和一次窗口失焦超时均按原条件复跑通过。已打开核对过的新版。自动验证使用模拟键盘与替代输入源，另验证了包内原生程序的待命与取消。[本轮记录](../work/verify-evidence/modifiers-20270101-040142/README.md)。

**人工验收**　2027-01-01，签名包 `74f9a5b46bbd`。用户确认先松左 Control、先松左 Option 都正常。Home 消息 172、174 各提交一次，均保留「不对」和改口前后的内容。两份回答分别选对香蕉和蓝色。消息 173 还推断用户不喜欢苹果，原话未明确表达该偏好，留待提示词评测。按住时用 Esc 取消另已通过。

**防误触**　2027-01-01，签名包 `74f9a5b46bbd`。用户确认短按和录音中按 A 未误发。后续正常语音「你好」仅提交一次，Home 消息 176、177 对应一次提问和一次回答。用户的 JIS 键盘没有右 Option，未做该键的实机验收。用 [原生按键测试](test/voice-key.test.mjs)的模拟输入补测，左 Control 搭配右 Option 持续两秒未触发，接着按正确组合只释放一次。

#### 自定义语音快捷键

2027-01-01，V04、V12、V45。基线 `57c9493e` 加本地 M3 改动。用户选定直接录入组合键并允许向 Home 增加语音快捷键字段。默认左 Option。录入期间暂停语音触发，取消时保留原配置。[组合键](main/voice-combo.ts)由 Electron 注册，触发后才按需核对主键和修饰键是否仍按住。首版单个修饰键复用已有助手，后续改用 [V2 原生按键检测](#按住语音键时用-esc-取消)。两条路径共用[按住说话与松键提交](main/dictation.ts)。

**自动验证与交付**　2027-01-01，签名开发包 `0.3.0-m3.0`，`app.asar` 摘要前缀 `2d955053e89f`。工程检查、715 项测试、12 组状态测试和隔离数据库新旧版往返通过。独立初审发现组合键按住时 Esc 可能失效、试注册后释放可能被抢占。已修复并通过独立复审。Tart 源码和签名包各 175 张截图，Home 50 张，失败提示和 47 项语音检查通过。已退出旧版并打开核对过摘要的新版。[本轮验证记录](../work/verify-evidence/voice-key-20270101-030703/README.md)。

**带字母组合键人工验收**　2027-01-02，签名包 `41666ef3cd7c`。Home 设置为 `Control+Shift+K`。用户确认在文本编辑中先松 K、先松 Control、快速短按均正常，未误输入 K。14:42:38 的「测试第一条」和 14:42:44 的「测试第二条」分别只提交一次（消息 203、204），同一次执行发布一份回答（205）。未见短按产生额外消息。松键顺序和前台应用表现以用户反馈为准。

**恢复默认后的记录**　2027-01-02，同一签名包。Home 中快捷键已恢复为 `left_option`。消息 205 之后仅新增「默认快捷键恢复成功」（206）和回答 207，未见取消用语或重复提交。两次回答用量分别在提交后 24.53 秒、59.48 秒写入，回答发布约耗时 59 秒。仅凭这些记录无法确定耗时原因，也无法确认按 Esc 时的录音状态或旧组合是否仍唤起灵动岛。

**取消与恢复默认复测**　2027-01-02，签名包 `11ef00bdece4`。用户确认按住 Control+Shift+K 时点按 Esc 能取消录音，恢复默认后旧组合不再唤起聆听。Home 快捷键已恢复为 `left_option`，输入字幕关闭。消息 213 后只新增一条「支付默认快捷键」（214），未见取消用语或重复提交。用户确认提交后主动按 Esc 停止执行，Home 保留提问，未发布回答。转写与测试示例不同，实际口述内容未核实。

**待人工验收**　系统切换输入法等组合被拦截时是否只录入了修饰键仍待确认。

#### 实时输入字幕

2027-01-01，V02、V12、V45。基线 `57c9493e` 加本地 M3 改动。「设置 → 对话」新增[输入字幕](renderer/settings-app.tsx)，默认关闭。用户已授权在[原有 Home 数据库](../docs/data-dictionary.md#wick-v2-home)添加开关列。启用后，[当前录音](main/dictation.ts)接收 macOS 端侧识别的临时结果，在岛内显示最新文字。松开直接提交最终结果，取消不提交，保留原键盘草稿。

**自动验证**　[签名开发包与验证记录](../work/verify-evidence/input-captions-20270101-020755/README.md) `0.3.0-m3.0`，`app.asar` 前缀 `d3082da4f8b9`。工程检查、686 项测试、11 组各 300 次状态测试、旧库往返验证和独立审阅通过。Tart 源码与签名包窗口回归各 171 张图，Home 专项 50 张图，异常恢复和 47 项播报检查通过。输入文字由隔离脚本模拟，未采集真人声音或用户屏幕。

**人工验收**　2027-01-02，签名包 `11ef00bdece4`。用户确认输入字幕跟随改口更新，关闭后恢复原外观。[左 Option 配合 Esc 取消](#按住语音键时用-esc-取消)后重新说话，15:39:31 的「我想吃苹果，不对，是香蕉」只提交一次（Home 消息 212），回答 213 提到香蕉。关闭输入字幕并恢复默认快捷键后，15:43:05 的语音也只提交一次（214），用户随后按 Esc 停止执行。

#### 录音准备时保持灵动岛静息外观

2026-12-31，V02、V12。基线 `57c9493e` 加本地 M3 改动。收起时，[录音准备](renderer/index.tsx)不再显示[原来的白色短线](../work/verify-evidence/wick-xiaowai-20261231-1617/home/00-dictation-starting-notch.png)，保留读屏提示和点击取消。收到音频后显示「正在聆听」和声纹。提前识别完成、等待松手时仍显示短线。

- 自动验证。隔离签名包 `0.3.0-m3.0`（`2a1918879c10`）的 [Home 窗口回归](../work/verify-evidence/wick-prepare-20261231-1845/home/journey.json)通过。模拟录音准备时，[刘海屏](../work/verify-evidence/wick-prepare-20261231-1845/home/00-dictation-starting-notch.png)和[无刘海屏](../work/verify-evidence/wick-prepare-20261231-1845/home/00-dictation-starting-pill.png)截图各自与静息时完全一致。两种布局均验证了取消操作和[聆听反馈](../work/verify-evidence/wick-prepare-20261231-1845/home/00-dictation-notch.png)。
- 真人验收待做。本次未使用真实麦克风，未替换运行中的日常版。

#### 设置主窗和灵动岛恢复灰色背景

2026-12-31，V02、V03、V09。基线 `57c9493e` 加本地 M3 改动。[设置主窗](renderer/settings.css)的侧栏、主面板和分组恢复浅灰与深灰，[启动底色](main/settings.ts)与主面板一致。[展开灵动岛](renderer/island.css)恢复石墨灰背景、深灰输入区和回复气泡、蓝色提问气泡。保留收起动效、三种状态文案、点击与滚动修复。Dock 和设置页保留打哈欠的暹罗猫，图标底色改为浅冷灰。菜单栏沿用原单色模板。浅色弹窗、授权引导与拖放窗的米色背景换为中性灰白，深色主按钮改为灰白填充，文字颜色保持不变。

[调整前的签名包](../work/verify-evidence/wick-xiaowai-20261231-1617/red/stderr.log) `6e1732fbfe0c` 在展开时实测为藏蓝色，未通过石墨灰背景断言。[首次预览](../work/verify-evidence/wick-xiaowai-20261231-1617/preview-colors.txt)中弹窗、控件和按钮仍有米色填充，随后补充了相应颜色检查。

**自动验证**　[工程检查](../work/verify-evidence/wick-xiaowai-20261231-1617/check-final.log)、[656 项测试和 11 组各 300 轮状态测试](../work/verify-evidence/wick-xiaowai-20261231-1617/test-final.log)通过。[Tart 界面回归](../work/verify-evidence/wick-xiaowai-20261231-1617/neutral/stdout.json)使用换底前的猫图标。更新图标后通过 [49 项专项测试](../work/verify-evidence/wick-xiaowai-20261231-1617/icon-green.log)。[签名包](../work/verify-evidence/wick-xiaowai-20261231-1617/verifyapp.log) `0.3.0-m3.0`（`00c01b710574`）的 [Dock 和设置页共用同一张图](../work/verify-evidence/wick-xiaowai-20261231-1617/assets.log)。[签名包界面回归](../work/verify-evidence/wick-xiaowai-20261231-1617/packaged/stdout.json)和 [Home 回归](../work/verify-evidence/wick-xiaowai-20261231-1617/home/stdout.json)通过，分别保留 171 和 47 张截图。核对了[浅色](../work/verify-evidence/wick-xiaowai-20261231-1617/packaged/21-two-providers-light.png)、[深色](../work/verify-evidence/wick-xiaowai-20261231-1617/packaged/21-two-providers-dark.png)和[对话](../work/verify-evidence/wick-xiaowai-20261231-1617/packaged/reading-short.png)。独立复审未发现阻塞，图标换底有细微重绘。已[打开同一签名包](../work/verify-evidence/wick-xiaowai-20261231-1617/launch.log)。测试使用隔离数据，实际桌面外观待人工验收。

#### 滚动对话时收起复制提示

2026-12-31，V02、V09。基线 `57c9493e` 加本地 M3 改动。旧签名包 `9fb35741984f` 中，[鼠标悬停后滚动 6 像素](../work/verify-evidence/wick-hint-20261231-0153/red/stderr.log)和[键盘聚焦后滚出消息区](../work/verify-evidence/wick-hint-20261231-0153/red-key/stderr.log)都会留下「复制消息」。[共享提示](renderer/ui/hint.tsx)现在只在悬停提示打开时监听滚动，所在容器滚动就关闭。键盘聚焦时，[按钮滚出可视区便隐藏提示](renderer/ui/neutral.css)，焦点仍留在按钮上。

**自动验证**　[工程检查](../work/verify-evidence/wick-hint-20261231-0153/check-final.log)、[656 项测试和 11 组状态测试](../work/verify-evidence/wick-hint-20261231-0153/test.log)通过。[Tart 源码预览](../work/verify-evidence/wick-hint-20261231-0153/preview/stdout.json)覆盖[滚动后重新悬停、Tab 聚焦、Enter 复制与已复制反馈](scripts/reading-journey.mjs)，保留 171 张截图。用户录屏反映的是旧版，新版待人工复验。

**签名包与审阅**　独立只读审阅未发现阻塞项。签名包 `0.3.0-m3.0`（`6e1732fbfe0c`）通过[同一组窗口回归](../work/verify-evidence/wick-hint-20261231-0153/packaged/stdout.json)，171 张截图，页面与控制台均无错误。测试拦截了剪贴板写入，核对了复制内容和界面反馈。已按用户授权[打开通过验证的签名包](../work/verify-evidence/wick-hint-20261231-0153/launch.log)。

#### Esc 中断当前操作

2026-12-31，V04、V08、V12、V15，基线 `57c9493e` 加本地 M3 改动。用户确认一次 Esc 只中断当前操作，空闲时才收起。岛内和其他应用中共用[目标选择](core/home.ts)，先取消语音输入，再考虑回答播报与字幕，最后是本轮执行。等待出声和句间保持可打断。停止执行保留已提交消息，停止朗读保留回答。岛内组词时交给输入法。跨应用只在有操作可中断时尝试注册，见 [D7](SPEC.md#回答字幕与播报)。

**旧版实测**　`0.3.0-m3.0`（`c4fb866360a9`）。用户确认连续朗读时按 Esc 立即停播且不再续读。第一次尝试取消时已经松键并显示正在思考，不能据此判断按住说话时 Esc 是否失效。真实语音提问在「文本编辑」正确读出测试卡编号和地点，在「预览」未能读出另一张卡，文字追问也失败。原因待排查，跨轮双图对比待验。

**自动验证**　[旧包回归](../work/verify-evidence/wick-escape-20261231-0102/red/stderr.log)复现思考时按 Esc 后仍在执行。新版由主进程按收到 Esc 时的活动决定目标，覆盖岛内状态回执迟到的四种时序。签名包 `0.3.0-m3.0`（`9fb35741984f`）通过 656 项自动测试、11 组 TEAR 各 300 轮、六组 Tart 窗口验证与独立复审。已按授权[切换到新版](../work/verify-evidence/wick-escape-20261231-0102/running.log)，详见[本次验证记录](../work/verify-evidence/wick-escape-20261231-0102/README.md)。新版物理按键与真实输入法待人工验收。

#### 收起时只显示三种进度文案

2026-12-31，V02、V09、V12、V13、V15。基线 `57c9493e` 加本地 M3 改动。收起时左侧只显示[正在聆听](../work/verify-evidence/wick-three-20261231-0028/home/00-dictation-notch.png)、[正在思考](../work/verify-evidence/wick-three-20261231-0028/home/07-thinking-notch.png)、[正在回答](../work/verify-evidence/wick-three-20261231-0028/voice/02-answer-notch.png)。松开后的识别归入思考，准备播报时显示正在回答，出声后才显示弧线。录音准备、等待松手和结束提示用短线。字幕和读屏描述保留旧回答来源，展开后的操作不变。

**自动验证**　[定向回归](../work/verify-evidence/wick-three-20261231-0028/focused.log) 31 项通过，[完整测试](../work/verify-evidence/wick-three-20261231-0028/test.log) 644 项和 11 组 TEAR 各 300 轮通过。[源码](../work/verify-evidence/wick-three-20261231-0028/preview/stdout.json)和[签名包](../work/verify-evidence/wick-three-20261231-0028/packaged/stdout.json)窗口回归各 171 张截图。签名包另通过[对话](../work/verify-evidence/wick-three-20261231-0028/home/stdout.json)和[语音](../work/verify-evidence/wick-three-20261231-0028/voice/stdout.json)专项，覆盖两种布局、取消、减少动态效果、四组语音与字幕组合。独立只读审阅未发现阻塞问题。

**已切换，待人工验收**　按用户授权退出旧版，重新打包并[启动](../work/verify-evidence/wick-three-20261231-0028/launch.log) `0.3.0-m3.0`（`c4fb866360a9`）。三项签名包验证和启动记录使用同一份应用。听写状态和刘海布局使用模拟输入，未采集真人语音或桌面。物理刘海和 VoiceOver 听读待验。

#### 收起听写时只显示主岛

2026-12-31，V02、V12、V17。用户指定移除聆听时岛下单独的截图提示胶囊。准备、聆听、提前识别和松键识别沿用同一规则。保留[岛内文字与动效](renderer/CompactStatus.tsx)、取消入口、读屏描述和展开后的截图说明。实际提交时的窗口截图策略与错误提示不变。上一版截图提示的间距和外观记录仅适用于当时的包。

**验证与交付**　[验证记录](../work/verify-evidence/wick-dictation-inline-20261231/README.md)对照日常包 `b707618b04bb`。原版四个听写阶段均显示第二颗胶囊。新版通过 61 项专项测试、工程检查、644 项无窗口测试和 11 组各 300 轮状态测试。Tart 的 Home、源码预览、签名包回归均通过。独立审阅未发现阻塞问题。已[切换至签名包](../work/verify-evidence/wick-dictation-inline-20261231/launch.log) `76f0afd0753b`。录音状态和刘海布局为模拟，实体屏幕、真人听写及 VoiceOver 听读待人工验收。

#### 语音输入的状态与错误提示

2026-12-31，V02、V12、V13。基线 `57c9493e` 加本地 M3 改动。以日常版 `fecab5ab147e` 为对照。展开时在取消按钮内复用[聆听声纹](renderer/CompactStatus.tsx)，只有开始接收音频后才显示。截图说明保留原文、间距和鼠标穿透，使用窗口图标和深藏蓝底。七种语音错误沿用回答失败时的图标和标题，附恢复方法。静音松键、识别、提交和截图逻辑不变。

**自动验证**　[验证记录](../work/verify-evidence/wick-voice-ui-20261230-2353/README.md)包含改动前后对照。新增的 12 个断言场景在原版失败，修改后相关用例 61 项通过。工程检查通过。首次全量检查的本地模型进程退出测试超时，单跑及保留原门槛的完整复跑通过，计 644 项无窗口测试和 11 组各 300 轮状态测试。[签名包 Home](../work/verify-evidence/wick-voice-ui-20261230-2353/home/journey.json)通过，覆盖刘海和胶囊的录音、识别错误、静音恢复、减少动态效果、点击取消、Esc 和草稿焦点。

**签名包与审阅**　源码预览和签名包各通过 171 张窗口截图检查。独立只读审阅未发现阻塞问题。经用户授权，确认旧版退出后在默认目录[启动同一签名包](../work/verify-evidence/wick-voice-ui-20261230-2353/launch.log) `0.3.0-m3.0`（`b707618b04bb`）。本轮未额外保留应用副本。

**待人工验收**　语音状态和屏幕几何均由隔离脚本模拟。未采集真人声音或用户窗口，物理刘海贴合、真实按键和 VoiceOver 听读待确认。鼠标取消后已检查草稿，未单独断言输入焦点。字幕互斥采用模拟 DOM 验证。

#### 点击对话时保持顶部裁切

2026-12-30，V02、V09。基线 `57c9493e` 加本地 M3 改动。原签名包 `0.3.0-m3.0`（`461e36b05594`）点击回答后，阅读区获得焦点，标题下露出旧气泡。[阅读区样式](renderer/island.css)在鼠标点击及选字时保持裁切，键盘导航时保留焦点可见性。

**自动验证**　[原包复现](../work/verify-evidence/wick-thread-click-20261230-233049/red/stderr.log)的顶部采样色差为 59，超过上限 2。[修复后源码实窗](../work/verify-evidence/wick-thread-click-20261230-233049/green/stdout.json)通过，留存 171 张截图。点击、双击选字、消息间空白、回到输入框和 Tab 访问复制按钮均已检查。[截图逐像素比较](../work/verify-evidence/wick-thread-click-20261230-233049/pixels.log)显示，同一场景点击前后顶部 150 像素内的变化从 1237 个像素降至 0。工程检查、635 项无窗口测试和 11 组 TEAR 各 300 轮通过。独立审阅未发现阻塞问题。

**签名包复验**　用户授权退出旧版后，重新打包并[启动修复版](../work/verify-evidence/wick-thread-click-20261230-233049/launch.log) `0.3.0-m3.0`（`fecab5ab147e`）。[同包 Tart 检查](../work/verify-evidence/wick-thread-click-20261230-233049/packaged/stdout.json)通过，留存 171 张截图，页面与控制台无错误。[点击前后对比](../work/verify-evidence/wick-thread-click-20261230-233049/packaged-pixels.log)确认顶部 150 像素内无变化。自动检查使用隔离对话，物理刘海屏上的人工验收待确认。

#### 纸色设置与深色灵动岛

2026-12-30，V01、V02、V03、V08、V09、V10、V12、V13、V15、V30、N01。基于 `57c9493e` 与本地 M3 改动。设置、连接弹窗和权限引导共用新的纸色和藏蓝色。Dock 和设置使用同一张[暹罗猫图标](icons/Pearl.png)，菜单栏用单色模板。展开后保留双侧气泡，空对话画月牙与波浪。[收起状态](renderer/CompactStatus.tsx)保留读屏名称，使用五根竖线、三点和三道弧线。开启减少动态效果时保留静态图形。

**自动验证**　[本地签名开发包与证据](../work/verify-evidence/wick-print-20261230-195103/README.md) `0.3.0-m3.0`（`461e36b05594`）。工程检查、635 项无窗口测试与 11 组 TEAR 各 300 轮通过。Tart 源码和签名包各 169 张截图，签名包另有对话 32 张、语音 36 张、错误与恢复 8 张。四次运行核对了同一份应用哈希。独立审阅未发现阻塞问题，已修正底色说明并补测两种岛形的回答和合成阶段布局。

**待人工验收**　刘海和胶囊为模拟布局，输入使用受控状态。未测试物理刘海与多屏切换、真人录音、VoiceOver 听读、Dock 与菜单栏实点。此次外观调整单独验收。

#### M3 未检测到语音时收起

2026-12-30，V12、V13。基线 `57c9493e` 加本地改动，[签名开发包](../work/verify-evidence/m3-stt-20261230-173245/delivery.log) `0.3.0-m3.0`（`c36a4707747d`）。用户只按住左 Option，未说话，松开后看到识别不可用。[语音协调](main/dictation.ts)收到原生助手明确的未检测到语音事件后结束本次输入，不显示故障、不发消息、不查询窗口。其余错误仍按原分类反馈。

- 开发取舍　原生助手只返回通用错误码和系统描述。保留 V1 冻结边界，在 V2 精确识别本机中英文环境实测的组合。其他系统如返回不同描述，仍会显示通用错误。不根据音量猜测用户是否说话。
- 自动验证　[本机离线探针](../work/verify-evidence/m3-stt-20261230-173245/native.log)用两秒静音复现 1110，合成中文短句得到最终结果。语音首版和窗口截图版都将静音映射为不可用。[同一事件回放](../work/verify-evidence/m3-stt-20261230-173245/README.md)在本次包中通过，覆盖静音松键和紧接着重试。[工程检查](../work/verify-evidence/m3-stt-20261230-173245/check.log)、[637 项无窗口测试及 11 组各 300 轮状态测试](../work/verify-evidence/m3-stt-20261230-173245/test.log)通过。
- 窗口验证与审阅　Tart 首轮 Home 验证被中断，重跑后[签名包 Home](../work/verify-evidence/m3-stt-20261230-173245/home-retry/journey.json)通过，模拟静音结束后刘海与胶囊均恢复空闲。[预览](../work/verify-evidence/m3-stt-20261230-173245/preview/stdout.json)和[签名包](../work/verify-evidence/m3-stt-20261230-173245/packaged/stdout.json)各 169 张窗口截图，页面和控制台均无错误。独立只读审阅未发现阻塞问题。
- 人工验收　待验证本机按键、真实麦克风及用户窗口。本次未采集真人语音或桌面内容。

#### M3 语音与窗口截图

2026-12-30，V17、V31、V47。基线 `57c9493e` 加本地改动。[独立签名包](../work/verify-evidence/m3-scene-20261230-164034/delivery.log) `0.3.0-m3.0`（`7b9465c01879`），保留 M2 和 M3 原生语音包。录音界面说明模型可按需查看截图。语音正式写入 Home 后按消息 ID 绑定[聚焦窗口](main/voice-window.ts)，无法唯一确定窗口时只发文字。仅截图工具可读取主进程中该模型、账号的[内存图片](main/voice-scenes.ts)。[模型请求](pi/voice-windows.ts)在主进程中完成看图续推，Pi 会话只接收正式文字和用量。

- 开发取舍　每条语音独立占一个名额，包括插话，不按文字或图片内容去重。保留最近 32 个名额，长边最多 1280 像素，每张 JPEG 的 Base64 不超过 2 MiB。每次至多两张，先留出输出预算再按剩余容量缩减。只在权限有效时按需发送，锁屏、休眠、失去权限、换模型、换账号或退出即清空。普通文字发送不新截屏。只增加图片能力边界说明，系统提示词评测独立进行。
- 自动验证　[工程检查](../work/verify-evidence/m3-scene-20261230-164034/check-delivery.log)、[构建](../work/verify-evidence/m3-scene-20261230-164034/build-delivery.log)、[634 项无窗口测试和 11 组各 300 轮状态测试](../work/verify-evidence/m3-scene-20261230-164034/test-delivery.log)通过。中间版本一次本地服务启动超时，原断言单跑和最终全套均通过。[模拟原生协议](../work/verify-evidence/m3-scene-20261230-164034/protocol.log)从按键、最终转写、指定窗口 JPEG 到 Pi 调取均走生产处理模块，边界使用合成输入与模拟服务商。[请求适配](../work/verify-evidence/m3-scene-20261230-164034/adapters.log)补测 OpenCode Go 与 Anthropic。未连接真实账号。
- 独立审阅　复核后修复续推丢失已查看图片、停止记录导致的定位偏移、原生助手权限文案和异常日志泄露风险。二审发现已检测撤权但未进入对话时可能保留旧图，已改为[任一权限读取失败即清空](main/privacy.ts)。[回归](../work/verify-evidence/m3-scene-20261230-164034/revocation.log)及独立内存复验通过，恢复权限后旧图与迟到图片均不可用。
- 窗口验证　[签名包 Home 回归](../work/verify-evidence/m3-scene-20261230-164034/home-delivery/journey.json)和[签名包烟测](../work/verify-evidence/m3-scene-20261230-164034/packaged-delivery/stdout.json)通过。模拟录音状态下，刘海、胶囊和展开布局的提示及取消路径均通过。
- 人工验收　待验。需要在签名包上验证真实授权、聚焦窗口、对比两张图、不同供应商的选图和细节辨认。此前原生语音试用不涵盖截图。

#### M3 原生语音首版

2026-12-30，V04、V12、V13、V15。基线 `57c9493e` 加本地改动。[独立签名包](../work/verify-evidence/m3-native-20261230-1608/delivery-final.log) `0.3.0-m3.0`（`3d1657ab66f9`），保留 M2 日常包。复用原生辅助进程，只在按住左 Option 时请求中文端侧识别，收到音频事件才显示录音中。提交前复核权限和目标。未接入语音截图，不保存原音。播报通过系统中文声音合成，沿用字幕和播放回执，不再打包 MeloTTS 或语音运行库。V16 与付费语音接口后续一起设计。

- 自动验证　[工程检查](../work/verify-evidence/m3-native-20261230-1608/check-candidate.log)、[构建](../work/verify-evidence/m3-native-20261230-1608/build-candidate.log)、[605 项无窗测试和 10 组各 300 轮状态测试](../work/verify-evidence/m3-native-20261230-1608/test-candidate.log)通过。语音输入使用受控事件。打包期间本地测试服务的 700 毫秒超时用例多次失败，验签结束后整组重跑通过，未修改其断言。
- 窗口与播报　[预览](../work/verify-evidence/m3-native-20261230-1608/preview/stdout.json)及[中间签名包](../work/verify-evidence/m3-native-20261230-1608/packaged/stdout.json)烟测通过。Tart 初测第二句响应头校验失败。为每句话增加单次结束保护，并隔离原生诊断输出，保留 UUID 校验。`3d6e4c3d432a` 的[连续合成](../work/verify-evidence/m3-native-20261230-1608/probe-next/stdout.json)及 [44 项播报检查](../work/verify-evidence/m3-native-20261230-1608/voice-next/result.json)通过，含 124 字四段播报。`9487276d6ace` 另加左右 Option 物理按键检查，[签名包合成、取消和空闲释放](../work/verify-evidence/m3-native-20261230-1608/probe-release/stdout.json)通过。最终包还区分松开前已完成识别的状态，[无窗连续合成](../work/verify-evidence/m3-native-20261230-1608/synth-candidate.log)通过 24 句。
- 最终签名包　[Home 回归](../work/verify-evidence/m3-native-20261230-1608/home-final/journey.json)通过，包含模拟提前识别、等待识别、刘海和胶囊布局下取消，验证草稿保留、无误发。虚拟机测试未使用真实麦克风。
- 独立复核　首审指出连续播报故障、启动回执早于录音就绪、无关设置通知取消录音。已修复，并补测提前识别、实际投递目标变化与组合键。复审未发现其他明确阻断。
- 人工验收　用户试用原生语音首版后反馈「用着没问题，可以就先这么做」。首次授权、组合键、听感等细项未逐条记录，反馈不涵盖后续窗口截图。

#### 灵动岛标题栏

2026-12-30，V03、V09、V15，基线 `95424d54` 加本地改动。移除[标题栏](renderer/index.tsx)右侧的圆形收起箭头和专用留白，保留设置入口。悬停展开后移出指针，或固定后切到其他应用，灵动岛收起并继续朗读。按 Esc 收起并停播。草稿保留。

- 自动验证　[无窗口测试](../work/verify-evidence/remove-arrow-95424d54/test.out)通过 566 项和 9 组各 300 轮状态回归。Tart 核对[刘海布局](../work/verify-evidence/remove-arrow-95424d54/preview/reading-notch.png)和[窄窗](../work/verify-evidence/remove-arrow-95424d54/preview/reading-narrow.png)。首次刘海截图超时，原门槛复跑通过。[源码](../work/verify-evidence/remove-arrow-95424d54/preview/stdout.json)和[签名包](../work/verify-evidence/remove-arrow-95424d54/packaged/stdout.json)各保留 169 张截图。
- 签名包　`0.2.0-m2.0`（`54d1809bf470`）。[朗读回归](../work/verify-evidence/remove-arrow-95424d54/voice/stdout.json)首次在语音和字幕同时开启时未观察到全局 Esc 注册。测试改为核对原生窗口失焦，保留原断言，复跑 44 项通过。[移出后继续朗读](../work/verify-evidence/remove-arrow-95424d54/clip/home-voice.mp4)使用模拟对话和本地合成。
- 人工验收　2026-12-30，用户在日常版 `54d1809bf470` 上试用后确认「可以了，没问题」。本次灵动岛标题栏调整通过验收。

#### 悬停等待与旧版 V2 会话恢复

2026-12-30，V03、V31，开发包 `0.2.0-m2.0`（`e8a993cc7565`）。[悬停等待](renderer/index.tsx)从 260 调到 400 毫秒，移出取消，单击仍立即固定。移出收起、预绘和动画时长不变。[旧版会话恢复](M2.md#中断恢复协议)复用已落盘的回退标记。旧版已越过的未投递输入只保留在历史中。未改 SQLite 表结构。

- 自动验证　[复现与回归记录](../work/verify-evidence/land-20261230.zIt78s/trace.md)。用 `87463cfc` 写入临时资料，覆盖首轮和已有历史时的异常退出。恢复期间无模型请求，重开、续聊、再次重开后历史顺序正确。恢复测试 63 项通过。虚拟时钟验证 399 毫秒仍收起，400 毫秒展开。Tart 从指针移入到观察到展开，源码和签名包各测一次，分别约 416 和 460 毫秒，包含调度与观察时间。
- 整包验证　源码和签名包各留存 169 张截图，44 项播报检查与 Home 对话回归通过。全量复跑通过 565 项 Node 测试和 9 组各 300 轮 TEAR。本地模型进程退出用例曾超时，未调整 700 毫秒门槛。
- 独立复审　会话恢复、悬停和下方文本修复均已通过。
- 人工验收　待确认。未读取真实用户资料，未使用真实供应商。下方首开体验确认只针对此前的开发包。

#### 公式、网址与朗读警告

2026-12-30，V09、V15，基线 `87463cfc` 加本地改动。[回答排版和朗读](core/markdown.ts)保留乘法中的星号和裸网址查询参数中的星号、下划线。正文里的赋值表达式仍可加粗。[朗读](core/voice.ts)先略过网址中的账号信息，再检查相邻的强调标记。网址和提示语共用一对标记时，仅保留能识别的提示语。裸网址与正文之间只有半角标点时，分界仍有歧义。略读网址不能保证隐藏所有参数。

- 自动验证　[复现与回归](../work/verify-evidence/land-20261230.zIt78s/trace.md)覆盖旧包中公式和网址被改写、字幕遗漏「不要」的情况。72 项排版和语音测试通过。Tart 源码窗口检查回答文字和选区内容，模拟合成检查同时核对请求和字幕。
- 人工验收　待确认。未用真实账号或人工听音验收。

#### 设置首开和选项切换

2026-12-30，V03、V09、V30，开发包 `0.2.0-m2.0`（`819651951ba0`）。启动加载灵动岛页面时同时发起[模型模块预加载](main/settings.ts)。服务与设置窗口仍按需创建。推理强度和连接方式共用[分段控件](renderer/ui/controls.tsx)，选中块滑动 210 毫秒，减少动态效果时直接到位。

- 自动验证　Tart 中以 `0d9d0b6be0bc` 为对照，每组各五次重启。由点击设置到默认模型内容出现在页面上，常规首开中位数从 323 降至 171 毫秒，立即首开从 319 降至 170 毫秒。独立冷启动就绪从 451 增至 536 毫秒，另测启动后立即操作的全程从 1343 降至 1307 毫秒。定时移入到进入悬停从 280 到 277 毫秒。立即展开的最大帧间隔有波动，追加十轮对照的中位数为 40.5 和 39.5 毫秒。实窗滑块检查覆盖点击、方向键、窄窗、快速改选、减少动态效果和最终位置。[实测与限制](../work/verify-evidence/slide-20261229/README.md)
- 人工验收　2026-12-30，用户在自己的 Mac 上重启 `819651951ba0` 后试用，确认「可以了，没啥问题」。本次首开体验验收通过。权限引导定位逻辑不变。

#### 首次悬停展开对话

2026-12-29，V01、V03、V09，开发包 `0.2.0-m2.0`（`0d9d0b6be0bc`）。收起时在灵动岛背后[预绘](renderer/island-prepaint.tsx)静态小歪与固定文字一次。预绘层不读取对话，不接受输入。保留 260 毫秒悬停等待与原动画，展开或再次布局时取消预绘。

- 自动验证　Tart 对照包 `3b96d8d297e7` 和候选包每组各重启五次，恢复 40 条模拟消息。驱动就绪后等 1.7 秒再移入，首次展开动画中最长相邻帧回调间隔中位数从 113.3 降至 22.1 毫秒。立即移入时从 98.0 降至 65.3 毫秒，候选包最慢一次 110.8 毫秒。对话回归另测相邻尺寸变化，首次悬停仍有 96 毫秒间隔，点击输入与焦点检查通过。[测量与验证](../work/verify-evidence/warm-20261229/README.md)
- 主机隔离验证　刘海屏模拟移入，旧版和候选版各重启十次。启动就绪后立即移入时最长间隔中位数为 8.6 和 8.9 毫秒，等 1.7 秒时为 12.4 和 11.4 毫秒。未复现原录屏停顿。另在 Tart 核对普通屏及模拟刘海屏，预绘层移除前后的窗口位图一致。
- 人工验收　待确认。回调间隔与录屏上相邻画面的间隔口径不同，尚未证实真实资料下稳定达到 25 毫秒或提速十倍。

#### 从 Dock 首次展开对话

2026-12-29，V01、V03、V09。开发包 `0.2.0-m2.0`（`3b96d8d297e7`）保留 GPU 合成和 225/245 毫秒宽高过渡。[外框](renderer/island.css)只裁剪内容，输入框聚焦时不再带动整个对话向上滚动。历史与多行输入区仍可独立滚动。

- 自动验证　[首次点击回归](scripts/home-journey.mjs)在旧包 `855669b5939f` 捕获 308 像素外框滚动。默认签名包窗口冒烟 169 张、对话回归 25 张，首次点击恢复 40 条历史，外框无滚动。524 项 Node 测试、9 组 TEAR 各 300 轮、`npm run check` 通过。本地模型退出测试两次超时，单测及虚拟机关机后全套重跑通过，未调整时限。[实验与签名包记录](../work/verify-evidence/dock-first-20261229/README.md)
- 对照实验　Tart 交替重启各五次，首次展开中途相邻高度变化的最长间隔中位数，旧包 112 毫秒、默认包 117 毫秒，首开长帧仍存在。另一次独立对照中，旧包 129 毫秒、软件合成包 `9fcdb5d044d4` 为 18 毫秒。主机隔离对照未重现原录屏的 250 毫秒停顿，软件合成时连续三次展开、输入与收起累计 CPU 时间约翻倍，未设为默认。
- 人工验收　待确认。模拟资料与系统唤起不覆盖真实资料下点击 Dock 的上屏表现，未验证十倍提速。

#### 回答排版与朗读

2026-12-29，V09、V15，基线 `87463cfc` 加本地改动。Home 保留完整原文，只有助手气泡按 [Markdown](renderer/markdown.tsx) 排版。提问、历史存储和 Pi 上下文不变。复用 V2 随 Pi 锁定的 marked 和中文强调扩展，不执行 HTML、不下载图片。追问后根据实际行位置裁切顶部。展开时按已提交的回答 ID 和播放标识确认呈现，避免格式化后的文字与原文不同而阻塞播报。显示与朗读共用 [Markdown 结构解析](core/markdown.ts)，[字幕和语音](core/voice.ts)单独省略网址、代码块和表格。

- 自动验证　[复现与验证记录](../work/verify-evidence/markdown-20261229/README.md)。签名包 `663f96805376` 重现中文强调符号直接显示。开发包 `0.2.0-m2.0`（`855669b5939f`）通过签名校验与 42 项隔离语音检查。最终签名包窗口回归留存 169 张截图，覆盖中文强调、窄窗、列表第一行、追问和历史原文。项目检查、524 项 Node 测试和 9 组各 300 轮 TEAR 通过。独立复审复跑 61 项定向测试，确认路径保护、否定和费率修复。
- 人工验收　待确认。窗口测试使用隔离资料与受控模型回答，不代表真实供应商或真人听感验收。

#### 失败重发与模型设置反馈

2026-12-29，V09、V30，基线 `87463cfc` 加本地改动。用户确认修复三个界面问题，更新 [C2c](SPEC.md) 的失败分支。当前模型可用且空闲时，最新失败轮的末条用户消息可手动重发。同轮有补充时明确只发最后一条。沿用普通发送和主进程校验，生成新操作 ID，保留原记录和草稿。停止、中断及历史失败不提供此操作。当前服务商测试失败显示「测试未通过」，凭据失效优先。窄窗模型列表按常规行高显示完整行，保留长名称换行。

- 自动验证　开发包 `0.2.0-m2.0`（`app.asar` 前缀 `663f96805376`）。[验证记录](../work/verify-evidence/ui-followup-20261229/README.md)。501 项 Node 测试与 9 组 TEAR 各 300 轮通过。隔离签名包重发仅产生一次请求，保留原记录和草稿。测试失败、重开设置、恢复成功路径通过。源码与签名包烟测各 168 张，对话专项 25 张，窄窗明暗主题与键盘验证通过。独立复审未发现阻断本地交付的问题。主机已切换至同摘要开发包。
- 人工验收　待确认。端到端验证使用受控模型响应，未调用用户账号。

#### 收起状态与首次展开

2026-12-29，V02、V03、V09，基线 `87463cfc` 加本地改动。开发包 `0.2.0-m2.0`（`app.asar` 前缀 `fe0e6ac4282a`）。[收起状态](renderer/CompactStatus.tsx)在思考、合成和无字幕播报时显示小歪与短文字，字幕优先，静息时不显示角色。收起同步隐藏标题和操作。长回答贴底时按行高对齐历史顶部，同步裁剪视觉和鼠标命中区域，防止误触隐藏的复制按钮，保留回看和键盘聚焦。展开保留宽高过渡、内容淡入和内描边，移除外投影与内容位移。

- 自动验证　`npm run check`、497 项 Node 测试、9 组 TEAR 各 300 轮通过。Tart 源码与签名包烟测各 166 张，对话回归 25 张，重启后直接点击恢复 40 条消息并可输入。签名包语音 41 项检查、故障与恢复、中断与无效输出回归通过。独立复审核对普通屏和模拟刘海追问截图及隐藏复制按钮回归，未发现本地交付阻断。本地模型进程退出码测试曾间歇超时，未改时限，最终全套重跑通过。[本轮证据](../work/verify-evidence/island-compact-20261229/README.md)
- 性能　Tart 内与 `3d9c5ac99242` 对照。复用各自六轮受控问答资料，各重启五次，每次直接点击三次。首次点击到展开完成中位数 368 → 282 ms，最大渲染采样间隔中位数 147 → 93 ms。第二、三次展开中位数分别 248 → 266 ms、263 → 279 ms。仅反映客体渲染采样，仍有首开停顿。
- 人工验收　待确认。真实刘海位置、密集菜单遮挡、主机启动与动态观感未验收。

#### 小歪图标与灵动岛动作

2026-12-29，V01、V02、V09、V30、N01，基线 `87463cfc` 加本地改动。开发包 `0.2.0-m2.0`（`app.asar` 前缀 `3d9c5ac99242`）使用珍珠白 Dock 图标和 18 pt 单色菜单栏模板。设置页替换声纹，悬停时眨眼。灵动岛展开时在标题旁显示小歪，输入时侧耳，执行时追着银环上的亮点转，收到新回答或确认停止后短暂反馈。空闲约 45 秒闭眼，收起后卸载。沿用系统减少动态效果设置。没有新增录音、权限、执行状态或持久化数据。

- 自动验证　`npm run check`、490 项 Node 测试、9 组 TEAR 各 300 轮通过。Tart 源码与签名包烟测各 165 张截图，签名包 Home 回归 22 张，均通过。受控响应下验证了打字、思考、完成、停止和重开历史不重播。签名有效，包内图标与选定原稿一致。独立复审未发现本地交付阻塞项。[本轮证据](../work/verify-evidence/xiaowai-v2-20261229/README.md)
- 人工验收　待确认。保留正在运行的开发包。主机实际 Dock 缓存、菜单栏外观、物理刘海位置与动态观感未验收。

#### 灵动岛停驻与停播

2026-12-29，V03、V09、V15，基线 `87463cfc` 加本地改动。停留约 260 毫秒展开，直接单击固定，权限复查后聚焦输入框。展开播报保留正常对话宽度。收起箭头和切到其他应用保留播放，按 Esc 停播。仅在播放且 Wick 窗口均无焦点时注册全局 Esc，冲突时提示回到岛内按 Esc。

- 当前签名开发包 `0.2.0-m2.0`，`app.asar` 为 `6b79cf4f11ce`。每段音频结束即释放全局 Esc，等待下一段时保留上句字幕。箭头提示[收起并继续朗读](../work/verify-evidence/esc-gap-20261229-056464/final/voice/01-collapse-hint.png)。提示可见时，一次 Esc 就能收起并停播。若回答失败与快捷键冲突同时出现，先显示失败原因。
- `npm run check`、462 项 Node 测试、9 组 TEAR 各 300 轮、打包和签名校验通过。[本轮证据核对](../work/verify-evidence/esc-gap-20261229-056464/README.md)保留分段失败轨迹、旧提示和中间包 `f9f10999d870` 浮层拦截 Esc 的失败记录。
- Tart 源码与签名包窗口烟测各 165 张截图，页面和控制台错误均为空。[核对结果](../work/verify-evidence/esc-gap-20261229-056464/final/audit.log)包含包内 38 个构建文件和六个签名包场景的版本比对。
- 同一签名包的 [40 项语音检查](../work/verify-evidence/esc-gap-20261229-056464/final/voice/result.json)、[Home](../work/verify-evidence/esc-gap-20261229-056464/final/home/journey.json)、[插话](../work/verify-evidence/esc-gap-20261229-056464/final/interrupt/result.json)、普通与警告语音录制通过。
- 上一轮 `19acb00b6e61` 的[证据核对](../work/verify-evidence/esc-review-20261229-619222/evidence-review.md)记录了更早的 `9184a715ea22`、`eaa08d33ef9e` 两个版本，含裁切、单击失焦、录制失败与测试调整。
- 空上下文 Astra 6.3 High 独立复审通过本地交付，另跑关联测试 74 项通过。复审后只补测和更新记录。同包[语音回归](../work/verify-evidence/esc-gap-20261229-056464/final/voice-draft/result.json)再次通过 40 项，含播放中输入、组词取消、停播后重新展开保留草稿。[包内辅助进程](../work/verify-evidence/esc-gap-20261229-056464/final/helper-handshake.log)首次握手超时后自动重试成功，另三次直接通过。
- [人工验收](M2-SUMMARY.md)待确认。虚拟机使用受控服务商、模拟权限和指针。后台快捷键经 Electron 注册后由测试直接调用回调，组词和注册冲突均为模拟。原生快速单击、实体 Esc、真实快捷键冲突、输入法候选、物理刘海、系统授权和听感仍需人工验证。

#### Tart 窗口回归

2026-12-29，基线 `87463cfc` 加本地改动，Tart 2.43.0、macOS 26.6.2 客体。[流程证据](../work/verify-evidence/tart-flow-20261229-100921/)包含当前预览与独立包 `e967acacdf40` 各 165 张截图、语音 36 项检查、Qwen3 首次与重启推理。首轮本地模型验证在退出后读取已释放的 Playwright 对象，保留进程引用后重跑通过。主机 6,725 次前台采样未命中测试应用。459 项 Node 测试与 9 个 TEAR 模型各 300 轮通过。未改变产品功能或人工验收结论。

2026-12-29，在 `87463cfc` 上用已有开发包 `b1ecdb08ec66` 确认可行性。macOS 26.6.2 客体中手动编排的窗口烟测和语音交互通过，主机 2,782 次采样未观察到测试应用抢占前台。[原型证据](../work/verify-evidence/tart-bimxWX/host.json)。这轮未覆盖真实权限、音频透传或持续操作主机时的人工验收。

#### M2 空闲请求与偏好（V31、V44、V45）

2026-12-28，移除设置入口、跨进程指令和空闲刷新请求。旧库不迁移，已有用量和对话保留。独立开发包 `0.2.0-m2.0`（`ba0d0347eb20`），362 项 Node 测试与 8 个 TEAR 模型各 300 轮通过。受控服务商在两轮对话及模拟空闲中只收到两次正式请求。[本轮验证](../work/verify-evidence/remove-idle-20261228-901868/README.md)。人工验收待完成。

#### M2 Home

2026-12-29，基于 `87463cfc` 的源码工作区，Pi 1.12.0。V31、V44、V47 的本次改造保留 SQLite 版本 1。Home 复用当前 Pi 会话，按轮恢复已接收的文字和状态。Pi 在下一次提问前按需压缩，停止和重启本身不发请求。历史中已按旧规则回退的轮次保持原状。

- 自动验证通过。`npm run check`、`npm run test:v2`（[479 项 Node 测试，9 个 TEAR 模型各 300 轮](../work/verify-evidence/home-pi-20261229-1435/suite-final.log)）和[中断后继续的请求记录](../work/verify-evidence/home-pi-20261229-1435/stop-demo.json)。[准备阶段对照](../work/verify-evidence/home-pi-20261229-1435/prepare-bench.jsonl)仅测主进程准备与序列化。
- [Tart 预览探针](../work/verify-evidence/home-pi-20261229-1435/verified-probe/stdout.json)使用 Electron 44.9.0、独立 Home 进程和受控服务商。插话、原生压缩、切换到小上下文窗口后续问以及四次请求的用量均通过。已运行的开发包未替换。真实供应商的摘要质量、长时间使用和人工验收待验证。

- [窗口烟测](../work/verify-evidence/home-pi-20261229-1435/smoke-final/stdout.json)通过，165 张截图，页面与控制台错误均为空。此后微调了长中文输入的压缩参数，补跑[定向验证](../work/verify-evidence/home-pi-20261229-1435/long-first.log)。

以下为移除前的历史验证。2026-12-28，Apple Silicon 开发包 `0.2.0-m2.0`，Pi 1.12.0，Electron 44.9.0。`app.asar` 摘要 `04970a0e6cad`。374 项 Node 测试、8 个 TEAR 模型各 300 轮、预览与独立包烟测通过。[交付记录](M2-SUMMARY.md)列出 T1 至 T16 和未覆盖项。[本机证据](../work/verify-evidence/m2-home-20261228-0258/README.md)包含预览、独立包、IPC、窗口、语音、压缩和恢复测试。M2-00 同时验证 IPC 和本地 HTTP 后，只在产品使用 Electron IPC。临时验证不计入独立包验收。权限和供应商使用受控输入，本机 Qwen 实际推理另列。ChatGPT 订阅只能在本地限制输出，不能保证服务端按预留值停止。未使用私人账号，M2 无用户验收结论。

#### 本地模型回归

2026-12-28　V30 新增可单独运行的 `npm run test:local-model:v2`。在开发包 `eae3b88c7844` 中用合成凭据和模拟权限，从岛面打开设置并选择模型，按钮退出后重开，再测并按 ⌘Q 退出。两次均收到本机 Qwen3-4B 的真实文字回复。未发出公网请求。未将权重或运行工具纳入开发包。227 项 Node 测试和 6 个 TEAR 模型各 300 轮通过。[命令、异常退出与实拍](../work/verify-evidence/m1-local-harness-20261228/README.md)。T5 和人工验收状态不变。

#### M1 本地加固

2026-12-28　[开发包记录](../work/verify-evidence/m1-hardening-20261228/README.md) · [技术小结](M1-SUMMARY.md#本地加固复验)。V01、V03、V30 在 `01c5d41f` 上复验。应用菜单支持显示和退出，指针静止一秒后采样间隔从 20 ms 调至 80 ms。设置窗跟随系统外观直至手动切换。未保存的勾选可撤销。默认凭据失效时岛面改为重连引导。

登录取消后可紧接着发起下一次认证。Pi 请求按异步调用范围使用 Electron 网络，凭据刷新区分超时和掉线。账号目录匹配内置型号与接口，OpenRouter 个人目录不回退到公开清单。保留账号返回的限额和价格。主动文字测试按推理档位分配共享预算，截断单独提示。新增 [ModelHost](test/model-host.tear.ts) 与 [Accounts](test/accounts.tear.ts) 状态回归。

`npm run check`、`npm run test:v2`、`npm run package:v2`、包内 Pi 与模型探针、独立包主流程和异常恢复通过。5 轮启动中位 540 ms，设置打开 190 ms。系统权限和服务商使用受控输入。本地模型另跑两次真实文字推理，测试脚本仅重定向到回环地址。未用个人账号，未授予系统权限。未安排独立审阅。

#### M1 Vega 界面

2026-12-27，以 `37f26856` 为基线。模型设置、连接和授权回调、模型选择与启停、推理强度、首次设置、权限引导及本页草稿改用 Neutral。设置窗和岛面通用控件由 [Wick UI](renderer/ui/) 接入 Base UI，保留服务商图标、语义色、银蓝插画、纯黑岛体和透明穿透。搜索时方向键移动高亮，回车选择，Tab 移向下一控件。下拉筛选打开时按 Esc 先收起筛选。

独立包 `fde9fabbeb79` 验签通过。218 项测试通过，预览和独立包各留存 137 张截图，恢复演练另有 12 张。预览刚构建后曾出现权限引导图标尺寸不足，同一构建复跑通过，原因待查。[明暗实拍对照](../work/verify-evidence/m1-vega-1798375231884/compare.html) · [验证记录](../work/verify-evidence/m1-vega-1798375231884/README.md)。旧版 M1 人工结论不延伸至本轮界面。真实系统授权、输入法候选窗及 T5 真实账号分项仍待核对。

2026-12-27，参考 macOS「系统设置」调整明暗层次。模型与服务商分组改用浅灰或深灰底，减轻按钮、弹窗遮罩和阴影对比。保留键盘焦点、语义色、品牌图标和纯黑岛体。独立包 `cdb7565be63e` 验签通过，218 项测试通过。预览与独立包各通过 137 张实拍检查，另有 4 张授权回调截图。[调柔前后](../work/verify-evidence/m1-native-1798376972279/compare.html) · [验证记录](../work/verify-evidence/m1-native-1798376972279/README.md)。本轮视觉待人工验收。

2026-12-27，蓝色版 `9347e5da4270` 恢复主操作、链接、选中态和焦点蓝色。218 项测试通过，预览和独立包各 137 张实拍。通过访达启动后，录屏和麦克风权限预检均归属 Wick V2 并通过。未实际采集，视觉待人工验收。[验证记录](../work/verify-evidence/m1-blue-1798378973386/README.md)

2026-12-27，独立包 `c84360d694e5` 保留整体配色。搜索框位置固定，清空无结果的搜索时保留筛选，展开全部后恢复输入焦点。增强键盘高亮和复选框边界。权限按钮读屏名称包含可见动作，引导条可单击或回车定位访达，拖动不误触。218 项测试通过，预览及独立包各 141 张实拍，恢复演练 12 张。用户通过访达打开本包后确认界面整体通过。真实拖放、语音控制、VoiceOver 和 T5 真实账号分项仍待验收。[验证记录](../work/verify-evidence/m1-polish-1798380322814/README.md)

**M1 收尾（2026-12-27）**　用户确认整体验收通过。开发包 `5a91901f97b9` 的[受控回归](../work/verify-evidence/m1-row-reconnect-20261227/README.md)通过 215 项测试，主流程与异常恢复共 145 张实拍。见[技术总结与证据边界](M1-SUMMARY.md)。下方按历史版本保留验证数据。

**历史调整（连接与列表加载）**　[V30 验证记录](../work/verify-evidence/m1-loading-20261227/README.md)。凭据写入成功后即释放认证操作。获取模型列表时可关闭弹窗、关闭设置或选择已有模型。暂时失败显示橙色提示并单独重试。换账号后不复用旧账号专属目录。

**历史调整（模型设置与唤起）**　[验证记录](../work/verify-evidence/m1-feedback-20261227/README.md)。V01、V30 按验收反馈调整。已打开的模型设置窗优先恢复。保留模型筛选规则，删除重复的图片能力、默认模型未变和断开成功提示。Pi 本机回调页使用 Wick 中文样式，目录超时与登录失败分开提示。系统权限页不变。

**历史开发包（单入口引导）**　[本轮验证](../work/verify-evidence/m1-single-entry-20261227/README.md)。按用户最新决定恢复原三项权限页。下方旧版从权限页打开设置的路径已移除，保留设置操作与设备权限解耦。

**历史开发包（设备权限与模型配置分离）**　[实拍短片](../work/verify-evidence/m1-permission-split-20261227/Wick-M1.mp4) · [本轮记录](../work/verify-evidence/m1-permission-split-20261227/README.md)。包内 app.asar 摘要前 12 位 89cd340473de。196 项测试、独立包 112 张截图与补充 12 张截图通过。三项均拒绝时可从系统权限页直接打开设置，深色流程覆盖连接、选模和文字测试。设置窗口不再轮询设备权限，撤权不会自动取消文字测试。独立复核未发现可复现回归。真实授权、账号和用户验收待本人完成。

**此前 M1 本地开发包（2026-12-27，Apple Silicon）**　Electron 44.9.0，内嵌 Node 24.22.0。[交互图解](acceptance/m1/index.html) · [PDF](acceptance/m1/Wick-M1.pdf) · [隔离回归](README.md#隔离回归)。证据根目录为 `work/verify-evidence/wick-v2-m1-20261227-0144/`，未纳入 Git。

- **M1-00、01**　根目录 Pi 1.6.0 对照见 `00/compared.log`。开发包复制到仓库外后，仍从包内加载两个 Pi 1.12.0 和 7 个开放的 OAuth 模块，离线读到 1,767 个目录项并恢复选择。见 `verified/probe-pi.log` 和 `verified/detached.log`。账号缓存按连接隔离，确认失效后重启仍需重连。数据范围见[模型资料](../docs/data-dictionary.md#wick-v2-模型资料)。
- **M1-02、03、04**　根检查、V2 测试 180 项、构建、打包和两套串行窗口烟测通过。交付包的 `app.asar` 指纹前 12 位为 `f5ecbca4d574`。`verified/probe-models.log` 核对账号切换、离线恢复、认证与请求。`verified/packaged/stdout.json` 记录独立包主流程的 102 张明暗原图和 6 个正常退出的进程。用临时资料、合成旧配置与回环服务覆盖 T1 至 T4、T6 和 T5 的受控部分。两种认证均重启复测，启动时未发起推理。另测延迟落盘、写入失败提示与授权中退出。窗口、Pi 和网络发送真实运行，服务商响应、系统授权变化与浏览器操作受控。
- **复审补测**　`verified/recovery.log` 及 `verified/recovery/` 的 12 张原图覆盖续期被拒、限流、服务临时异常、主动取消、撤权恢复、令牌轮换后再测试及部分断开失败。七家登录均核对重开和异常处理。六家模拟过期，按实际状态和结构化错误码判断续期。OpenRouter 持有长效密钥，直接模拟模型接口故障。遇到服务异常先提示稍后重试，不把 503 归咎于本机断网。等待写入时不能重复测试。公共目录拒绝访问不影响用户凭据，授权确实失效后提示重连。断开时若清除选择失败，凭据已移除且无法再测试，原选择仍可辨认。
- **测试请求**　39 家 API Key 协议的 1,185 个内置图片模型共 5,120 组档位组合在本地截获，检查固定短文字、目标、认证、限额和限流不重试。可选范围另受账号目录限制。服务商的推理与输出计数方式不同，显式推理加回复合计最高 2,176 token，ChatGPT 订阅省略统一上限。详见[文字测试的限额](README.md#文字测试的限额)。
- **本机性能**　M0 和 M1 各 5 次交替启动，到岛可操作的中位数分别为 372 和 381 毫秒。另 5 次首次打开设置到可操作 150 毫秒，到可搜索 183 毫秒，筛选 15 毫秒。重复打开只有一个设置窗，期间网络请求为零。见 `verified/startup.log`、`verified/settings.log`。
- **验收边界**　M1 整体通过。T5 的真实账号登录、API Key、可能计费的文字测试和同包重启后复测未逐项确认。真实系统权限跨版本保留另行核对。M0 的局部认可保持原范围。

`8dc544c6` 的既有记录包括 `npm run check` 通过，`node --test test/wick-v2.test.ts v2/test/*.test.mjs` 通过 9 项，以及终端版和独立包的隔离窗口烟测通过。可查[权限测试](test/privacy.test.mjs)、[定位测试](test/placement.test.mjs)和[窗口烟测](smoke.mjs)。

在 macOS 仓库根目录串行运行 `npm run smoke:v2`、`npm run package:v2`、`npm run smoke:package:v2` 可复查。重新打包前先退出对应开发包。提交前本机证据位于 `work/verify-evidence/v2-commit-1798239471/`，未纳入 Git。烟测运行真实 Electron 窗口，模拟权限变化、打开设置、系统拖放和访达调用。

**原方案 C 选型实验（2026-12-26，非 V2 应用验收）**　M4 Pro、Electron 44.9.0、Node 24.22.0、Pi SDK 1.6.0。使用真实 utilityProcess 和 Pi 会话，模拟模型与工具。以下为本机临时证据，未纳入 Git。

- 性能对比共 36 轮。运行 `/tmp/wick-bench-Tw0zP7/bench/run.sh`，短会话 10 并发时，后台物理内存三轮中位数为原 C 75.1 MiB、独立进程 743.9 MiB、多线程 665.6 MiB。未计入 Home 和主进程，未测长历史。
- 故障注入在 `/tmp/wick-fault-wmjdEb` 运行 `node run.mjs`，7 个场景各 3 轮。普通模型和工具错误未拖累其他任务。同步阻塞 1 秒也延迟了其他后台任务和取消，Home 仍可响应。强杀后台后工具子进程 3 轮均残留，由实验程序清理。写入生效后崩溃可留下缺失结果的工具调用，实验程序补记未知结果的做法尚未在 V2 实现。

## 已确认的产品与设计决策

下列规格按行为列出触发条件、异常分支与验收场景。V1 已有的功能和界面不自动成为 V2 要求。

- [模型与会话](SPEC.md#模型与会话)和[消息与回答](SPEC.md#消息与回答)覆盖模型选择、连续输入、取消、延后处理、完整回复和表达方式。
- [灵动岛](SPEC.md#灵动岛)和[语音与现场](SPEC.md#语音与现场)覆盖焦点、状态、录音、字幕、播报与看屏。2026-12-27 修订 V10、V15、V31。Home 取消临时回答卡片，将[回答播报](SPEC.md#回答字幕与播报)从 M3 提前到 M2。录音、语音识别和按需查看语音截图仍在 M3。
- [任务交办与交付](SPEC.md#任务交办与交付)和[进程与恢复](SPEC.md#进程与恢复)覆盖执行者分工、任务详情、续接、交付及异常恢复。

### 首次激活与外观

- 2026-12-30 用户选定慵懒打哈欠的暹罗猫，沿用一套应用图标。设置采用暖纸与藏蓝配色，灵动岛固定深色。收起时用短文字配合聆听、思考、回答三种动效。岛内不放猫或喇叭，语音合成不单列为进度。保留字幕、取消、停止和语音输入时的截图提示。详见[设计约定](../DESIGN.md#全应用视觉方向)。

- 2026-12-28 用户选定 B 原生版气泡和[石墨灰展开底色](../work/verify-evidence/wick-native-20261228/tones/compare.html)，替代 V2 全程纯黑与双侧描边的约定。静息和物理刘海区域仍用黑色，银蓝曲线仅用于空对话。三项权限与权限策略不变。

- 2026-12-27 确认 Vega（`base-vega`）和 Neutral 中性色，替代视觉方向 A 的冷蓝控件强调与焦点配色。纯黑岛体、银蓝插画、品牌图标及语义色保持不变。该决定不改变 M1 开发和验收状态。
- 2026-12-27 用户确认恢复此前的蓝色，替代上条的控件强调与焦点配色决定。保留 Vega、Neutral 底色和调柔后的分组、遮罩与阴影。

- 2026-12-27 修订 V2 组件选型。Base UI 的适用范围从复杂交互扩大到所有已有对应组件的通用控件，包括普通按钮和文本输入。V30 暂留[现有设置弹窗](renderer/settings-common.tsx)，灵动岛的窗口行为仍由 Wick 控制。[导入边界测试](test/ui-boundary.test.mjs)随 `npm run check:ui` 运行，手写控件另由审查核对。
- 三项基础权限集中在岛内一屏。任一项未开启时可以收起或退出，不能跳过。权限检查不触发录音、截屏或桌面控制。
- 三个**开启**按钮统一使用文字，移除小箭头。首次麦克风请求仍使用系统授权框。
- 辅助功能与录屏使用靠近系统设置右下角的独立横向引导条。整行可拖动，跟手预览只显示紧凑图标与应用名。键盘回车可在访达定位应用。
- 静息、激活和草稿界面都不展示银色轨道环，见[设计规范](../DESIGN.md)。
- 用独立开发包体验真实应用身份。终端预览使用 Electron，两者的权限记录分开核对。

### 会话保留与恢复（V31、V33、V47）

- Home 只有一个长期逻辑会话。语音和文字共用该会话，重启、切换模型或话题后仍能接续。每个独立任务有自己的可恢复会话。
- 在隐私和授权范围内保留完整执行历史，包括消息、工具调用与结果、模型变更和压缩记录。用户可以检索、追溯和管理历史。M2 暂缓 Home 历史删除，用户仍可翻阅原文并继续对话。会话不保存原始语音、认证凭据或未经授权留存的现场内容。
- Pi 用原生 JSONL 会话文件保存执行历史，并据此构建本轮模型上下文。压缩上下文时保留原始历史，推理时按需读取。
- Home 不按天重置或因空闲压缩。当前由 Pi 生成摘要并选择近期消息。接入工具、技能和记忆后再评估策略。见[Home 上下文压缩](SPEC.md#home-上下文压缩)。
- Wick 用 SQLite 保存用户可见的对话、消息来源与投递状态、任务、资料索引、偏好和用量。Wick 通过稳定的会话和条目标识将消息与 Pi 执行记录关联。
- 用户正式提交文字或语音转写后，Wick 先保存消息和投递记录，再交给 Pi。执行期间的插话也遵循这一顺序。
- 恢复会话时不自动重放外部操作。继续执行前重新核对现场和授权。

### Agent 进程与任务回收（V30、V31、V34、V47）

2026-12-26 确认采用原方案 C。Home 独立常驻，后台任务共享一个按需启动的进程，在同一 JavaScript 主线程上异步并发。每个任务不另起进程或工作线程。

2026-12-28 确认保留上述进程分工，仅替代 Home 和后台进程各自直连服务商的设计。模型服务作为独立模块运行在 Electron 主进程内，统一管理服务商凭据、续期、请求和取消。M2 只接入 Home，M2-00 实测后通过 Electron utilityProcess IPC 通信。

- Home 和后台任务通过模型服务调用模型，不持有服务商凭据。每个后台任务保留独立的 Pi AgentSession、模型选择、上下文和 JSONL 历史。
- 任务空闲后释放运行对象，保留可恢复的历史。确认所有后台任务均空闲且没有待处理的操作后，退出后台进程。续接时按需重建。
- 主进程负责调度、授权、记录任务状态和清理 Wick 启动的工具进程。避免在共享线程执行长时间同步计算。单任务先单独取消，强制结束后台进程会中断其中所有在途任务。
- 后台异常退出时，主进程将受影响的执行标为中断。遇到已发出但没有结果的工具调用，先核实操作是否生效。结果未知时不自动重试。重开会话只恢复历史。

### 产物（V31、V33）

Home 和后台任务均可生成产物。现阶段，Home 生成的产物只在 Home 会话内查看，后台任务生成的产物只在对应任务内查看。其他产物设计暂未确定。

### 屏幕截图与消息关联（V17、V31、V47）

2026-12-31，M3 `0.3.0-m3.0`，基线 `57c9493e` 加本地改动，开发包 `c346ad82c21a`。以下规则取代早先聚焦窗口版本。手动附图（V18）另行评估。

- **开发**　[松开语音键](main/dictation.ts)和[灵动岛新发文字](main/home-ipc.ts)立即截取指针所在屏幕。插话独立绑定，历史重发不截。排除 Wick，不比对窗口名。按临时令牌处理取消和识别失败，提交后用现有消息序号生成不重复的 S 编号。采集失败留不可用标记。
- **模型上下文**　[Pi 消息投影](pi/compaction.ts)提供 entry，压缩摘要无 entry。[主进程](main/voice-scenes.ts)持有最近 32 个名额和回放。[静态工具](pi/voice-windows.ts)每次最多查看两张。正式发布后才把调用和结果保留在发起查看的原轮。停止、失败、中断均放弃暂存。回放达到 8 张或 4 MiB 时成批折叠，最多留最近两张，另受上下文容量和 8 MiB 请求上限约束。压缩卸载回放，内存原图仍可查。失权、锁屏、休眠、切换模型或账号、退出均清空。Pi JSONL、SQLite 和 M2 恢复契约不变。
- **自动验证**　[工程检查](../work/verify-evidence/screen-a-20261231-191453/check-verified.log)、[677 项测试及 11 组 TEAR 各 300 轮](../work/verify-evidence/screen-a-20261231-191453/test-verified.log)通过。Tart [源码](../work/verify-evidence/screen-a-20261231-191453/preview-final/stdout.json)和[签名包](../work/verify-evidence/screen-a-20261231-191453/packaged-verified/stdout.json)各 171 张窗口截图，页面与控制台均无错误。[Home 窗口](../work/verify-evidence/screen-a-20261231-191453/home-release/journey.json)与[中断重发](../work/verify-evidence/screen-a-20261231-191453/interrupt-final/result.json)均使用同一签名包。模拟输入不覆盖实际 Mac 采集。
- **独立审阅**　首轮发现入库后再查序号、未发布时过早折叠、助手重启后迟发采集、报错时提示缺失、文档与实现不一致。已改为事务内取得序号、按轮暂存折叠、仅就绪时采集，并修正提示与文档。复审确认上述五项修正，另提示压缩后丢失释放原因和录音提示孤字换行。已保留释放编号、精简文字并增加回归，独立收尾复核未发现剩余阻塞。[本地文字推理](../work/verify-evidence/screen-a-20261231-191453/local-model/result.json)在首次启动和重启后均通过。详见[验证记录](../work/verify-evidence/screen-a-20261231-191453/README.md)。
- **真实模型**　[三轮记录](../work/verify-evidence/screen-a-20261231-191453/live.jsonl)使用 OpenCode Go 的 DeepSeek V4.1 Flash。仅发送合成测试卡文件渲染图，C、D 对比及时间差正确。五次请求的 `usage.cacheRead` 依次为 0、512、0、1024、1792。工具定义及相邻请求的历史消息前缀保持一致。第二轮明确要求重查两张，历史 C 和重查的 C、D 同时随请求发送。
- **人工验收**　2027-01-01，开发包 `c346ad82c21a`。用户用语音询问 C 卡，Wick 正确读出取件信息和右侧圆形，并区分同屏的 D 卡。第二次仍用语音，Wick 读出 D 卡末尾新增的四位数。用户随后在灵动岛打字测试，确认可以识别。语音和文字查看当前屏幕通过。首轮两张卡同时可见，双图对比仍待单独验收。
- **历史回看**　同版真机测试中，“这是第四版，只回复收到”对应 S107。用户最小化文档后追问“第四版”的末尾数字，Wick 的回答引用了追问时的 S109，未读出数字。用户随后指定 S107，确认读数正确。按编号回看通过，自然语言选图未通过。工具参数未落盘，无法追溯首次实际请求的编号。
- **双图复测**　2027-01-01，签名包 `74f9a5b46bbd`。用户确认新寄存凭证两张均读对。Home 消息 158、160 分别标记两张凭证，前两轮回复未列出卡片数据。消息 162 仅要求对比“刚才那两张凭证”，没有指定编号。消息 163 引用 S158、S160，两张的编号、地点、截止时间、图形和颜色均正确，第一张晚 87 分钟。三轮分别记录 1、1、2 次模型用量，每次 `cacheRead` 为 9728。此次自然语言双图对比通过。工具参数未落盘，不能直接核验调用入参。

- **蓝桥测试卡回看与重启**　2027-01-01，签名包 `74f9a5b46bbd`。消息 164 对应测试卡。切到空白对照页后，用户以自然语言追问，回答 167 正确给出上排编号，未透露下排校验码。确认原进程退出并重新启动后，消息 164 至 167 仍在。用户确认重启后无法回看，下排校验码未出现在回答中。语音追问 168 将 S164 转写成了「S16四」，回答 169 为「我看不到」。随后用户打字明确指定 `S164`（消息 170），回答 171 明确提示截图不可用，未给出校验码。用户确认通过。此项验证重启后的可见行为，日志不保存工具参数或内存内容。

- **蓝桥测试卡锁屏回看**　2027-01-01，签名包 `74f9a5b46bbd`。用户确认锁屏后已解锁，Wick 进程保持运行。锁屏前消息 188 只得到「收到」。解锁后消息 190 指定查看 S188，回答 191 与用户提供的截图一致，说明 S188 不可用，未给出下排校验码，也未用 S190 的内容作答。两轮分别记录 1、2 次回答用量。此记录仅反映用户可见结果，无法从日志确认锁屏前原图是否可读或内存释放时点。

- **解锁后看新图**　同一签名包与进程。用户确认解锁后语音看屏读数正确。消息 192 的转写将「下排的校验码」写成「下派的教研码」，回答 193 引用 S192，上下两排数字均与[蓝桥测试卡](../work/verify-evidence/m3-restart-20270101-0558/Wick-M3-Restart.pdf)第一页一致。本轮记录两次回答用量，从消息入库到回答发布约 6 秒。

## 遗留问题

| 关联项 | 已知事实 | 待核实 |
| --- | --- | --- |
| V11、V30 | 独立包已跑通受控授权和正常重启，另有[本机 Qwen 真实回复](../work/verify-evidence/m1-hardening-20261228/local.json)，未使用真实账号 | M1 整体通过。[T5](M1.md#交付检查表) 两种连接方式的真实文字回复及重启复测仍缺分项记录 |
| V08、V09、V10、V12、V15、V31 | [隔离开发包](#m2-home)已核对插话、原应用焦点、四种播报与字幕组合、打断和重启 | M2 整体通过。继续跟踪长期对话体验、听感、实际首声及字幕。M3 再验语音提问和按录音键打断 |
| V32、V33、V35、V36、V40、V41 | 已明确内部调研与外部工程交办的边界 | 验证部分交办失败、并行追问、续接及停止跟踪时的真实状态。详情容器待定 |
| V30、V31、V34、V47 | 独立 Home 和主进程模型服务已接入，受控续期、断开、换号、取消和空闲不重发均有回归 | 仍需授权账号实测服务商行为。后台任务接入时再确定并发上限和回收时间，核对崩溃后未确认的操作 |
| V17、V31、V47 | [按消息查看屏幕](#屏幕截图与消息关联v17v31v47)已通过语音、文字查看当前屏幕及按编号回看的真机验收 | 自然语言单图和双图回看均有成功复测，早期曾选错图。重启后旧图不可用，[运行中撤权再恢复](#撤销录屏权限与历史图片)后旧图不可用、新图可读，均已通过。待验证多屏切换，评估调用延迟 |
| V31、V33、V47 | [Home 回归](#m2-home)覆盖相同内容的多次插话、跨存储恢复、用量去重、连续压缩和原文追溯 | 长期真实使用下的资料增长、换机与历史管理仍待确认。M2 没有删除入口 |
| N03 | 终端版拖动时出现 `sandbox_extension_consume failed: 1 (Operation not permitted)`。录像中已有的 Electron 条目随后开启 | 独立包是否复现、具体责任进程和影响。尚无证据归因于启动终端 |
| V06、N03 | 烟测拦截原生拖放，已有条目的录像不能证明首次添加成功 | 在列表无 Wick V2 条目时分别验证辅助功能和录屏的跨进程拖放、开关与返回状态 |
| V06、N01、N02 | 原临时签名的代码指纹随重打包改变，系统日志确认旧授权匹配失败。开发包默认改用 Apple Development，临时签名仅可显式选择 | 从旧包切换可能需要重授。核对同一开发身份连续升级后辅助功能、录屏和麦克风的实际保留、撤权与恢复，正式签名另验 |
| V03 | 重启后闲置再首次展开曾出现卡顿。[原本机测量](../work/verify-evidence/dwell-jank-95424d54/README.md)因模拟会话恢复异常作废 | 在可正常续聊的隔离资料下复测首次展开动画 |
| V02、N03 | 定位测试覆盖负坐标、窄屏和回退 | 多显示器实机切换、设置窗口跨屏跟随和显示器移除 |

## 维护规则

1. 迁移前查阅对应编号、封板入口、设计决策和未覆盖场景。迁移策略可选复用、复用改造、重建、重新设计、新增、待评估、决定废弃。只有用户明确确认后才记为决定废弃，并保留原因。
2. 功能、策略、状态或证据变化时同步更新对应行、总览和遗留问题。保留原编号，新增项使用新编号。可在仓库根目录运行 `rg '^\| [VN][0-9]+ (\|[^|]+){7}\|$' v2/MIGRATION.md | cut -d '|' -f 2,6` 核对编号与开发状态。
3. 开发状态使用未开始、进行中、部分完成、已完成或暂停。自动验证注明版本、命令、结果及模拟边界。V1 回归只证明 V1 行为。用户明确确认后才可把对应场景记为人工验收通过。
4. 保留已确认决策，变更时记录新决定及替代范围。获得提交授权后，将迁移记录和对应代码一起提交。提交、推送与发布分别遵循[仓库授权规则](../AGENTS.md)。

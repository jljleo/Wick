# Wick V2 M2 开发与验收记录

**2026-12-30　用户确认 M2 整体验收通过。**验收版本为签名开发包 `0.2.0-m2.0`，`app.asar` 的 SHA-256 前 12 位为 `54d1809bf470`。范围包括灵动岛文字对话、插话与停止、历史恢复、上下文压缩、本地朗读和回答字幕。

[该版本的自动验证](MIGRATION.md#灵动岛标题栏)覆盖无窗口测试、状态回归、隔离窗口和播报。[后续跟踪项](MIGRATION.md#遗留问题)包括真实服务商的长期对话与摘要质量、首声延迟与听感、字幕体验和应用升级后的系统权限保留情况。重启后闲置一段时间再首次展开灵动岛，曾出现偶发卡顿，仍需在本机复测。

## 历史版本与复测步骤

> **版本说明**　下文保留旧版验证记录。2026-12-29 起，Home 改用 Pi 原生压缩，停止后保留用户输入和状态。旧版分支回退和自定义摘要的验收结论不适用于当前实现。见[当前规格](M2.md#中断恢复协议)和[迁移记录](MIGRATION.md#m2-home)。

**2026-12-29 灵动岛停驻与停播**　见[该版验证与未覆盖项](MIGRATION.md#灵动岛停驻与停播)。

2026-12-28　Apple Silicon 开发包 `0.2.0-m2.0` · Pi 1.12.0 · Electron 44.9.0 · 基于 `01c5d41f` 和当时未提交的 M1 加固。保留原配置，未提交、未推送、未发布。

**2026-12-28 石墨灰岛面与对话**　[新签名包与验证](../work/verify-evidence/wick-native-20261228/README.md)（`ddba136b877f`）采用用户选定的石墨灰和 B 版填充气泡。24 行长答从第 1 行开始读，直接追问跟到新一轮。收起时区分旧回答字幕和新失败。设置保留「模型」「对话」导航，目录加载不再替换有焦点的按钮。可重试目录或从选择器直接管理停用的模型。详见[新旧窗口对照](../work/verify-evidence/wick-native-20261228/compare.html)。未使用真实账号发请求，真实权限和人工验收待完成。

**上一版设置与消息**　[签名包](../work/verify-evidence/wick-nav-1798466075150/README.md)将设置分为「模型」与「对话」。在模型页管理服务商，文字按钮悬停无下划线。对话恢复双侧气泡，保留多行草稿。先前版本的截图仅代表对应版本。

**上一版交互与接入更新**　[签名包验证](../work/verify-evidence/wick-vibe-1798464351721/README.md)覆盖服务商侧栏、连接测试、窄窗、对话阅读和多行草稿。OpenCode 系列请求使用 Pi 的会话参数。已在本机接收端核实请求头，本轮未调用线上账号。[设计参考](design/REFERENCES.md)

**此前更新**　[模型报错](../work/verify-evidence/wick-errors-31UlV1/README.md)在设置和对话里说明原因与下一步，错误码按需展开。[展开对话精简](../work/verify-evidence/wick-quiet-WRtMaX/README.md)移除了标题栏的播报提示和停播按钮，以及回答旁的朗读、复制按钮。[结束提示与产物摘要](../work/verify-evidence/wick-results-3zVzvt/README.md)共用 3.5 秒倒计时。失败原因向下显示，保留[静音系统通知](../work/verify-evidence/home-failure-20261228-4KL5z3/README.md)。此前已修正[收起后状态提示遮挡菜单栏](../work/verify-evidence/compact-state-20261228-OrJMP5/README.md)，此前已加入[服务商模型一键启停](../work/verify-evidence/provider-toggle-20261228-HlkamQ/README.md)并[移除上下文保温](../work/verify-evidence/remove-idle-20261228-901868/README.md)。下文原包的测试数量、实测、审阅和耗时均对应移除前的版本。

**复测步骤**　退出旧版后打开[本轮 Wick V2.app](release/mac-arm64/Wick%20V2.app)。自行重新打包时使用[默认开发包路径](README.md#独立-macos-开发包)。开发包沿用 Wick V2 Dev 资料。发送会把问题和所需上下文交给所选服务商，可能产生费用。测试文字会保留在本机，当前没有历史删除入口。请使用允许发送和保留的样例。详见[使用说明](README.md#和-wick-对话)。

1. 选好模型，输入「我叫小王」。等完整回答出现后退出重开，再问「我叫什么」。检查前一轮仍在、旧语音没有重播。
2. 请 Wick 比较几类笔记本电脑，思考时连续发送两次「只看五千元以内」。历史应留下两条补充，只出现一份最终建议。
3. 发起另一轮，生成时点「停止执行」。原消息下应显示「已停止」，重新打开后不会自动续答。选中已有回答的文字，按 ⌘C 复制。
4. 用鼠标或触控板移入灵动岛，约 300 毫秒时移出，应保持收起。再次移入，连续停留约 400 毫秒后展开，原应用仍可输入。移开后再快速移入，趁展开前单击，马上打字，应看到草稿。若点击落到后面的窗口，记录为失败。
5. 开启「语音回答」和「回答字幕」，请 Wick 朗读一段长回答。播报中应能看清全文和输入框，标题右侧只保留「设置」。点击其他应用，灵动岛应收起并继续朗读。悬停展开后移出指针，声音仍应继续。此时按 Esc，声音和字幕应停止，光标留在原应用。
6. 再发一轮。播报时输入一行草稿，不发送。在草稿末尾用中文输入法组词，按 Esc 应只取消选字。把指针移到「发送」，等提示出现再按一次 Esc，应收起并停播。重新单击灵动岛，确认原文和草稿都在，输入框获得焦点。关闭语音只保留字幕，确认其他应用的 Esc 仍可用。
7. 遇到回答失败时，检查刘海或胶囊下方能否看到原因，约 3.5 秒后是否恢复静息。点按允许投递的通知应打开对应记录。收起或重启后，旧失败不再提示。
8. 若遇到「全局 Esc 不可用」，单击灵动岛后按 Esc，检查是否停播。若仍被其他应用截获，记下冲突应用和现象，可在「设置」→「对话」关闭「语音回答」停播。未出现冲突时将这项记为未测。

| 维度 | 12 月 28 日原包结论 |
| --- | --- |
| 开发 | M2-00 至 06 已接入单个 Home。其余阶段保持原范围。默认开启语音回答，关闭回答字幕 |
| 自动回归 | 374 项 Node 测试通过，8 个 TEAR 模型各 300 轮、共 40,800 步。预览与独立包烟测各 142 张截图，控制台和页面错误均为零。见[原始日志](../work/verify-evidence/m2-home-20261228-0258/checks/25-gates.log)与[命令索引](../work/verify-evidence/m2-home-20261228-0258/README.md) |
| 受控验证 | 真实 Electron 加临时目录，服务商与系统权限受控。检查插话、用量、续期、停止、恢复、焦点、播报与开关 |
| 本机实测 | 独立包经测试专用的回环适配器请求本机 Qwen，MeloTTS 在本地合成，Web Audio 输出时间线实际推进。该适配器不作为应用的服务商选项。查看[重开后的回答](../work/verify-evidence/m2-home-20261228-0258/delivery-j/local/02-reopened.png)和[带声短片](../work/verify-evidence/m2-home-20261228-0258/delivery-j/clip/home-voice.mp4) |
| 独立审阅 | 八轮独立只读审阅完成。第八轮确认上轮四项修复证据，另发现跨词加粗会漏掉英文否定。已在原包复现并在新包复验修复，最后差异由开发者自查 |
| 人工验收 | 原包交付时尚未收到用户确认。没有使用私人账号或真实会话。尚未验证在线供应商、实际系统授权、升级保权、物理输入和真人听感。开发签名未公证 |

**已知限制**　当前适配器在 ChatGPT 订阅路径上无法指定服务端输出硬上限。Wick 按预算下指令、检查流式增量并复核最终内容与计量，超限不发布。返回用量仍照实记录。不能据此保证服务商在本地停止时也停止生成。API Key 路径已在受控传输中检查各适配器实际编码出的上限，详见[输出预留](README.md#home-的输出预留)与[回归](test/home-auth.test.mjs)。

**原包证据归属**　`app.asar` SHA-256 为 `04970a0e6cadabad222c7250720914d973d253698119e692cda6018ec0842e6d`。[本机证据](../work/verify-evidence/m2-home-20261228-0258/README.md)与[交互图](../work/verify-evidence/m2-home-20261228-0258/flow-j.html)存放在忽略目录，其他机器需自行运行[隔离回归](README.md#隔离回归)。

## 一条消息怎样成为正式回答

```mermaid
sequenceDiagram
    participant U as 灵动岛
    participant M as 主进程与 SQLite
    participant H as 常驻 Home 与 Pi JSONL
    participant S as 主进程模型服务
    participant P as 已选供应商
    U->>M: 正文和操作 ID
    M->>M: 授权、入库、固定执行与选模
    M-->>U: 确认已保存，清除对应草稿
    M->>H: 记录执行前位置，投递有序消息
    H->>S: IPC 提交上下文和消息关联
    S->>S: 复核连接版本、取消与请求身份
    S->>P: 带认证的请求
    P-->>S: 模型响应和已报告用量
    S-->>M: 按请求 ID 记账
    S-->>H: 结果，不含供应商凭据
    H->>M: 已落盘的助手条目、输入范围和正文
    M->>M: 核实磁盘与完整覆盖，事务提交
    M-->>U: 一次呈现全文
    U-->>M: 展开时回执回答和播放 ID
    M->>U: 独立进程合成后，本地播放
```

- **插话**　主进程在同一执行内持续接收输入。Pi 在检查点按顺序取走插话。若新输入先入库，旧候选无法覆盖全部消息，即使晚到也不能发布。Pi 已空闲时，Home 继续驱动遗漏的输入。已发布后的输入另开一轮。仅更换请求 ID、未增加用户输入的重复推理会在发出前被拒绝。
- **恢复**　例如第一轮确认「我叫小王」，第二轮输入「临时改名」后停止，再问「我叫什么」。恢复步骤只改变有效分支，保留原始文件。停止意图与恢复进度分开持久化，跨两次重启仍能核对同一个恢复标记。

```text
停止前  Pi       已完成问答 ─── 临时改名 ─── 未发布候选
                                      ╳ 不再作为当前路径
恢复后  Pi       已完成问答 ─┬─ 临时改名 ─── 未发布候选（原记录保留）
                           └─ 恢复标记 ─── 我叫什么（活动路径）
        历史      已完成问答 ─── 临时改名〔已停止〕─── 我叫什么
        模型输入   已完成问答 ────────────────────── 我叫什么
```

- **压缩**　按完整输入估算，正文每三字节折算一个 token，另计系统指令和消息开销。触发线取窗口的 75% 和扣除实际输出预留后的容量中较小者。本轮输入独立保留，往前最多给近期整轮原文分配 20% 的窗口。历史更早的部分与上一份摘要合并。无工具结果可清理。新窗口连摘要都装不下时提示失败，原记录仍可查看。
- **模型用量**　只有用户输入触发的回答与交接摘要按 `answer` 和 `handoff` 入账。空闲时不发起模型请求。旧版已记用量原样保留。
- **权限**　主进程内的[模型服务](main/model-service.ts)负责凭据、续期和向外请求。[Home](main/home-process.ts) 只拿最小运行环境和模型元数据，独占 Pi 写入。两者以 Electron IPC 通信。M2-00 的[受控对照](../work/verify-evidence/m2-home-20261228-0258/checks/00-transport.log)验证本机 HTTP 也可传输，未带网关票据的请求被拒绝。仅靠取消信号仍可能发出请求，主进程在出站前再核对执行和授权。应用选择 IPC，免去本地监听端口和第二套授权。独立子进程与主进程仍以同一 macOS 用户运行。

## 逐项核对

下表对应 [M2 验收标准](M2.md)。窗口、数据库、Pi 和语音进程均有真实执行。除标为本机 Qwen 的场景，服务商返回及故障均为测试输入。权限和鼠标坐标由隔离驱动控制。

| 场景 | 已核对的结果与证据 |
| --- | --- |
| T1 首次对话 | [本机 Qwen](../work/verify-evidence/m2-home-20261228-0258/delivery-j/local/result.json) 在独立包内完成两次启动，各推理一次。重开后带上前一问答，正确答出「小王」。旧回答未重播 |
| T2 插话 | [真实 Pi 队列](test/home-session.test.mjs)和[窗口流程](scripts/home-journey.mjs)覆盖相同正文、检查点前后和提交前的补充。每条都有独立 ID，只有覆盖全部输入的一份正式回答 |
| T3 正常退出 | [退出用例](test/home-recovery.test.mjs)覆盖首投前、已有对话、插话和生成结束后未发布。已停止状态跨两次重开保留，继续提问不携带停止内容 |
| T4 异常中断 | [独立包](../work/verify-evidence/m2-home-20261228-0258/delivery-j/interrupt/result.json)在启动、请求中和准备时终止测试 Home。另以真实 SQLite 和 JSONL 构造七处持久化断点重复恢复，包括同文插话、停止和恢复标记两侧。首次建库另有进程强停用例 |
| T5 发布边界 | [退出与播放](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/result.json)在提交后未绘制、等回执、已出声三处退出。每次重开只保留一份全文，未续播或补发 |
| T6 失败恢复 | [保存失败](../work/verify-evidence/m2-home-20261228-0258/delivery-j/home/06-save-failure.png)保留草稿，无供应商调用。[503](../work/verify-evidence/m2-home-20261228-0258/delivery-j/home/08-error.png)和无效回答提示不同。恢复位置异常、会话文件丢失、用户原文不符或无插话却多出回答时，保留历史并阻止续聊。分支校验不保证识别任意外部修改 |
| T7 压缩与换模 | [阈值](test/home-compaction.test.mjs)和[连续对话](test/home-continuity.test.mjs)覆盖换模、两次摘要、跨日、摘要前后停止和重开。已完成事实仍可追溯，停止标记未进入后续推理和摘要 |
| T8 不抢焦点 | [真实编辑窗与阅读位置](../work/verify-evidence/m2-home-20261228-0258/delivery-j/home/journey.json)验证光标、分页锚点、固定、收起、历史复制。新回答没有唤起卡片。无默认模型时仍可停止旧模型上未完成的执行 |
| T9 朗读 | [独立副本](scripts/voice-journey.mjs)验证四种组合、超过 120 字的回答、主动朗读、点击停播和新输入打断。缺模型、加载和输出失败仍可对话。[朗读正文](test/speech.test.mjs)覆盖中英数字、分段处的金额、数学条件和链接旁的否定词。[实包字幕](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/02-link-warning.png)和[另一段带声短片](../work/verify-evidence/m2-home-20261228-0258/delivery-j/warning-clip/home-voice.mp4)另测链接后加粗的「不要」。[中文域名](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/02-idn.png)的地址和参数不进入字幕，[英文警告](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/02-english-warning.png)保留了 Don’t 和金额。可听[中文](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/idn.wav)与[英文](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/english-warning.wav)两条合成片段，英文句中的 128 按中文数字读出，个别英文词发音较含混，待试听 |
| T10 M1 兼容 | 同一份隔离模型配置重开，保留连接和选择。权限、设置、启停、撤权、重启及连接测试独立跑通。[锁库时对话设置](../work/verify-evidence/m2-home-20261228-0258/delivery-j/home/00-unreadable-preferences.png)明确提示无法读取，解锁重新读取后恢复已保存的偏好。[启动时库被占用](../work/verify-evidence/m2-home-20261228-0258/delivery-j/home/03-startup-lock.png)也可在解锁后从记录或设置重新读取，恢复一个 Home 并可主动朗读。未打开 V1 资料。真实系统授权保留待用户核对 |
| T11 进程内恢复 | [停止与失败](test/home-recovery.test.mjs)后可直接提问。复制同文再次提交会生成新消息。发出前取消、旧事件和迟到插话均无后续旧调用 |
| T12 成功轮插话 | [两次压缩](test/home-continuity.test.mjs)前后追踪候选和最终回答。成功轮允许 Pi 保留早期候选，交接摘要输入区分「未发布候选」和「最终回答」，窗口与语音只收到最终回答 |
| T13 无效候选 | [受控窗口](../work/verify-evidence/m2-home-20261228-0258/delivery-j/interrupt/04-rejected.png)及[模型服务](test/home-model.test.mjs)拒绝截断、空白、仅思考、过程文字和异常结束。另用[锁定版本的 SDK](test/home-recovery.test.mjs)验证暂停、排队、处理中及消息未完成等五类异常样本。无发布、无朗读、无自动重发。失败事件带用量时只记一次 |
| T14 认证竞争 | [真实 SDK 续期](test/home-auth.test.mjs)使用合成令牌和受控响应。暂停续期后分别停止、断开、换号及正常继续。重开后无旧授权覆盖，失效身份未发模型请求 |
| T15 固定展开 | [回执与时限](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/result.json)覆盖移出、收起、撤权、迟到和超时。等待全文时收起可以继续，展开超时跳过自动播报。指针静止时出现字幕不展开 |
| T16 空闲请求 | [虚拟时钟与旧资料回归](test/home-idle.test.mjs)核对正常问答、空闲期间的请求数量和历史记录。见[本轮证据](../work/verify-evidence/remove-idle-20261228-901868/README.md) |

[总规格](SPEC.md)对应 A1、A2、A3 跨日、A4、A6 阈值、A8、B1 至 B3、C1、C2、C2a 至 C2c、D3 文字部分、D5、D6、F2。A6 用 200,000 窗口、20,000 预留，验证 149,999 未到线、150,000 到线、近期预算 40,000。B3 在推理中验证停止。没有验证工具清理、慢工具、录音、现场、截图输入、后台任务或工作台。

## 语音的实际路径与时序

使用 [sherpa-onnx 发布的中英文模型](https://k2-fsa.github.io/sherpa/onnx/tts/pretrained_models/vits.html) `vits-melo-tts-zh_en`。按[官方发布清单](https://github.com/k2-fsa/sherpa-onnx/releases/expanded_assets/tts-models)核对归档哈希。[资源脚本](scripts/prepare-voice.mjs)逐份校验解包文件，连同模型说明、许可证和第三方声明一起打入开发包。上游包括 [MeloTTS 模型卡](https://huggingface.co/myshell-ai/MeloTTS-Chinese)和 [MIT 许可](https://github.com/myshell-ai/MeloTTS/blob/main/LICENSE)、[sherpa-onnx 的 Apache 2.0 许可](https://github.com/k2-fsa/sherpa-onnx/blob/v2.0.3/LICENSE)及 [ONNX Runtime 的 MIT 许可](https://github.com/microsoft/onnxruntime/blob/v1.28.2/LICENSE)。

复用仓库已有的 sherpa-onnx-node 2.0.3，无新增运行时依赖。原生模块随包放在 asar 之外，独立语音进程按需载入，使用四条 CPU 线程，空闲约 60 秒回收。[首次合成期间的进程采样](../work/verify-evidence/m2-home-20261228-0258/checks/25-speech.log)最高观测到约 465 MiB 常驻内存。这是一次采样，未测整个应用的内存峰值。[原始配置下的独立包复验](../work/verify-evidence/m2-home-20261228-0258/checks/25-idle-wall.log)从首段合成完成后开始计时，59.838 秒时语音进程仍在，60.093 秒时已退出。下一次朗读创建新语音进程，Home 进程始终未变。权限撤销、切换播放和显式停止都会作废旧的播放 ID。展开后 3 秒内未确认全文呈现会放弃该次自动播放。收起时无需等待隐藏页面绘制。没有放宽 CSP、执行既有库的 schema 迁移、改动 V1 或引入系统语音回退。

| 从主进程收到提交算起 | 首次进程，5 次 | 同进程第二次，5 次 |
| --- | ---: | ---: |
| 正式回答入库 | 65（62–66） | 17（16–18） |
| 窗口全文就绪 | 68（64–68） | 19（19–20） |
| 主进程收到呈现回执 | 71（67–76） | 27（24–27） |
| 首段音频可用 | 1427（1403–1432） | 348（346–351） |
| 音频输出推进 | 1609（1583–1615） | 391（379–393） |
| 从正式入库到开始输出的间隔 | 1546（1520–1550） | 374（363–376） |

测试句固定为「预算不能超过五千元。」每组先新启应用，再在同进程内合成同一句。首次不保证系统文件缓存为空。表内均为毫秒，中位数后列最小值与最大值，分段中位数不可直接相加。播放起点由 [Web Audio 输出时间](preload/audio.ts)观察，未测扬声器声压或听感。短片使用测试窗截图，按实测时序合入同一次合成的 PCM，没有录制桌面或麦克风。[测量口径](../work/verify-evidence/m2-home-20261228-0258/timing-plan.md) · [逐次时间](../work/verify-evidence/m2-home-20261228-0258/checks/25-pairs.log) · [开发包签名与资源](../work/verify-evidence/m2-home-20261228-0258/checks/25-sign.log)

## 回归和复核

[迁移状态](MIGRATION.md#m2-home)与[数据字典](../docs/data-dictionary.md#wick-v2-home)分别记录功能范围和数据保留约定。交付前在仓库根目录按[检查清单](M2.md#交付检查表)执行。真实 Electron 窗口场景串行运行，未触发手动扩展探索。

- 首轮由 `home_review`、`island_review`、`comment_sicko` 分别检查主进程与 Pi、灵动岛与播报、注释。已固化首次建库中断、重开后 JSONL 改动、对话偏好不可读、过程文字、失败计量、静止指针、否定词和 503 提示的失败样例。注释中两处外部 API 行为已在独立包核对。
- 自查补充缺少完整消息事件、无增量的过长结果、收起时停止播报和断开新默认模型后停止旧执行。完整 M1 回归还发现权限引导暂时隐藏时需保留悬停抑制，已增加中间状态断言。
- 第二轮 `home_recheck` 和 `surface_recheck` 发现了半角标点旁的否定词遗漏、金额拆段、设置误报和异常连续助手条目。已用失败样本复现并修复。偏好不可读时，执行层按关闭处理，设置页显示读取失败。
- [TEAR 五步反例](../work/verify-evidence/m2-home-20261228-0258/checks/11-counterexample.log)在一次输入上连续产生了两个候选。补测证实原主进程允许仅换请求 ID 再次调用。现按已投递的用户消息序号拦截重复推理。模型保留全部动作，并断言第二次请求被拒绝且磁盘回答不变。[原五步重放](../work/verify-evidence/m2-home-20261228-0258/checks/11-sequence.log)及 [Node 回归](test/home-host.test.mjs)均通过。
- 第三轮由 `final_review` 复审。随后在旧包复现[链接后的否定词遗漏](../work/verify-evidence/m2-home-20261228-0258/warning-repro/02-link-warning.png)和[启动时锁库](../work/verify-evidence/m2-home-20261228-0258/checks/13-boot-red.err)。自查又复现了[解锁后主动朗读失效](../work/verify-evidence/m2-home-20261228-0258/checks/13-boot-audio-window-red.err)。已修复并从原入口验证。受控传输还复现了[五种未完成内容被当成正式回答](../work/verify-evidence/m2-home-20261228-0258/checks/13-raw-split-red.log)。主进程现在检查原始停止原因和回答条目的状态，[保留已报告用量](../work/verify-evidence/m2-home-20261228-0258/checks/13-raw.log)。未观察真实在线供应商能否产生同类异常。
- 第四轮由 `delivery_recheck` 复审。随后复现了[中文域名和英文警告](../work/verify-evidence/m2-home-20261228-0258/checks/15-link-red.log)两处误读。[旧包实拍](../work/verify-evidence/m2-home-20261228-0258/idn-repro/02-idn.png)显示了本应省略的网址片段。新增了域名旁的否定词、两条相邻链接与年费写法的[回归](../work/verify-evidence/m2-home-20261228-0258/checks/15-final.log)。朗读采用本地文本规则，标点同时可能属于网址和正文，无法保证所有无空格的写法都能正确断句。原文始终保留。
- 第五轮由 `voice_boundary_recheck` 复审。[旧签名包](../work/verify-evidence/m2-home-20261228-0258/adjacent-repro/02-adjacent.png)及[定向测试](../work/verify-evidence/m2-home-20261228-0258/checks/17-prose-all-red.log)复现相邻网址丢失否定词、裸域名后的「切勿」和「元/年」被截去。修复后每个网址单独处理，中文警告不依赖固定词表。另将 [2,472 个组合](../work/verify-evidence/m2-home-20261228-0258/checks/25-adjacent-text.log)与[实包样本](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/02-adjacent.png)分开验证。听取[相邻网址](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/adjacent.wav)、[裸域名](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/domain-warning.wav)及[年费](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/rate.wav)的合成音频。相邻两个网址会提示两次「链接请看文字」。网址与后文之间建议保留空格或中文标点。朗读过滤仅帮助阅读，不能用来保护敏感信息。
- 第六轮 `spoken_prose_review` 复审后，[旧包实拍](../work/verify-evidence/m2-home-20261228-0258/sentence-repro/02-sentence.png)确认紧贴英文句点的 NEVER 会丢失。[原测试](../work/verify-evidence/m2-home-20261228-0258/checks/19-word-red.log)还复现了带冒号的参数片段被误读。现对疑似网址参数和英文句首分别判断，保留常见否定词。包含英文句点和问号的 [3,024 个组合](../work/verify-evidence/m2-home-20261228-0258/checks/25-sentence-text.log)已通过。仅合成时将「500 元/年」读为「500 元每年」，[字幕](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/02-rate.png)和原文仍保留斜杠。见[英文语音](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/sentence.wav)、[冒号](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/parameter.wav)和[逗号](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/list.wav)。
- 第七轮 `spoken_delivery` 复审后，复现了[中英混排警告被截去](../work/verify-evidence/m2-home-20261228-0258/mixed-repro/02-mixed.png)、[下划线参数被当成正文和费率分段](../work/verify-evidence/m2-home-20261228-0258/checks/21-words-red.log)。现在识别混排词与成对格式符，分段时保留完整计费单位。对照[修复后字幕](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/02-mixed.png)、[混排警告](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/mixed.wav)、[参数省略](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/opaque.wav)与[较长句中的年费](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/period.wav)。[5,489 个组合](../work/verify-evidence/m2-home-20261228-0258/checks/25-mixed-text.log)与签名包里的[十四条原文复制、五次主动朗读](../work/verify-evidence/m2-home-20261228-0258/checks/25-bilingual.log)分别验证。复制检查使用替身接收原文，未触碰系统剪贴板。
- 自查时在包内复现了连续感叹号让播报中途停止。[单个标点产生的音频](../work/verify-evidence/m2-home-20261228-0258/checks/22-punctuation-probe.log)低于有效音量，导致「先核对金额！！不要付款 128 元。」只播第一句。现在把末尾标点留在原句，跳过没有文字和数字的装饰行。[实包复验](../work/verify-evidence/m2-home-20261228-0258/checks/25-speech.log)确认两段都正常结束。可听取[连续两句的合成音频](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/repeated.wav)。
- 第八轮 `m2_acceptance_recheck` 核对了第七轮提出的三处问题和连续标点的回归，发现词组加粗时还可能漏掉英文否定词。例如 `See https://example.org/a?bill=123,**NEVER pay** 128 yuan.` 的[旧包字幕](../work/verify-evidence/m2-home-20261228-0258/phrase-repro/02-phrase.png)丢了 NEVER，[失败用例](../work/verify-evidence/m2-home-20261228-0258/checks/25-phrase-red.log)复现相同结果。网址匹配在空格处结束，朗读处理现从原行查找配对标记。[96 种组合](../work/verify-evidence/m2-home-20261228-0258/checks/25-phrase-final.log)覆盖四类网址结尾、六个短语和四种格式。[新包字幕](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/02-phrase.png)、[NEVER pay](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/phrase.wav)与[Don’t pay](../work/verify-evidence/m2-home-20261228-0258/delivery-j/voice/contraction.wav)来自同一签名包。复制原文、自动播报与主动朗读分别核对。最后这处修复由开发者复验，未另作独立复审。
- [完整交付差异](../work/verify-evidence/m2-home-20261228-0258/handoff/m2.patch)以开发前工作区为基线。[第七轮后的代码改动](../work/verify-evidence/m2-home-20261228-0258/review-i/since-g.patch)与[第八轮后的修复](../work/verify-evidence/m2-home-20261228-0258/review-j/since-i.patch)分别保留。[源文件清单](../work/verify-evidence/m2-home-20261228-0258/handoff/tree.sha256)可复核当前代码。

# WALLA 个人助理 · 阶段 C 交互情景与研究证据档案

> **归档范围**：2026-12-12/13 早期方案中已被 [ADR-0005](../adr/0005-personal-companion-cognition-and-proactivity.md) 与阶段 A 实现取代的记忆方案草案、7 天双盲流程及旧路线差异说明已精简移除；本档案保留**尚未实施的阶段 C 交互情景/验收样例**、**竞品与源码调研证据**以及**论文与本地 SQLite/Pi 隔离实验数据**（阶段 C 接口契约见 [2026-12-13-walla-companion-architecture.md](./2026-12-13-walla-companion-architecture.md)）。

---

## 一、阶段 C 目标情景与行为验收样例（晨间交接 · 请缨 · 守约）

### 1. 最想体验的 60 秒（晨间交接 + 主动请缨）

假设用户昨晚明确说过「明早十点评审，先告诉我卡在哪里」，并交给 WALLA 两项任务：

| 时间 | 用户和 WALLA 的一段对话 | 依据 |
| --- | --- | --- |
| 0–10 秒 | 早晨用户唤起灵动岛，问「昨晚怎么样？」→「登录页还差你定一件事。文案改好了。」 | 读取两项任务最新状态和产物，按昨晚要求先说卡点。 |
| 10–25 秒 | 「哪件？」→「设计稿用验证码，需求写的是密码。你想先看哪份？」 | 指出分歧，保留两份来源，等待决定。 |
| 25–40 秒 | 「今天先干什么？」→「你说十点要评审，建议先把登录方式定下来。」 | 只用已知安排给建议，不改日历。 |
| 40–60 秒 | 选中需求段落问「这句什么意思？」→「它只规定首次登录，没要求每次都输密码。」说完停下。 | 结合当下选区与上一轮话题；看不清指代时只追问一句。 |

**主动请缨（换一个开头）**：用户未主动询问，后台核对任务刚发现登录方式冲突且临近十点评审，灵动岛留下一条可忽略提议：
> 十点评审要用的登录页，设计稿写验证码，需求写密码。我可以帮你把两处原文放在一起，或者拟一句会上能直接问的问题。
> **对照原文**　 **拟个问题**　 **先不用**

用户说「第二个」→ WALLA 给出可直接问的问题即停，不外发消息、不改需求。

### 2. 晨间自适应交接矩阵

| 早晨回到电脑时 | WALLA 的反应 |
| --- | --- |
| 两项任务顺利完成，没有要求早晨汇报 | 保持安静。问「昨晚怎么样」时，直接给结论和产物。 |
| 已核对两份材料，登录方式仍冲突 | 「十点评审前有一处要定。需求写密码，设计稿写验证码。要我把原文放一起吗？」 |
| 设计稿需要登录，核对尚未完成 | 「十点评审的设计稿还没核对，需要你登录。」沿用原任务的请求，避免再发一张相同的卡。 |
| 用户已知这处分歧且无变化，或已知评审取消 | 不重提。保留原任务记录，取消评审不等于任务已解决。 |
| 用户昨晚明确说「明早告诉我结果，没问题也说一声」 | 即使全部顺利也简短交代一次，范围限于这次约定。 |

### 3. 阶段 C 需补齐的两项底座能力与评审卡反应矩阵

1. **能回答「到底发现了什么」**：现有 [workspace-view.ts](../../src/storage/workspace-view.ts) 与 [workbench.ts](../../src/core/workbench.ts) 只暴露任务标识、标题、状态与更新时间；阶段 C 交接需按原任务和当次 Run 读取实际结果、依据或阻塞原因（无新事实时不为晨间交接调用模型）。
2. **能分清「有新结果」和「还欠用户一句交代」**：深化 [delivery-observer.ts](../../src/electron/delivery-observer.ts)（见 `IslandSurfaceProjector`），跟踪哪些变化已呈现、哪些仍需决定；打开主窗不等于逐项已读，已讲过的进展不主动重播。

**评审卡用户反应验收表**：

| 用户反应 | 预期界面与状态变化 | 对后续门禁的影响 |
| --- | --- | --- |
| 没点，继续写字 | 安静收起，同一分歧不重复弹 | 不推断喜欢或讨厌 |
| 「先不用」 | 撤下本次提议，原任务保留 | 仅抑制这次分歧，新证据出现才重判 |
| 「今天别提醒我评审」 | 显示「今天已静音」，可撤销 | 到期恢复；评审结束则提议随之失效 |
| 「这类事以后别提醒」 | 说明静音范围，允许修改或撤销 | 写入门禁在生成提议前过滤；安全审批仍有效 |
| 「对照原文」 | 已有材料直接展开；需后台取材则显关联任务与进度 | 不代表同意自动处理，也不授权修改需求 |

### 4. 从一次请缨到一次守约（`Commitment` 9:30 复查场景）

评审卡出现后用户说「九点半再查一次。如果两份材料还对不上，再告诉我」：
- **接单时**：仅在能可靠安排复查时确认，保留材料引用、复查时间与通知条件，不记为每日偏好。
- **等待期间**：不轮询看屏；评审取消则撤销；重启或休眠超期则静默失效、不补发过期建议。
- **复查时**：材料已一致则静默归档（用户仍可查结果）；仍冲突则附最新依据；材料不可读则记为明确「未能核实」态，不记为已解决。
- **边界**：可忽略提议（`Offer`）绝不阻塞原任务，需用户点头才能继续的任务才走 [Intervention](../../GLOSSARY.md)。

---

## 二、同类产品调研与源码实证 · 2026-12-12

依据官方文档、更新日志与开源源码静态阅读（未安装实测）：

| 产品与一手资料 | 关键机制 | 对 WALLA 的借鉴或规避 |
| --- | --- | --- |
| [HeyClicky 1.1.7](https://www.heyclicky.com/changelog) | 刘海下展开晨间建议，可预览产物/耗时/计划，支持执行/调整/丢弃；追问选项连续 8 组未点暂停 1 小时。 | 把任务提议与普通追问分开；能说明交付物再提议，耗时没把握就省略。 |
| [Highlight 刘海](https://help.highlightai.com/articles/1106536098-the-notch) / [桌面端](https://help.highlightai.com/articles/9051429450-the-highlight-desktop-app) | 刘海提醒可直接行动，忽略后自动收起；主窗处理长回答与多项工作。 | 灵动岛完成一次决定，对照证据或编辑产物再展开工作台。 |
| [Littlebird](https://docs.littlebird.ai/docs/meeting-notes/)（[Hover](https://docs.littlebird.ai/docs/hover/)、[Assistant Notes](https://docs.littlebird.ai/docs/assistant-notes/)、[Auto-Review](https://docs.littlebird.ai/docs/auto-review/)） | 双按 Option 唤起带选区/窗口的 Hover；会后单列本人承诺并支持[按系列忽略](https://docs.littlebird.ai/changelog/2026-11-27/)；Assistant Notes 与旧对话分离；自动执行规则不覆盖助手自发提议。 | 用户说「第二个，改成一句话」须沿用当时顺序并核实最新状态；助手自发提议始终保留原审批边界；纠正某项责任归属时只撤当次提醒，不过度泛化。 |
| [夸克电脑版划词](https://www.quark.cn/documents/help/text-selection) | 选中文字就近展示操作，易误触应用可屏蔽。 | 优先验证「选中后说一句」，避免每次选中都弹卡。 |
| [OpenClaw 记忆指南](https://docs.openclaw.ai/concepts/memory) | 影响行动的记忆保留来源、适用条件与失效时间，独立权限机制控制行动。 | 「今天先别提醒」有期限，「以后这类事不提醒」可撤销，均不能代替授权。 |
| [ChatGPT Pulse](https://openai.com/index/introducing-chatgpt-pulse/)（2026-06-17 [停用](https://help.openai.com/en/articles/6825453-chatgpt-release-notes)）& [Gemini Daily Brief](https://gemini.google/us/overview/daily-brief/) | 云端夜间汇总/晨报卡片，需订阅与云端连接（Workspace/聊天历史）。 | 印证盲目每日定时汇总 ROI 有限；WALLA 保持本地优先、按事件与明确守约触发。 |

### Ovo 开源源码静态深读（提交 [4a13362](https://github.com/dushaobindoudou/ovo/commit/4a13362672f51893fbc36156d3d4f0c0701d9036)）

- **少弹窗 ≠ 少花 Token**：Ovo 先经窗口 OCR 去重（[相似度 > 0.9 过滤](https://github.com/dushaobindoudou/ovo/blob/4a13362672f51893fbc36156d3d4f0c0701d9036/electron/event-processor.ts#L49-L65)），再由模型观察并合成建议后才[交通知层](https://github.com/dushaobindoudou/ovo/blob/4a13362672f51893fbc36156d3d4f0c0701d9036/electron/ipc-handlers.ts#L712-L716)——即使通知静音，[两次模型调用](https://github.com/dushaobindoudou/ovo/blob/4a13362672f51893fbc36156d3d4f0c0701d9036/electron/ipc-handlers.ts#L530-L611)仍已发生。**WALLA 因此把静音/去重/失效门禁前置到模型调用之前**（`ProactivityModule.evaluateTrigger`）。
- **延后不能代替失效**：Ovo [通知层](https://github.com/dushaobindoudou/ovo/blob/4a13362672f51893fbc36156d3d4f0c0701d9036/electron/main.ts#L163-L177)对打字/阅读仅延后最多两次；评审取消等状态变化必须直接撤回提议。
- **“忽略”勿误记为拒绝**：Ovo [普通弹窗忽略按钮](https://github.com/dushaobindoudou/ovo/blob/4a13362672f51893fbc36156d3d4f0c0701d9036/src/components/SuggestionPanel/SuggestionToastWindow.tsx#L329-L342)提交 `rejected` 触发[同类降频](https://github.com/dushaobindoudou/ovo/blob/4a13362672f51893fbc36156d3d4f0c0701d9036/electron/ipc/pipeline.ts#L68-L78)，且将拒绝规则写入提示词不能保证模型遵守；WALLA 把 `ignore` 与 `muteCategory` 分离并在宿主确定性门禁拦截。
- **接受反馈须真实闭环**：Ovo [长期服务邀请“要”按钮](https://github.com/dushaobindoudou/ovo/blob/4a13362672f51893fbc36156d3d4f0c0701d9036/src/components/SuggestionPanel/SuggestionToastWindow.tsx#L282-L297)发 `offer`，但[反馈处理器](https://github.com/dushaobindoudou/ovo/blob/4a13362672f51893fbc36156d3d4f0c0701d9036/electron/ipc/pipeline.ts#L79-L99)判断 `offer:` 前缀导致路径断链；WALLA 要求 `respondToOffer('accept')` 显式产出可测试的 `dispatchIntent`。

---

## 三、学术论文与 WALLA 本地隔离实验证据

### 1. 工程与论文参考

- **分层记忆架构**：[Anthropic 记忆研究](https://www.anthropic.com/research/components-of-agent-memory)（原始记录 / 提炼笔记 / 整理资料 / 注入上下文分离）、[Building always-on agents](https://claude.com/resources/articles/building-always-on-agents)（事实留引用、区分一次性跟进与重复日程）、[Claude Code 记忆](https://code.claude.com/docs/en/memory)（精简启动索引 + 按需加载）。
- **知识更新衰减（LongMemEval, ICLR 2025, §3.4 / 表 7）**：[97 题人工回放实验](https://proceedings.iclr.cc/paper_files/paper/2025/file/d813d324dbf0598bbdc9c8e79740ed01-Paper-Conference.pdf#page=21)中 GPT-4o-mini 单会话提取 100%，知识更新仅 66.7%——印证必须用结构化版本覆盖与撤回墓碑，不能只靠原始历史堆积。
- **过度个性化风险（OP-Bench, EMNLP 2026, §3.1–3.2.1）**：[100 道无需个性化的 Baiting 题](https://aclanthology.org/2026.emnlp-main.1168.pdf#page=6)中，GPT-4o-mini 无记忆得 99.60 分，接入 RAG（每题最多 5 条记忆）骤降至 59.00 分——印证盲目全量 RAG 的高误用代价，支持 WALLA 的精简条件注入（带 `[条件]` 标签）与「把『昨晚怎么样？』译成英文」反例测试。

### 2. WALLA 本地实测（基线 `21d4733`，隔离环境、零真实模型调用）

1. **会话助手复述残留（真实 [pi-session.ts](../../src/pi/pi-session.ts) + 模拟模型）**：

| 检查位置 | 标记甲（仅当轮注入） | 标记乙（被助手复述过） |
| --- | --- | --- |
| 首次模型请求 | 有 | 有 |
| 下一轮请求 / 重开会话后请求 | 无 | 有（来自助手历史） |
| 关闭后的 `session.jsonl` | 无 | 有（来自助手回复） |

> 结论：仅停止注入不足以阻止同会话历史复述带偏，因此 L1 遗忘需在当会话 `buildTurnContext` 注入最小撤销声明并如实披露原对话保留。

2. **`runtimeContext` 码点上限实测**：[agent-protocol.ts](../../src/core/agent-protocol.ts) 与 `pi-session.ts` 上限均为 **4,000 Unicode 码点**（Zod 4.6.7 放行 4,000 汉字或单码点表情，4,001 拒绝；分隔符计入上限）。

3. **SQLite 3.53.4 中文短词检索实测（Electron 44.9.0 Node 模式内存库）**：
   6 条合成记录（A 范围有效：①「首次登录改用验证码」、⑤「晨间汇报先讲卡点」、⑥「评审」；对照：② A 旧版「首次登录使用密码」、③ B 同文记录、④ A 已撤回「登录页也支持验证码」）：

| 搜索词 | FTS5 `unicode61` | FTS5 `trigram` | 范围+状态过滤后 `instr` 子串 | 不过滤 `instr` |
| --- | --- | --- | --- | --- |
| 登录 | 无 | 无 | ① | ①②③④ |
| 验证码 | 无 | ① | ① | ①③④ |
| 首次登录 | 无 | ① | ① | ①②③ |
| 卡点 | 无 | 无 | ⑤ | ⑤ |
| 评审 | ⑥ | 无 | ⑥ | ⑥ |
| 早上先说阻塞项 | 无 | 无 | 无 | 无 |

> 结论：SQLite [trigram 分词器](https://www.sqlite.org/fts5.html#the_trigram_tokenizer)对 <3 Unicode 字符查询失效，`unicode61` 对未分词中文二字词失效。单范围按 `(scope, status)` 索引过滤后扫子串 100 / 1,000 / 10,000 条（各 80 字，101 次热查询中位耗时）分别为 **0.024 / 0.213 / 2.403 ms**，按索引键精确查均 **< 0.001 ms**。因此检索必须先做范围/状态/撤回过滤，再对中文短词使用字面子串或元数据匹配。

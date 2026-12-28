# Wick V2 · M1 模型接入与设置

**2026-12-27　M1 整体验收通过。** 用户在验收结束后明确确认。M1 交付到选好默认模型、主动测试和重启恢复。灵动岛可以写草稿，退出后草稿清空。正式对话、语音和历史续聊留在后续阶段。

[独立开发包](release/mac-arm64/Wick%20V2.app) · [原验收版实拍与日志](../work/verify-evidence/m1-row-reconnect-20261227/README.md) · [交互图册（阶段版）](acceptance/m1/index.html) · [实施规格](M1.md)

## 本地加固复验

2026-12-28　以 `01c5d41f` 为基线，包含已接入的 Vega 与 Base UI。开发包 `0.2.0-m1.0`，摘要 `eae3b88c7844`。本轮由当前会话自查，尚无独立复审或新增人工验收。[复验记录和命令](../work/verify-evidence/m1-hardening-20261228/README.md)

| 用户操作 | 现在如何处理 | 核对 |
| --- | --- | --- |
| 取消登录后立刻换服务商 | 等旧登录结束，已关闭窗口的请求不能重开认证。过期续期结果不能覆盖新账号 | [宿主状态测试](test/model-host.tear.ts) · [凭据状态测试](test/accounts.tear.ts) |
| 凭据失效，或勾选后想反悔 | 岛上显示重新连接，保留本次草稿。服务商详情可撤销未保存的勾选 | [重连](../work/verify-evidence/m1-hardening-20261228/verified/island-reconnect.png) · [撤销](../work/verify-evidence/m1-hardening-20261228/verified/21c-unsaved-dark.png) |
| 登录后刷新目录 | OpenRouter 只展示个人清单与受支持目录的交集，缓存匹配具体型号及其价格、限额。未知型号待 SDK 确认 | [目录回归](test/model-catalog.test.mjs) |
| 用高推理档测试 | 共享限额接口为推理和文字一起预留最多 2,176 token，截断有独立提示。ChatGPT 订阅不传此上限 | [预算说明](README.md#文字测试的限额) |
| 正常退出再打开 | 真实开发包使用合成连接，借用 DeepSeek 的兼容协议，由本机 Qwen3-4B 实际生成两次 OK。无公网请求，未接入产品自定义地址 | [首次](../work/verify-evidence/m1-hardening-20261228/local-0.png) · [重开](../work/verify-evidence/m1-hardening-20261228/local-1.png) · [请求记录](../work/verify-evidence/m1-hardening-20261228/local.json) |

223 项 Node 测试和 6 个 TEAR 状态模型各 300 轮通过。独立包主流程和恢复演练共 154 张实拍，另有 2 张本机推理实拍。真实账号分项和系统权限保留仍待本人核验。

## 一次配置，三条路径

```mermaid
flowchart TB
  I[灵动岛] -->|打开设置，保留本次草稿| S[模型设置窗]
  S -->|预加载桥接| V[主进程校验窗口来源和参数]
  V --> H[ModelHost · 主进程内按需加载]
  H -->|连接服务商| A[Pi 认证]
  A -->|先保存凭据| C[(每家服务商独立文件)]
  A -->|再后台获取| L[模型目录]
  L -->|更新缓存| C
  H -->|保存启停名单| C
  H -->|选模型或调整推理强度| D[(全局默认选择)]
  H -->|手动测试连接| T[读取默认选择和对应凭据]
  D -.-> T
  C -.-> T
  T -->|Pi 发送固定短文字| P[所选服务商]
  P -->|返回文字或具体错误| S
```

**ModelHost** 负责协调登录、目录、选择和测试。窗口只提交操作，主进程决定能否执行。打开设置成功后灵动岛收起。设备权限引导留在灵动岛，已打开的设置窗不再为模型操作复查麦克风、录屏和辅助功能。

| 里程碑 | 实现 | 可核对的结果 |
| --- | --- | --- |
| 00 独立依赖 | V2 单独锁定 Pi 1.12.0，根项目保留 1.6.0 | [包内版本与回环请求](../work/verify-evidence/m1-row-reconnect-20261227/probe.log) |
| 01 数据隔离 | 每家连接独立存凭据、目录和停用名单，全局只记服务商、模型和推理档位 | [数据字典](../docs/data-dictionary.md#wick-v2-模型资料) |
| 02 认证与测试 | 账号或 API Key 连接，登录和拉取目录分开反馈。手动测试可能消耗额度 | [取消](../work/verify-evidence/m1-row-reconnect-20261227/verified/05-oauth-cancelled-light.png) · [目录重试](../work/verify-evidence/m1-row-reconnect-20261227/verified/06c-retry-light.png) · [文字回复](../work/verify-evidence/m1-row-reconnect-20261227/verified/11-text-passed-light.png) |
| 03 设置窗 | 按服务商管理可用模型，切换默认模型和推理强度 | [勾选](../work/verify-evidence/m1-row-reconnect-20261227/verified/21c-unsaved-light.png) · [选择器](../work/verify-evidence/m1-row-reconnect-20261227/verified/08-picker-light.png) |
| 04 唤起与恢复 | Dock 和菜单栏优先恢复已有设置窗，否则展开灵动岛。重启读取已保存配置 | [空会话](../work/verify-evidence/m1-row-reconnect-20261227/verified/empty-chat.png) · [账号重开](../work/verify-evidence/m1-row-reconnect-20261227/verified/32-oauth-reopened-light.png) · [密钥重开](../work/verify-evidence/m1-row-reconnect-20261227/verified/36-key-reopened-light.png) |

## 验收反馈改变了哪些行为

| 遇到的困惑 | 收尾版行为 |
| --- | --- |
| 权限引导挡住系统开关，模型配置有两个入口 | 引导放在设置窗外。权限页保留三项权限，未选模型时集中显示一个配置入口 |
| 登录成功后又报超时 | 先确认连接成功。列表加载失败时只重试目录，保留凭据 |
| 服务商详情只能管理连接 | 勾选决定哪些模型出现在切换列表，点保存一起生效，关闭放弃修改。当前默认模型须先切换才能停用 |
| 哪些操作会改默认模型 | 选模型和调整档位立即保存。新增服务商、刷新目录、测试连接都不会主动替换默认模型。断开默认服务商会清空选择 |
| 反复出现文字提示 | 刷新和成功状态用图标反馈。只有[凭据失效](../work/verify-evidence/m1-row-reconnect-20261227/verified/33a-reconnect-light.png)才显示行内重连，[限流](../work/verify-evidence/m1-row-reconnect-20261227/recovery/37b-renewal-limited-dark.png)或服务故障保留重试 |

重新认证成功会清掉上一连接的目录和停用名单。普通刷新和令牌续期保留名单。凭据在本机以明文存放，文件权限为 `0600`，请勿分享资料目录。

## 2026-12-27 原验收版交付基线

2026-12-26 至 27 日的 Git 记录覆盖 V1 封板、V2 权限预览和迁移盘点。M1 基于 `4a4346b3` 开发。独立包版本 `0.2.0-m1.0`，Apple Silicon，Apple Development 开发签名，未公证。以 [app.asar SHA-256](../work/verify-evidence/m1-row-reconnect-20261227/app.sha256) 前 12 位 `5a91901f97b9` 区分同版本的多次打包。

| 原验收版记录 | 结果 |
| --- | --- |
| [工程检查](../work/verify-evidence/m1-row-reconnect-20261227/check.log) · [回归](../work/verify-evidence/m1-row-reconnect-20261227/tests.log) · [构建](../work/verify-evidence/m1-row-reconnect-20261227/build.log) | 215 项通过，0 失败，0 跳过 |
| [独立包主流程](../work/verify-evidence/m1-row-reconnect-20261227/verified.log) · [异常恢复](../work/verify-evidence/m1-row-reconnect-20261227/recovery.log) | 隔离资料、受控服务响应，分别 133 和 12 张实拍，两组页面与控制台错误均为 0 |
| [切换记录](../work/verify-evidence/m1-row-reconnect-20261227/switch.log) | 收尾时重新核对当前包摘要、签名、截图清单和 V1 封板检查 |

**证据边界**　整体通过按本人确认记录。T5 真实账号与密钥的两种连接方式下可能计费的文字测试、重启复测和 macOS 跨包授权保留未逐项确认。旧包的独立 Pi 探针和五轮性能计时保留在[迁移记录](MIGRATION.md#v2-验证依据)，最后一包未重测这两项。最后一轮由本会话自查，未另派独立审阅。此后 `ddb7c694` 已接入 Vega 与 Base UI，`01c5d41f` 已接入 TEAR。

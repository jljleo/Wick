# Wave 4 双轴复审发现项（R1–R10）修复证据

复审基线：`feat/walla-wave4-desktop-control` @ `7eef8a5`（main 为对照基线）。全部按 TDD 先写红测试再实现，未削弱任何既有断言。

| ID | 问题 | 修复 | 验证证据（test file:test name） |
| --- | --- | --- | --- |
| R1 | Helper 回包 `aborted` 被 `.strict()` 拒绝；文本中止仍报 `performed: true` | `desktop-contract.ts` 双端契约补 `aborted`；Swift 文本/点击统一 `performed: !aborted` | `test/macos-helper.test.ts:desktop results carry the helper aborted flag through the strict contract` |
| R2.1 | 触发送接管时 `return nil` 吞掉用户真实点击/按键 | 三处改为 `return Unmanaged.passUnretained(event)` | `test/macos-helper.test.ts:desktop Swift code keeps takeover-shutoff, private input tagging and single-frame capture`（4 段断言） |
| R2.2 | `reportTakeover()` 不熔断进行中的本地输入循环 | `reportTakeover` 首行 `markAborted()` | 同上（`takeoverBody.includes('markAborted()')`） |
| R2.3 | 哨兵 userData 以 0 初始化/每次轮换 | 进程级随机非零 `private let sentinelUserData`，`makeEventSource` 不再改写 | 同上（`/private let sentinelUserData: Int64/`、源体不得含 `sentinelUserData =`） |
| R2.4 | `set_takeover_sentinel` 安装失败静默返回；端口不校验 `active` | Helper 回 `sentinel_unavailable`；`MacosHelperDesktopOsPort.setTakeoverSentinel` fail-closed 抛 `helper_takeover_unavailable` | `test/macos-helper.test.ts:takeover sentinel fails closed when the helper cannot install the tap` |
| R2.5 | 等待释放桌面锁时只清 mutex，哨兵仍生效 | `DesktopCapability.releaseHold(sessionId)` 统一释放帧/目标/锁/哨兵；`Workbench.onWaiting` 调用它 | `test/desktop-capability.test.ts:R4 关闭桌面操控的调用不登记 Run，急停只交回真正的持锁者` |
| R3.1 | 托盘/`Alt+Space` 唤起岛未记目标 | `DualWindowControllerOptions.onSummonTarget(true)`（summon 路径） | `test/window-topology.test.ts` 既有 summon 用例 + `npm run smoke:ui`（岛急停横幅） |
| R3.2 | 抽屉收起/失焦未清目标 | collapse、else 收起分支与 `handleMainBlur()` 调用 `onSummonTarget(false)` | 同上 |
| R3.3 | `clearPendingContext()` 重录唤起目标 | 改为清状态 + `clearSummonTarget()`，不再 `prepareHotkeyCapture()` | `test/voice-coordinator.test.ts:R3 取消只清空待发上下文，不再重录唤起目标` |
| R3.4 | 主工作台语音也按 `global_voice` 抓屏 | 按 `origin.window` 传 `surface: 'workbench' \| 'global_voice'` | `test/voice-coordinator.test.ts:R3 主工作台发起的语音按 workbench 表面提交` |
| R3.5 | 晚到异步响应回写陈旧目标 | `AutoContextCoordinator` 请求代际守卫（`#generation`） | `test/auto-context.test.ts:R3 晚到的唤起响应不得复活已清除的目标` |
| R4 | `DesktopCapability.execute()` 早退/异常泄漏 `#runs`；await 后无复检 | 单 try/finally 包裹，`#runs.set` 在 try 内；审批后 `throwIfAborted()` | `test/desktop-capability.test.ts:R4 设置读取期间被中止时不再继续注入` |
| R5 | 多行纯 ASCII 文本走键事件而非剪贴板 | 含 `\n`/`\r` 一律 `pasteWithClipboardRestore` | `test/macos-helper.test.ts` Swift 源码断言（`text.contains("\n")`） |
| R6 | 岛详情对比度不足、急停片未用危险令牌 | `.island-card-detail` 用 `--text-muted`（#948E84）；`.island-stop-chip` 用 `--danger-border`/`--danger-soft` | `test/ui-guardrails.test.js:灵动岛详情与急停片使用可读性主题令牌`（21/21） |
| R7 | `doctor` 桌面段缺 4 字段 | `desktop` 段补 `helperScreenCaptureReady`/`helperDesktopControlReady`/`screenRecordingPermission`/`accessibilityPermission`，探针同一进程读能力与权限 | `test/doctor.test.js:collectDoctorReport summarizes auth/caches/logs and never leaks credentials`（11/11） |
| R8 | 急停烟测只有单主题；资源协议逻辑留在 `host-app` | `ui-smoke` 同一次注入内切主题补 `companion-desktop-control-{dark,light}.png`；`loadAppResource` 迁入 `WindowShell` 并删除 host-app 单行透传 | `npm run smoke:ui -- --preset all --theme both`（两文件已产出）+ `npm run package:smoke` |
| R9 | 文档与打包文案不一致 | PRODUCT/requirements/DESIGN 对齐默认开启、无敏感遮蔽、四段设置；`electron-builder.yml` 隐私文案去掉「保存在本地任务库」 | 本次 diff + `npm run check:ui` |
| R10 | 重复清理/解析与死代码 | 合并 `onRunSettled`/`cleanupSession` 到 `releaseHold`；去 `ipc-actions.ts` 重复 `.parse(input)`；删未用 schema 别名与 Swift 未用 `emit` | `npm run check`（tsc + eslint 等价 tsc 检查）与 571/571 单测 |

## 串行验证快照（macOS 本机）

- `npm run check`：通过（含 `check:pi-sdk`、`check:ui`）。
- `SWIFTC=/tmp/swiftc-overlay.sh GOALLEAD_FORCE_HELPER_BUILD=1 npm run build`：通过（ASCII 源码用 VFS overlay 规避 swiftc 6.2 对非 ASCII 注释/字符串的 Chained Fixups malformed load command；仅本机构建环境，不入库）。
- `npm test`：571/571 通过。
- `npm run smoke:ui -- --preset all --theme both --size 960x640 --out /tmp/walla-wave4-smoke-r`：通过；`companion-desktop-control-dark.png` 与 `-light.png` 均生成。
- `npm run smoke:voice`：14/14 通过；`npm run smoke:desktop`：通过。
- `npm run package:dir && npm run package:smoke`：通过；`git diff --check`：通过。

## 未覆盖项（诚实声明）

- 真实 TCC 辅助功能/屏幕录制授权弹窗与真实桌面点击的端到端行为只能在已授权机器人工确认；自动回归覆盖契约、路由、源码哨兵结构与烟测渲染。
- R2 的物理鼠键接管无法在无 GUI 自动化中真实触发，故以源码结构断言 + 人工烟测脚本兜底。

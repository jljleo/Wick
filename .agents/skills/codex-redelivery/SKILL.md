---
name: codex-redelivery
description: 修改 Codex 未确认投递的人工重投、回执核对、停止跟进、断连和临时现场保留时，用 TLC 检查恢复会话期间失效的确认。
---

# Codex 原始现场重投

用户确认重投含图消息后，恢复原会话可能跨过现场有效期。旧确认不得继续投递，也不能静默改成仅发文字。

## 运行与判断

在仓库根目录用 pstack 的 `statechart` 运行 TLC。以下示例使用用户级安装，其他宿主换成当前技能目录下的 `scripts/statechart`。在仓库外查看 `report.md` 和 `chart.mmd`，逐条核对不变量及最短反例。

```sh
model="$PWD/.agents/skills/codex-redelivery/CodexRedelivery"
"$HOME/.agents/skills/statechart/scripts/statechart" "$model.tla" \
  --config "$model.cfg" --view "$model.view.mjs" --out "$(mktemp -d)"
```

2026-12-22 共 27 个状态、64 步，NoStaleSend 和无死锁检查通过。反向验证仅在临时副本中删除 Send 的 connected、following、retained 联合守卫。最短反例为确认重投 → 核对后恢复 → 现场过期 → 仍然发送。

## 对照实现

同步基线为 `33f80a5`。先运行 `git diff 33f80a5 -- src/codex/codex-coordinator.ts`，包含尚未提交的差异。逐项核对以下边界后才能更新基线。

2026-12-22 已对照 M1/M3 工作区。原线程恢复成功时，发送前仍同步核对连接、跟进和现场。新增的工作目录不符拒绝、补充回执迟到和非重投路径的拦截在当前模型范围外，分别用外部会话、审批恢复和交办测试核对。此次未改变模型、约束或基线提交。

2026-12-24 对照 `2db378b` 及本地差异。旧版专项请求已禁止重投，普通首次投递的确认、恢复、过期和发送检查不变。TLC 仍为 27 个状态、64 步，两项检查通过。旧记录拦截由会话测试覆盖，模型范围不变。

- Confirm 对应 retry 的原回执和跟进校验。Match 对应 recover 在同线程串行区内按 clientId 唯一匹配并释放现场。范围只含尚未被后续投递取代的原回执。
- Resume 对应 #supplement 的线程串行区。核对可先改回执，等待 thread/resume 时同线程回执写入需排队。
- Stop、Disconnect、Expire 对应 setFollow、disconnect、#retryInput。过期包含计时器迟到时的时钟检查。
- Send 对应 #send 的同步检查、记录和发起投递。NoStaleSend 在实际投递瞬间检查旧确认，后续断开不追溯已发消息。

范围限一个未确认的首次投递、一次带现场重投、无活跃轮次、原线程正常恢复。时间抽象为单次过期。未模拟替代线程、CLI 网络、重入、重复点击或执行结果。对照 test/m1-observation-approval.test.ts 和 test/codex-redelivery.tear.ts，先沿最短反例检查真实 await 边界。源码可达则补产品回归，不可达则修模型，保留不变量。

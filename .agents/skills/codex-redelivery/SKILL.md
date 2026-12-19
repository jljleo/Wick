---
name: codex-redelivery
description: 修改 Codex 未确认投递的人工重投、回执核对、停止跟进、断连和临时现场保留时，用 TLC 检查恢复会话期间失效的确认。
---

# Codex 原始现场重投

用户确认重投含图消息后，恢复原会话可能跨过现场有效期。旧确认不得继续投递，也不能静默改成仅发文字。

## 运行与判断

在仓库根目录执行以下命令，使用 TLC 1.7.4。用 /statechart 读取每次结果，输入本目录的 CodexRedelivery.tla、同名 .cfg 和 .view.mjs，输出到仓库外的临时目录。

```sh
java -cp "${TLA2TOOLS:-$HOME/.local/share/pstack-selected/0.9.185/tla2tools.jar}" tlc2.TLC -metadir "$(mktemp -d)" .agents/skills/codex-redelivery/CodexRedelivery.tla
```

2026-12-19 共 27 个状态、64 步，NoStaleSend 和无死锁检查通过。反向验证仅在临时副本中删除 Send 的 connected、following、retained 联合守卫。最短反例为确认重投 → 核对后恢复 → 现场过期 → 仍然发送。

## 对照实现

基线 d68c496 加本地修改，核对时 src/codex/codex-coordinator.ts 的 Git blob 为 7b2cdf961905b5fbe23c782b9594f47bd769d54c。用 git hash-object 对照。提交后只有逐项核对以下边界才能更新基线。

- Confirm 对应 retry 的原回执和跟进校验。Match 对应 recover 的 clientId 匹配和释放现场。
- Resume 对应 #supplement 的线程串行区。核对可先改回执，等待 thread/resume 时同线程回执写入需排队。
- Stop、Disconnect、Expire 对应 setFollow、disconnect、#retryInput。过期包含计时器迟到时的时钟检查。
- Send 对应 #send 的同步检查、记录和发起投递。NoStaleSend 在实际投递瞬间检查旧确认，后续断开不追溯已发消息。

范围限一个未确认的首次投递、一次带现场重投、无活跃轮次、原线程正常恢复。时间抽象为单次过期。未模拟替代线程、CLI 网络、重入、重复点击或执行结果。对照 test/m1-observation-approval.test.ts 和 test/codex-redelivery.tear.ts，先沿最短反例检查真实 await 边界。源码可达则补产品回归，不可达则修模型，保留不变量。

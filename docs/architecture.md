# GoalLead 目标架构

本文描述目标架构，不表示所有模块已经实现。当前代码与迁移边界见 [README](../README.md)。更新于 2026-10-26。

## 总体结构

```text
web/ renderer
  → preload 固定桥接
  → Electron main：来源校验、目录选择、生命周期与 IPC
    → Goal Workbench
      → Goal / Candidate / Evaluation / Run Store（SQLite）
      → Search Controller
        → Pi Generator（候选生成、修复与对抗搜索）
        → Verifier Host（内置插件、隔离、超时与证据）
```

Agent 是候选生成与攻击资源，不是用户需要管理的长期身份。Goal 与 Run 持久存在，进程与 PID 只是执行资源。

## 模块职责

| 模块 | 责任 |
| --- | --- |
| `goal-contract` | Goal、GoalSpec、Run、Candidate、Evaluation、Artifact 与预算契约 |
| `verifier-contract` | 插件 manifest、输入、评估结果、指标与版本规范 |
| `verifier-host` | 插件注册、版本选择、worker 隔离、取消、超时与异常分类 |
| `candidate-store` | 候选谱系、评估、最佳结果、事件与检查点持久化 |
| `search-controller` | 生成、修复、去重、接受、优化、停止与恢复 |
| `pi-generator` | 将 GoalSpec 和结构化失败转化为新候选或对抗输入 |
| `workbench-ipc` | 目标创建、运行控制、状态与证据查询 |
| `workspace-ui` | 任务卡片、GoalSpec、当前最佳结果、证据与产物 |

依赖方向：

```text
goal-contract / verifier-contract
  → verifier-host / candidate-store
  → search-controller / pi-generator
  → workbench-ipc
  → workspace-ui
```

## 数据模型

### Goal 与 Run

Goal 是用户持续拥有的任务。Run 是一次执行、重试或继续优化，不复制 Goal 卡片。

GoalSpec 在运行开始时锁定，包含插件特定输入、附件哈希、预算和验证配置。用户修改验收条件会产生新的 Goal 版本；旧评估不被覆盖。

### Candidate 与 Evaluation

Candidate 保存父代、代数、内容和状态。Evaluation 不可变，关联：

```text
goalHash + candidateHash + apiVersion + pluginVersion + environmentFingerprint
```

正确性是通过门禁，不与性能加权抵消。只有全部必需检查通过的候选，才能参与性能或其他指标比较。

### Artifact 与 Evidence

大型模型、预览和数据文件保存为带内容哈希的产物，数据库保存引用与元数据。评估保存支持结论的证据，以及明确未覆盖的范围。

## 搜索控制器

基本循环：

```text
generate → evaluate → repair → evaluate → accept
                                  └→ optionally optimize
```

控制器负责去重、候选谱系、最佳结果、预算、停滞、取消和恢复。首次通过即可停止，不预设多轮或固定 Agent 数量。

同一 Goal 同时最多一个活动 Run；不同 Goal 可以并行。创建草稿不占用进程，运行结束可以释放执行资源。

## 验证器插件

插件只负责解析 GoalSpec 并评估 Candidate，返回 `pass / fail / invalid / error`、问题、指标、证据和产物。

宿主负责版本选择、超时、取消、worker 回收、持久化和搜索。插件不能调用模型、修改 Goal、访问搜索控制器或自行决定交付成功。

首版只有显式注册的内置插件。第三方插件代码的信任与隔离是独立问题，不在首版范围。

## 对抗搜索

对抗搜索是另一种候选生成任务：生成使当前候选失败的输入或条件，再由确定性验证器确认。

它不能修改验收标准，也不能用文字质疑代替实际反例。目标缺口与候选失败分别记录。

## 安全与隔离

- 候选、附件和插件返回数据默认不可信。
- 首版优先使用数据或声明式候选，不直接执行任意生成代码。
- 验证任务使用独立 worker、墙钟超时、结果大小限制和临时目录。
- SQL 使用临时只读数据库与 authorizer。
- CAD 使用独立构建目录、外部导入限制和网格预算。
- utility process 不是完整 OS 沙箱；更高风险能力需要独立隔离设计。

## 持久化与恢复

候选完成评估后立即保存检查点。恢复只继续明确的未完成工作，不重复接受候选，不把迟到结果写入新 Run。

历史评估不可变。验证器或环境变化后需要新的评估，不能改写旧结论。

## 对现有资产的复用

继续复用 Electron、preload、严格 IPC、PiHost、模型认证、runId、取消与退出确认、SQLite 事务和受控测试方法。

当前仓库读取、同行 Agent 工具与 Agent 卡片不直接构成目标运行时。Goal、Candidate、Evaluation 和 Verifier 是新的领域对象，不能通过重命名旧 Agent 记录伪造迁移。

## 数据与本地资源

当前 SQLite 位于 Electron `userData/data/goallead.sqlite`，隔离环境通过 `GOALLEAD_USER_DATA_DIR` 指定。本地资源使用 `goallead://` 协议，renderer 通过固定 IPC 桥接访问主进程。目标 schema 采用显式版本和原位升级，旧数据保留，不转换成虚假的目标任务。

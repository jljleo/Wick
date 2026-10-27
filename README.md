# GoalLead

GoalLead 是一个本地优先、目标驱动、可验证的 Agent Runtime。它把用户意图转化为明确的验收标准，让 Agent 生成、修复和挑战候选，由确定性验证器裁决，最终交付可使用的产物与证据。

## 核心原则

- Goal 是用户拥有的一等工作对象，Agent 是后台执行资源。
- 模型负责生成与搜索，程序负责验证、预算、状态、恢复和权限。
- 首次通过即可停止；只有单次生成不足时才继续修复或搜索。
- 没有机器验收标准时可以探索，但不能宣称验证通过。
- 普通用户使用目标模板，插件作者使用验证器 SDK，不需要每个用户编写代码。

## 目标体验

一张卡片代表一个 Goal，重试和继续优化属于同一 Goal 的不同 Run。卡片显示目标、当前最佳结果、搜索指标、验证状态和待处理事项；点击后查看 GoalSpec、候选、证据和产物。

Agent 名称、PID、模型和进程信息属于高级执行详情，不是产品主角。

## 实现状态

本文描述目标产品。当前仓库处于目标运行时初始建设阶段，Candidate、Verifier 和搜索控制器仍需实现并单独验收。现有可运行应用只用于验证 Electron、Pi、持久化与界面基础设施，不代表完整产品能力。

## 开发运行

需要 Node.js 24 或更新版本和 npm。

```sh
npm install
npm start
```

| 命令 | 用途 |
| --- | --- |
| `npm start` / `npm run dev` | 构建并启动 Electron |
| `npm run build` | 构建到 `dist/` |
| `npm run check` | TypeScript 静态检查 |
| `npm test` | 自动测试 |

## 数据与边界

- SQLite 位于 Electron `userData/data/goallead.sqlite`。
- 隔离运行使用 `GOALLEAD_USER_DATA_DIR` 指定独立数据目录。
- 本地资源通过 `goallead://` 协议加载，renderer 通过固定 IPC 桥接调用主进程。
- 验证任务必须使用独立 worker、临时目录、资源限制和明确超时。
- 首版优先使用数据或声明式候选，不直接执行任意生成代码。
- utility process 不是完整 OS 权限沙箱；更高风险能力需要独立隔离设计。

## 文档入口

- [产品范围](docs/product.md)
- [目标架构](docs/architecture.md)
- [Agent 搜索运行时](docs/agent-runtime.md)
- [界面设计](DESIGN.md)
- [前端规范](docs/frontend-guidelines.md)
- [领域词汇](GLOSSARY.md)
- [架构决策](docs/decisions/0001-goal-driven-verifiable-runtime.md)
- [验证范围](docs/validation.md)
- [缺陷台账](docs/bugs.md)与[维护规范](docs/bug-management.md)

原始日志、临时截图和调研草稿保留在已忽略的 `work/`；正式文档不依赖这些文件存在。

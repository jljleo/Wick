# Wick 协作入口

按下表查阅对应文档。先区分产品目标、当前实现和验证结果。

## 核心文档

| 文档 | 何时查阅 |
| --- | --- |
| [README](README.md) | 安装、命令、环境变量与沙箱测试 |
| [PRODUCT](PRODUCT.md) | 产品定位、能力边界与出界项 |
| [DESIGN](DESIGN.md) | 双主题令牌、布局、交互与响应式基线 |
| [术语表](GLOSSARY.md) · [使用约定](docs/agents/domain.md) | 会话、交办、待办与现有工程实体的关系 |
| [架构](docs/architecture.md) | 模块分层、运行机制与安全边界 |
| [数据字典](docs/data-dictionary.md) | SQLite 表列、持久化 JSON、所有权与保留策略 |
| [任务与债务](tasks/todo.md) | 当前基线、后续路线与延后工程债务 |
| [验证与截图](.agents/skills/verify/) | UI/灵动岛/工作台行为变更、发版前的隔离 smoke 与证据 |

## 工程红线

- 身份归属与执行权限由主进程/Workbench 独占；所有宿主 IPC/桥接 `.strict()` 校验及 Renderer/`src/core/` 隔离由 `npm run check` 强制执行。
- 始终保留 `data/pi/settings.json`、`data/pi/auth.json`、模型配置与 `usage_records`；任务库清理或迁移只动任务表，不删用户配置与历史用量。
- 连接日常浏览器后，停止、取消、归档、删除或退出仅释放本应用自有资源与连接，绝不关闭用户的浏览器进程或已有标签页。
- 重大结构或安全面改动先征求确认（Ask first）：引入新的第三方运行时依赖（`@modelcontextprotocol/sdk` 已批准用于阶段 B）、放宽 [src/electron/csp.mjs](src/electron/csp.mjs)，或执行 SQLite schema 迁移。
- 未获用户明确指示，不执行 `git commit`、`git push` 或破坏性重置；保持用户原有工作区与配置不被覆盖。
- 修改前检索全部调用者；审阅判断见 [CODING_STANDARDS.md](CODING_STANDARDS.md)，命令与沙箱测试见 [README.md](README.md)。
- TDD 优先单跑受影响测试，涉及灵动岛或浏览器上下文时补跑对应 E2E；收尾按影响范围运行 `check` / `build` / `test`，严禁删减断言或放宽门槛。
- UI/灵动岛变更按 [验证与截图](.agents/skills/verify/SKILL.md) 跑隔离 smoke，并把 `work/verify-evidence/<run-id>/` 与 stdout 摘要带到 code review。
- macOS 上启动真实 Electron 窗口的测试与烟测须串行执行。

## 协作约定

- **手动探索测试**　仅在用户明确调用时执行 [TEAR](.agents/skills/tear/SKILL.md)。`implement` 和 `implement-spec` 不自动触发或等待探索测试，照常执行 TDD、工单必跑检查（含指定的 TEAR 命令）与审查。多票集成交付时记录父 Issue、基线和集成版本，供用户随后调用 `/tear spec #123`。
- **规格与工单**　通过 `gh` 在 `jljleo/GoalLead` 的 GitHub Issues 统一维护规格、拆分票、依赖与状态。见[工单流程](docs/agents/issue-tracker.md)和[分流标签](docs/agents/triage-labels.md)。
- **并行 worktree**：新 worktree 复用依赖用 `cp -Rc node_modules <worktree>/node_modules`（APFS 克隆）；锁定文件变化时才重装。

# WALLA 协作入口

- 职责单一、不重复建账：产品边界看 [PRODUCT](PRODUCT.md)，视觉交互基线看 [DESIGN](DESIGN.md)，实现架构与数据字典看 [docs/architecture.md](docs/architecture.md)，进度路线与延后债务看 [tasks/todo.md](tasks/todo.md)。

## 核心文档

| 文档 | 何时查阅 |
| --- | --- |
| [README](README.md) | 安装、命令、环境变量与沙箱测试 |
| [PRODUCT](PRODUCT.md) | 产品定位、能力边界与出界项 |
| [DESIGN](DESIGN.md) | 双主题令牌、布局、交互与响应式基线 |
| [GLOSSARY](GLOSSARY.md) | 领域标准术语与禁用同义词 |
| [架构与数据](docs/architecture.md) | 模块分层、SQLite 表结构、持久化契约与安全边界 |
| [ADR](docs/adr/) | 关键架构取舍的 *why* 与已知权衡 |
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

- **领域与 ADR**：统一使用 [GLOSSARY.md](GLOSSARY.md) 术语（避免 `Avoid` 列同义词）；[docs/adr/](docs/adr/) 仅简短记录难以回退的架构取舍的 *why* 与权衡，不写 `status`/进度/schema 流水；决策推翻时写新 ADR、更新引用并删除旧文件（Git 留史）。
- **特性草稿与工单**：未开工特性的规格与拆分票放在 `.scratch/<feature>/`（`spec.md` + `issues/<NN>-<slug>.md`），合并完成后随手清理。
- **并行 worktree**：新 worktree 复用依赖用 `cp -Rc node_modules <worktree>/node_modules`（APFS 克隆）；锁定文件变化时才重装。

# WALLA 协作入口

- 核心文档固定为本文件与下表 7 份：区分需求、设计与进度，进度只记 [todo](tasks/todo.md)，未关闭缺陷只记 [bugs](docs/bugs.md)；新增独立文档前须说明为何不能写入现有 8 份。
- 按当前波次范围最小改动，不越波次或重复建账。

## 核心文档

| 文档 | 何时查阅 |
| --- | --- |
| [README](README.md) | 安装、命令、环境变量与沙箱测试 |
| [PRODUCT](PRODUCT.md) | 产品定位、已运行基线与出界项 |
| [DESIGN](DESIGN.md) | 双主题令牌、布局、交互与响应式基线 |
| [需求基线](docs/requirements.md) | 有效需求与后续阶段边界 |
| [架构与数据](docs/architecture.md) | 模块分层、SQLite 表结构与安全边界 |
| [任务状态](tasks/todo.md) | 唯一进度、最新验证快照与下一步 |
| [缺陷台账](docs/bugs.md) | 当前未关闭缺陷与延后工程债务 |

## 工程红线

- 身份归属与执行权限由主进程/Workbench 独占；所有宿主 IPC/桥接 `.strict()` 校验及 Renderer/`src/core/` 隔离由 `npm run check` 强制执行。
- 始终保留 `data/pi/settings.json`、`data/pi/auth.json`、模型配置与 `usage_records`；任务库清理或迁移只动任务表，不删用户配置与历史用量。
- 连接日常浏览器后，停止、取消、归档、删除或退出仅释放本应用自有资源与连接，绝不关闭用户的浏览器进程或已有标签页。
- 未获用户明确指示，不执行 `git commit`、`git push` 或破坏性重置；保持用户原有工作区与配置不被覆盖。
- 修改前检索全部调用者；审阅判断见 [CODING_STANDARDS.md](CODING_STANDARDS.md)，命令与沙箱测试见 [README.md](README.md)。
- TDD 优先单跑受影响测试，涉及灵动岛或浏览器上下文时补跑对应 E2E；收尾按影响范围运行 `check` / `build` / `test`，严禁删减断言或放宽门槛。
- macOS 上启动真实 Electron 窗口的测试与烟测须串行执行。

## Agent 约定

- **Issue tracker**：使用 `.scratch/<feature>/` Markdown，见 [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md)。
- **Triage labels**：五类规范标签映射见 [docs/agents/triage-labels.md](docs/agents/triage-labels.md)。
- **Domain docs**：单上下文术语表 [GLOSSARY.md](GLOSSARY.md) 与决策记录 [docs/adr/](docs/adr/)，使用约定见 [docs/agents/domain.md](docs/agents/domain.md)。

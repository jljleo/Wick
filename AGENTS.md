# WALLA 协作入口

- 对齐用户目标，以真实场景和可运行的回归测试验证最小改动。按需加固，不越过当前波次或重复建账。
- 核心文档固定为本文件和下表 7 份。区分需求、设计和进度，勿把目标当作实现。进度只更新 [todo](tasks/todo.md)，未关闭缺陷只维护在 [bugs](docs/bugs.md)。
- 技能参考和临时记录不替代核心文档。新增独立文档前须说明为何不能写入现有 8 份。

## 核心文档

| 文档 | 职责 |
| --- | --- |
| [README](README.md) | 项目介绍、环境安装、开发与验证命令 |
| [PRODUCT](PRODUCT.md) | 产品目标、当前基线与演进边界 |
| [DESIGN](DESIGN.md) | 双主题视觉令牌、布局、关键交互与响应式基线 |
| [需求基线](docs/requirements.md) | 当前有效需求与下一阶段产品方向 |
| [架构与数据](docs/architecture.md) | 当前模块分层、SQLite 表结构与安全边界 |
| [任务状态](tasks/todo.md) | 唯一进度、最新验证快照与下一步 |
| [缺陷台账](docs/bugs.md) | 当前未关闭的真实缺陷（历史关闭项见 Git 历史） |

## 工程红线

- 所有 IPC 与外部输入必须在宿主边界用 Zod 严格校验。身份归属与权限由主进程/Workbench 拥有，Renderer 不直接接触文件系统、原始调试协议或未授权执行能力。
- 始终保留独立的 `data/pi/settings.json`、`data/pi/auth.json`、模型与供应商认证状态。不得因任务库重建或清理而删除用户配置或历史用量快照。
- 连接日常浏览器后，停止、取消、归档、删除或退出应用只释放本应用自有资源与连接，绝不关闭用户的浏览器进程或已有标签页。
- 未获用户明确指示，不执行 `git commit`、`git push` 或破坏性重置。保持用户原有工作区与配置不被意外覆盖。
- 修改前检索全部调用者。审阅见 [规范](CODING_STANDARDS.md)，命令和沙箱测试见 [README](README.md)。
- TDD 优先单跑受影响测试。涉及灵动岛或浏览器上下文时补跑对应 E2E。收尾按影响范围运行 `check` / `build` / `test`，严禁删减断言或放宽门槛。
- macOS 上会启动真实 Electron 窗口的测试与烟测须串行执行。

## Agent skills

### Issue tracker
使用 `.scratch/<feature>/` 下的 Markdown，见 `docs/agents/issue-tracker.md`。

### Triage labels
默认标签为 `needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`，见 `docs/agents/triage-labels.md`。

### Domain docs
根目录下的 `GLOSSARY.md` 和 `docs/adr/` 采用单一上下文，见 `docs/agents/domain.md`。

# CodeLead 协作入口

## 防跑偏铁律

1. **先跑通最小端到端闭环，再按真实问题加固**。没有用户场景可实际运行前，禁止编写数百行形式化规格、重型数据库账本、系统级探针或同步流水账。
2. **文档固定为本文件与下表 7 个核心文件**。任何进度只更新 [todo](tasks/todo.md)，未关闭缺陷只维护在 [bugs](docs/bugs.md)。新增独立文档前必须先说明为什么不能写进现有 8 个文件。
3. **不把未实现目标写成已实现**。需求、设计与进度各自独立，变更先对齐用户目标再改代码。
4. **最小步伐微迭代护栏**：
   - **单步控量**：每个实现任务严格控制在 `≤ 3–5` 个文件 / `≤ 200–300` 行新增代码（同步契约胶水与测试时须预先说明）；
   - **单一可见成果**：每步只做一件事并产出一个可独立验证的真实结果；
   - **先验收再推进**：完成并跑通当前步骤验证后暂停，经用户确认再进入下一步；
   - **替换即删旧**：新能力替代旧实现或确认死代码后当步删除，禁止新旧并存堆积。

## 核心文档

| 文档 | 职责 |
| --- | --- |
| [README](README.md) | 项目介绍、环境安装、开发与验证命令 |
| [PRODUCT](PRODUCT.md) | 产品目标、当前基线与演进边界 |
| [DESIGN](DESIGN.md) | 视觉令牌、浅色布局、关键交互与响应式基线 |
| [需求基线](docs/requirements.md) | 当前有效需求与下一阶段产品方向 |
| [架构与数据](docs/architecture.md) | 当前模块分层、SQLite v8 表结构与安全边界 |
| [任务状态](tasks/todo.md) | 唯一进度、最新验证快照与下一步 |
| [缺陷台账](docs/bugs.md) | 当前未关闭的真实缺陷（历史关闭项见 Git 历史） |

## 工程红线

- **信任边界**：所有 IPC 与外部输入必须在宿主边界用 Zod 严格校验；身份归属与权限由主进程/Workbench 拥有，Renderer 不直接接触文件系统、原始调试协议或未授权执行能力。
- **用户数据隔离**：始终保留独立的 `data/pi/settings.json`、`data/pi/auth.json`、模型与供应商认证状态；不得因任务库重建或清理而删除用户配置或历史用量快照。
- **保护用户浏览器**：连接日常浏览器后，停止、取消、归档、删除或退出应用只释放本应用自有资源与连接，绝不关闭用户的浏览器进程或已有标签页。
- **修改与验证**：修改前先检索全部调用者；审阅判断准则见 [CODING_STANDARDS](CODING_STANDARDS.md)。日常单文件 TDD 优先单跑 `npx vitest run <file>` 或 `node --test <file>`；完成后运行与影响面匹配的真实检查（以 `package.json` 为准，如 `npm run check`、`npm run build`、`npm test`）并如实报告结果与未覆盖项，严禁删减断言或放宽门槛。
- **Git 纪律**：未获用户明确指示，不执行 `git commit`、`git push` 或破坏性重置；保持用户原有工作区与配置不被意外覆盖。

## Agent skills

### Issue tracker

Local markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.

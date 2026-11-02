# GoalLead

GoalLead 是一个面向个人用户的本地 Browser Use 控制台。用户通过类似群聊的 IM 创建和继续网页任务，通过卡片查看浏览器状态、动作、截图与结果。

现有 Pi Agent 负责推理，Browser Use CLI 负责浏览器控制。本地执行链与群聊、人工待办已接入；下一步完成卡片详情与浏览器工作展示，未来可扩展少量并行 worker。Docker 和其他 worker 类型留待后续版本。

## 当前实现

已完成：

- 本地 worker 的执行、取消、超时、关闭和统一结果契约。
- 独立 Chromium Profile、Browser Use CLI、会话保持、截图和独立工作目录。
- 输出上限、最小环境变量、进程组清理以及真实合成网页集成测试。
- Pi 的 `browser_exec` 工具、宿主 ExecutionId、取消映射和结构化工具结果。
- 浏览器 started/finished 事件经现有 SQLite 与严格 IPC 传递，包含截图相对引用。
- 群聊创建新任务、人工确认/选择/输入与方案响应，以及首次本地执行权限披露。
- 草稿按项目和请求隔离，失败首发重试同一身份，小窗口可切换群聊与任务清单。
- 动态人工问答第一版：Agent 可提供任务相关的问题与选项，用户可选择预设答案，或在同组最后一项填写其他答案，也可稍后处理；已通过受控与合成任务的真实模型验证，新版界面人工验收待完成。

尚未接入：
- 完整卡片详情、行动痕迹、截图查看与实时浏览器预览。
- 并行 worker、Docker、Computer Use、团队或云端调度。

需求不明确时，Agent 可通过开放问答、选项、举例或理解核对持续多轮澄清；每次请求真实等待回应，沿用同一任务与已知信息，需求足够明确后给出方案供讨论确认。问答形式由当前缺口决定，不固定模板或总轮数。

## 安全边界

本地 worker 允许执行完整 Python，拥有当前 OS 用户的文件、网络和进程权限。它不是沙箱。默认使用独立浏览器 Profile，不连接用户正在使用的 Chrome，不向执行环境转发模型供应商凭证。

不要在不受信任的任务中使用真实账号或敏感文件。Docker 隔离将在后续版本单独设计和验收。

## 环境与安装

需要 Node.js 24 或更新版本、npm 和 `uv`。Python 与 Browser Use 依赖由项目锁定，不使用系统 Python。

```sh
npm install
uv sync --project workers/browser
uv run --project workers/browser browser-use install
```

最后一条命令按 Browser Use 官方安装方式下载 Chromium，只需在首次安装或浏览器版本变化时执行。

## 开发运行

```sh
npm start
```

这会启动当前 Electron 工作区。群聊与基础人工响应已接入；完整卡片详情、截图查看与实时预览仍待后续任务，不代表产品闭环已经完成。

| 命令 | 用途 |
| --- | --- |
| `npm start` / `npm run dev` | 构建并启动 Electron |
| `npm run build` | 构建到 `dist/` |
| `npm run check` | TypeScript 静态检查 |
| `npm test` | 自动测试，包括真实本地 browser-worker 合成网页集成 |
| `npm run accept:browser` | 分步浏览器人工验收演示，保留截图与报告，详见人工验收步骤 |
| `node --test test/worker-runtime.test.ts` | worker 契约与受控进程测试 |
| `node --test test/worker-runtime-integration.test.ts` | 真实 Chromium 与 Browser Use CLI 集成 |
| `node --test test/pi-browser-runtime.test.ts` | Pi 工具、取消与事件契约 |
| `node --test test/pi-browser-runtime-integration.test.ts` | 受控 Pi 回放驱动真实本地浏览器 |

隔离 Electron 数据使用 `GOALLEAD_USER_DATA_DIR` 指定独立目录。测试不得连接真实账号、真实浏览器 Profile 或外部网站。

## 文档入口

- [产品范围](docs/product.md)
- [目标架构](docs/architecture.md)
- [能力地图](docs/browser-use-capability-map.md)
- [worker-runtime 规格](docs/worker-runtime-spec.md)
- [pi-browser-runtime 规格](docs/pi-browser-runtime-spec.md)
- [界面设计](DESIGN.md)
- [前端规范](docs/frontend-guidelines.md)
- [领域词汇](GLOSSARY.md)
- [验证范围](docs/validation.md)
- [人工参与与验收步骤](docs/human-acceptance.md)
- [缺陷台账](docs/bugs.md)与[维护规范](docs/bug-management.md)

原始日志、临时截图、浏览器 Profile 和调研材料保留在已忽略的 `work/`；正式文档不依赖这些文件存在。

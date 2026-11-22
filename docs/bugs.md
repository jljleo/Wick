# CodeLead 未关闭缺陷台账

> 仅保留当前仍待修复的缺陷；历史已关闭条目可从 Git 历史追溯。

| 编号 | 优先级 | 状态 | 问题摘要 |
| --- | --- | --- | --- |
| [BUG-0172](#bug-0172) | P1 | 待修复 | 浏览器失败代码与 stdout/stderr 仅留在 Pi JSONL，工作记录无法直接诊断 |
| [BUG-0173](#bug-0173) | P1 | 待修复 | 模型缺少实际浏览器 harness 用法说明，真实任务反复猜错 API 后超时 |

## BUG-0172

- **现象**：2026-11-14 真实任务中 `browser_exec` 失败后，界面仅显示“浏览器执行失败”和“请求已停止或超时”，具体 `ModuleNotFoundError` / `SSLError` 等报错仅留在 Pi 会话 JSONL 中，未进入任务工作记录。
- **相关位置**：`src/pi-browser.ts`、`src/pi-session.ts`、`src/renderer/features/tasks/TaskDetailDialog.tsx`、`src/worker-local.ts`。
- **修复方向**：在工作记录事件中有界展示浏览器执行的参数摘要、输出与报错，先经本地合成页回归验证。

## BUG-0173

- **现象**：2026-11-14 真实模型任务中，模型反复猜测不存在的 `playwright` / `langchain_openai` 导入及不兼容接口，并在最终 `BrowserSession` 调用挂起至 5 分钟超时。
- **相关位置**：`src/pi-browser.ts`、`src/agent-skill-catalog.ts`、`src/pi-session.ts` 及 `workers/browser/`。
- **修复方向**：在工具描述与 `browser-use` 技能中明确可用接口示例，后续若迁移至统一浏览器能力抽象则同步替换工具契约。

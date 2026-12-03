# 07: 按 Run 嵌入执行过程时间轴

**What to build:** 用户在每个 Run 的回复上方看到对应的执行过程；运行中显示最新步骤，完成后默认折叠为步数和截图数，展开可检查该 Run 的步骤与截图上下文。

**Blocked by:** 03 — 常驻对话紧凑 Task 引用.

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):** 拥有新的 Run 时间轴展示模块、TaskDetail、ArtifactGallery、独立 WorkbenchView 层级的 Run 测试文件和真实 Electron smoke harness。与 04–06 可并行；不得修改它们的 Composer 文件或共享 workbench.test.tsx。不得改 IPC/store/Core/storage。

**Canonical contracts (when shared across tickets):** 仅使用现有 detail.runs、messages.runId、events.runId、event.id 和 event.browser.screenshots。N 是该 Run 非空执行事件数，M 是截图路径总数。runId=null 的事件进入末尾历史执行摘要；截图读取仍使用 taskId/sessionId/eventId/path 完整归属参数。

- [ ] 有对应 assistant 回复时时间轴位于该回复上方；活跃 Run 尚无回复时位于其用户指令之后，不出现在所有历史记录底部。
- [ ] 多轮 Run 的事件和截图不会串轮；同 Run 的新事件实时进入同一时间轴。
- [ ] 运行中默认展示最新非空步骤；Run 结束后自动折叠为「已执行 N 步」并在 M>0 时包含「含 M 张截图」。
- [ ] 已完成时间轴默认折叠；用户手动展开/收起后，后续无关同步不覆盖其选择。
- [ ] 展开 55 条记录不自动滚底、不改变用户阅读位置；新消息仅在原本贴底时自动跟随。
- [ ] 时间轴中的截图复用 ArtifactGallery 的懒加载、单张失败隔离、大图预览和左右切换；Quick Look 仍展示全量截图。
- [ ] runId=null 的旧事件可在历史执行摘要展开查看，不丢弃、不归入猜测的 Run。
- [ ] Verification commands pass: `npm run check && npm run test:ui` and `npm run smoke:ui -- --preset workbench --theme both --size 960x640`.

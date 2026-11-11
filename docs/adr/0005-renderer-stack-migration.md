# 迁移 Renderer 与工程栈，保留宿主执行架构

**状态**：已实施，待用户验收
**日期**：2026-11-03
**关联**：ADR-0002、ADR-0004；原长篇迁移方案已从工作树删除，可从 Git 历史追溯。

生产 Renderer 已从原生 HTML/命令式 DOM 迁移为 React 19 + TypeScript SPA，构建由 electron-vite 接管。样式采用 Tailwind 4 + 语义 CSS 变量 + 少量全局 CSS；宿主快照由 TanStack Query 管理，共享 UI 状态由 Zustand 管理，基础交互组件以 `src/renderer/components/ui/` 中的 shadcn/ui 源码为入口，Radix 仅作为其内部无头依赖。测试使用 Vitest/React Testing Library，保留 Node/Electron 宿主回归和真实 Electron 双窗口矩阵；发布使用 electron-builder，Main/Pi Worker 使用 Pino JSONL，Python browser worker 使用 JSONL 事件。

## 决策

- Renderer 只负责 UI 与交互，通过既有 Preload `GoalLeadApi` 调用宿主；不引入 Node、SQLite、Pi SDK、Shell、CDP 或任意文件能力。
- 保留 Workbench、PiHost、驻留 Utility Process、SQLite、严格 IPC、Python browser worker 及其身份和权限模型。
- 不采用 Next.js/SSR、全量 Tailwind 化、CSS-in-JS、重写 Agent Runtime、Drizzle 迁移或 pnpm Workspaces 作为本次迁移的前置条件。
- 迁移目标以行为等价、可诊断、可打包和可回归为准，不以技术名词数量或视觉 redesign 为准。

## 备选与拒绝理由

| 备选 | 结论 | 理由 |
| --- | --- | --- |
| 继续原生 DOM | 拒绝 | 多页面、多弹层、长生命周期状态和异步请求已超过手写 DOM 的维护边界 |
| Next.js/SSR | 拒绝 | Electron Renderer 不需要服务器运行时，增加部署和权限面 |
| 全量 Tailwind 化 | 拒绝 | 复杂状态、响应式、长文、滚动区、原生 dialog 和 `:has()` 规则仍是有效语义契约 |
| 重写 Workbench/PiHost/SQLite | 拒绝 | 已有执行、数据、安全和恢复语义是资产，重写收益不足且回归风险高 |
| 立即拆 pnpm Workspaces/Drizzle | 后置 | 当前没有必须拆包或重写已验证 SQL 的真实边界 |

## 后果

- Renderer 获得组件化、类型约束、Query/Zustand 状态边界和更细的组件测试。
- 迁移后已验证 Vitest 21/21、Node/Electron 253/253、两档真实 Electron 94 个场景，以及最新未签名 `.app`/DMG 的打包 smoke。
- 签名/公证、自动更新、Windows、VoiceOver、真实模型/账号、完整任务链和用户人工验收仍需独立完成；未签名本地产物不等于可公开发布。
- `base.css` 的两组 `:root` token、完整 Playwright Electron E2E、事件订阅和打包体积裁剪仍是后续技术债。

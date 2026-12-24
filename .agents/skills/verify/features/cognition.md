# 个人偏好

Wick 只展示用户明确保存且仍生效的全局偏好。开关控制后续对话和任务能否使用这些偏好。

## Sub-features

- `preferences` 展示偏好、出处和全局开关。
- `preferences-edit` 支持新增、编辑和确认忘记。

## How to get to it (user POV)

从灵动岛打开工作台，点击侧栏「个人偏好」。

## Driving it with smoke:ui

Preconditions: 先运行 `npm run build`，使用独立临时资料。

- **打开。** 运行 `npm run --silent smoke:ui -- --preset cognition --theme both --size 960x640 --out "work/verify-evidence/$(date +%Y%m%d-%H%M%S)"`。核对 `preferences-<theme>.png` 和 `preferences-edit-<theme>.png`。两种主题下 53 条偏好和长文本都不应横向溢出。
- **修改。** 新增一条偏好，修改内容，再确认忘记。检查列表恢复到 53 条。关闭开关后重新打开面板，确认开关状态和忘记结果，再启用。

## Gotchas

- 烟测不证明真实模型能判断用户表达。用 `node --test test/cognition-*.test.ts` 检查历史记录隔离、写入冲突、撤回和关闭后的注入规则。
- 用 `npm run test:ui -- test/ui/cognition-panel.test.tsx` 检查空态、出处、禁用和错误处理。

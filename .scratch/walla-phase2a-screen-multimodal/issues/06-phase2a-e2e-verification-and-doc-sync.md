# 06: Phase 2A 端到端验证、视觉烟测与文档同步

**What to build:** 编写覆盖 Phase 2A 全链路的集成与真实 Electron E2E 验证，执行完整门禁与双主题视觉烟测，并在确认实测全绿后将 Phase 2A 真实运行状态与待人工验收项同步至 `docs/architecture.md` 与 `tasks/todo.md`。

**Blocked by:** 04, 05

**Status:** done

**Scope & file ownership:**
- Owned: `test/electron-screen-e2e.test.ts`（或扩展既有 Electron E2E 测试夹具）, `docs/architecture.md`, `tasks/todo.md`
- Untouched: 除测试/文档外不新增业务功能；严禁删减既有断言或跳过测试用例

**E2E verification scenarios:**
1. **非视觉模型护栏**：选中 `supportsImage === false` 模型并附带看屏/粘贴图片发送时，返回明确错误且前端暂存图片芯片完整保留；切至 `supportsImage === true` 模型后可立即成功发送。
2. **默认落盘与删任务物理清除**：`ephemeral: false` 时，发送多张图片（含看屏与粘贴/拖入，并与 `Browser Tab` 共存）后，任务目录写入对应截图文件、`ArtifactGallery` / `ExecutionTimeline` 可通过 IPC 正常读取预览；调用 `deleteTask` 后截图文件被物理删除，同时 `data/pi/` 与 `usage_records` 历史用量完好保留。
3. **阅后即焚双零留存**：开启 `ephemeral: true` 后发送截图，校验任务目录产生 **0 个**新图片文件，且对应 Pi `session.jsonl` 中不包含任何传入 base64 字符串（仅含 `[图片仅当轮内存发送，未落盘保存]` 占位并可通过 `readSavedSessionUsage` 校验）。
4. **双主题视觉烟测与全量门禁**：实跑 `npm run check`、`npm run build`、`npm test` 与 `npm run smoke:ui -- --preset all --theme both --size 960x640`，确认零 console/page error 与零横向溢出。

**Acceptance criteria:**
- [x] `test/electron-screen-e2e.test.ts`（覆盖以上全部场景）真实通过，无 `skip`。
- [x] `npm run check && npm run build && npm test` 与 `npm run smoke:ui -- --preset all --theme both --size 960x640` 全部实跑通过。
- [x] `docs/architecture.md` 真实补充 `ScreenCapability`、`data/screen-settings.json` 与 `ephemeral` 会话持久化边界；`tasks/todo.md` 如实记录最新测试数字与仍待真机人工核查项（macOS 真实 TCC 授权弹窗、真实视觉模型多模态调用、真实窗口列表与避让时机）。

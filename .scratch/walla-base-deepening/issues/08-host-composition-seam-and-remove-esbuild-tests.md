# 08: 建立 HostApp 组装 seam、移除测试期 esbuild 并最终回归

**What to build:** 从 `src/electron/main.ts` 抽出可注入依赖的 `HostApp` 组装 `seam` 与纯函数 `DeliveryObserver`（`deliveryKeys` / `collectUnreadDeliveryIds` / `shouldShowDelivery`），让 `main.ts` 退化为薄 Electron OS `adapter` 入口；彻底移除 `test/electron-ipc.test.ts` 与 `test/companion-window.test.ts` 中的测试期 `esbuild.build()` 动态打包绕路，并完成全量与真机回归收口。

**Blocked by:** 07: 收口声明式 IPC 注册表（零 UI 改动）

**Status:** ready-for-agent

**Scope & file ownership:**
- Owned: `src/electron/host-app.ts` (new), `src/electron/delivery-observer.ts` (new), `src/electron/main.ts`, `test/electron-ipc.test.ts`, `test/companion-window.test.ts`, `docs/architecture.md`, `tasks/todo.md`
- Untouched: `src/renderer/`、`src/core/`、`src/storage/`、`src/browser/`、`src/pi/`、`electron.vite.config.ts`

**Canonical contracts:**
- `DeliveryObserver`（`src/electron/delivery-observer.ts`）：纯无副作用模块，导出 `deliveryKeys`、`collectUnreadDeliveryIds`、`shouldShowDelivery` 及增量观察器 factory，可不依赖任何 Electron API 直接单测。
- `HostOsAdapter` & `createHostApp(adapter, options?)`（`src/electron/host-app.ts`）：
  - 接收 OS 原语端口（窗口创建/焦点/显示、托盘与系统菜单、`shell.openExternal` / `showItemInFolder`、全局快捷键、应用生命周期与 `ipcMain.handle` 绑定器）及核心模块实例/工厂；
  - 不在模块加载时执行启动副作用，不持有模块级可变全局状态，支持干净 `shutdown()`；
  - `src/electron/main.ts` 仅负责实例化真实 Electron OS `adapter`、校验 `trusted()` 发送者并将打包路径/环境变量传入 `createHostApp`。

- [ ] `src/electron/main.ts` 模块加载时不再强制绑定全局可变状态；`deliveryKeys` / `collectUnreadDeliveryIds` / `shouldShowDelivery` 由 `src/electron/delivery-observer.ts` 独立导出并在无 Electron 环境下可直测。
- [ ] `test/electron-ipc.test.ts` 与 `test/companion-window.test.ts` 不再导入或调用 `esbuild`（零 `esbuild.build` / 虚拟插件打包），改为直接传入内存 `HostOsAdapter` 驱动 `createHostApp` 验证全部原有 IPC、安全校验、trusted 窗口检查、双窗焦点与交付通知断言（严禁删减既有安全或行为断言）。
- [ ] `docs/architecture.md` 同步反映深化后的 `HostApp`、`DeliveryObserver`、`CapabilityHub`、`InterventionCoordinator`、`ExecutionScheduler`、`SkillRegistry` 与双 Worker 分层。
- [ ] `tasks/todo.md` 追加本轮底座深化完成记录与真实验证快照。
- [ ] Verification commands pass: `npm run check && npm run build && npm test && npm run smoke:ui -- --preset all --theme both --size 960x640`

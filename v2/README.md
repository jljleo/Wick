# Wick V2 灵动岛预览

在仓库根目录运行 `npm run dev:v2`。命令会先构建再启动，改动源码后需要重启。终端按 Ctrl+C 可退出。原版继续使用 `npm run dev` 或 `npm start`。

## 体验

1. 如果原版 Wick、HeyClicky 等也在使用屏幕顶部，先退出重叠的浮窗应用，避免点击落到其他窗口。
2. 将鼠标移到刘海。灵动岛直接展开，原应用保留焦点。移出后自动收起。无刘海屏使用菜单栏下的小胶囊。
3. 单击岛内空白或输入框，输入一段草稿。指针离开后面板保持展开。
4. 按 Esc 或单击右上角箭头收起。再次展开时草稿还在，退出应用后草稿丢弃。

本轮只提供窗口交互和内存草稿。按回车不会发送消息。模型、屏幕读取、语音、任务和工作台尚未接入。接入正式功能前仍需完成全部权限设置，预览不会写入授权状态。

## 开发

- [主进程](main/index.ts)管理窗口、原生屏幕尺寸、焦点和透明区穿透。构建产物位于 `v2/dist/`，macOS 开发资料目录为 `~/Library/Application Support/Wick V2 Preview/`。
- [预加载](preload/index.ts)只接收布局和指针信息，向宿主请求切换鼠标穿透或释放焦点。
- [交互状态](core/island.ts)和[界面](renderer/index.tsx)处理悬停、固定、收起及重新进入。关闭时指针仍在岛内会抑制再次展开，直到离开或主动单击。
- 直接复用现有的 MacosHelperSupervisor、resolveIslandLayout 和 WickMark。V2 不加载原版 HostApp、Workbench、全局 Store 或用户数据库。

运行 `node --test test/wick-v2.test.ts` 检查状态转换和命中参数。运行 `npm run smoke:v2` 构建并启动独立临时资料目录的 Electron 窗口，模拟指针、点击和按键。截图保存在 `work/verify-evidence/`。原版双窗口烟测仍使用 `npm run smoke:ui`。

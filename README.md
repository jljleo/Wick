# Wick

本地优先的 macOS 桌面 AI 助手。留在原应用里提问、看屏、交办，回到灵动岛查进度、审批和核对结果。工作台与设置从岛内打开。

[隔离登录样例](#隔离登录样例) · [开发与验证](#开发与验证)

## 从源码启动

准备 Node.js 24 或更高版本、npm 和 Swift 编译器。在仓库根目录运行以下命令。

```sh
npm install
npm start
```

**日常启动和双击应用包会读取日常资料。** 验收请使用独立资料目录。已有本机验收包时，在交付目录运行 `启动演示.command`。只启动隔离应用用 `启动Wick.command`。

1. 按灵动岛引导配置模型。录音需要麦克风，Apple 识别另需语音识别权限。单修饰键和桌面操控需要辅助功能，看屏需要屏幕录制权限。
2. 默认按 `Alt+Space` 输入文字，按住右 `Option` 说话，轻点取消。已有设置优先。点「任务」看回执，点「放到桌面」查看资料。
3. 如需 Codex，先登录本机 Codex CLI，读[共享范围](#看屏与交办)，再到「设置 → 开发工具」同意连接。确认项目目录不授予 Wick 读取差异的权限。

## 看屏与交办

自动看屏默认开启。岛上发送或全局语音提交时，Wick 按需捕获当轮目标窗口。无法匹配时最多带上应用名和标题。工作台、已附图、明确拒绝看屏或关闭开关时跳过自动捕获。画面可能发给所选模型。Wick 只在当轮使用自动截图，手动附图默认随会话保存。

- **首次交办**　连接 Codex 前先确认共享范围。交办可以带当轮原话、窗口线索、选文、网址、显式文件引用和图片。不会附送个人记忆或无关历史。Codex 可自行保留这些记录。确认项目目录只决定工作位置，Wick 检查文件差异还需单独授权。
- **追加要求**　默认只带原话和显式上下文。明确指向当前画面时才带新现场。区分本轮已收到、下一轮排队和投递未确认。断连后先查原会话，重投可能重复执行。
- **核对结果**　分别查看执行者自报、命令记录、已授权目录的差异和证据缺口。桌面测试通过不能证明移动端可用。停止跟进会保留关联，外部任务仍可能继续运行。见[核对逻辑](src/codex/codex-verifier.ts)。

## 隔离登录样例

1. 在仓库根目录运行 `npm run demo:m1`。[生成器](scripts/m1-demo.mjs)创建独立的[故障项目](scripts/m1-login/)和本地 Git 基线，打印目录与回环网址。该命令只启动样例网页。
2. 保留服务终端，另开终端进入打印出的目录，运行 `npm test`。初始状态下鼠标命中用例失败，接口用例通过。用鼠标点击登录按钮复现故障，键盘提交走另一条路径。
3. 使用隔离的 Wick 完成交办。复验时运行 `npm test` 和 `git diff HEAD -- api.mjs server.mjs login.test.mjs`，再刷新网页点击登录。测试结果与实际点击分开记录。
4. 用 `Ctrl+C` 停止网页。再次运行生成器会创建新目录并保留旧项目。使用固定路径的签名包时，先确认外部执行已结束，撤销本轮文件夹授权。再次运行启动器会把旧项目移入 `history/`。旧会话仍指向原路径，不要从旧会话改写新项目。

## 开发与验证

[脚本清单](package.json) · [隔离烟测预设](.agents/skills/verify/features/README.md) · [macOS 签名](scripts/mac-sign.mjs)

| 目的 | 在仓库根目录运行 |
| --- | --- |
| 开发或诊断 | `npm run dev` 或 `npm run doctor`（脱敏只读） |
| 静态与契约检查 | `npm run check` |
| 回归 | `npm run test:ui` 或 `npm test`。后者先构建，再跑 UI 和 Node/Electron。`npm run test:all` 另含模型与属性测试，需 Bun。 |
| 无窗口测试 | `npm run build` 后执行 `npm run test:headless`。只扫顶层，[排除列表](scripts/run-headless-tests.mjs)中的套件需单跑。 |
| 隔离烟测 | 构建后按需运行 `npm run smoke:ui`、`npm run smoke:voice`、`npm run smoke:desktop` 或 `npm run smoke:dictation`。听写烟测要辅助功能权限。macOS 上真实窗口测试与烟测须串行。 |
| 本地包 | `npm run package:dir` 后用 `npm run package:smoke` 检查。指定证书时给打包命令追加 `-- -c.mac.identity="<证书标识>"`。 |

- 隔离运行指定 `WICK_USER_DATA_DIR` 和 `WICK_BRIDGE_PORT`（默认 `37219`）。**禁止复制日常 `data/pi/auth.json` 到测试目录**，OAuth 刷新令牌只能用一次。
- `SWIFTC` 可覆盖编译器路径。`WICK_FORCE_HELPER_BUILD=1 npm run build` 强制重编 Helper。沙箱可能拦截宿主 PID、回环端口或窗口访问，在获准环境单跑受影响的测试。
- 可选用 `git config core.hooksPath .githooks` 启用提交前检查和推送前 UI 测试。

### M1 验收预检

启动隔离包后替换两个绝对路径。检查 `violations` 和 `warnings`。专项预检核对验收用左 `Option`（`LeftOption`）、模型、权限和热键。Git SHA 只代表检出版本。

```sh
npm run acceptance:preflight -- --profile "/绝对路径/profile" --app "/绝对路径/Wick.app" --check-acceptance-state
```

可加 `--sign-identity "<证书标识>"` 核对签名。只看上次交办时保留 `--profile` 和路径，后面改用 `--last-run`，跳过运行与权限检查。

## 项目约定

[设计](DESIGN.md) · [数据字典](docs/data-dictionary.md)

运行 Wick 和 CI 无需安装 pstack。协作时参见[项目约定](AGENTS.md)。

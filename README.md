# Wick

本地优先的 macOS AI 助手。在当前应用提问、看屏、交办，到灵动岛查进度、审批、看结果或打开工作台和设置。

[看屏与交办](#看屏与交办) · [隔离登录样例](#隔离登录样例) · [开发与验证](#开发与验证) · [M1 验收预检](#m1-验收预检)

## 从源码启动

准备 Node.js 24+、npm 和 Swift 编译器，在仓库根目录运行 `npm install`。

- **日常使用**　`npm start` 或双击应用包，默认读取日常资料。
- **隔离验收**　使用独立目录的绝对路径，端口设为 `0` 自动分配（默认 `37219`）。不要复制日常的 `data/pi/auth.json`，OAuth 刷新令牌只能用一次。

  ```sh
  WICK_USER_DATA_DIR="$PWD/work/profile" WICK_BRIDGE_PORT=0 npm start
  ```

按岛上引导配置模型。录音需要麦克风，Apple 识别另需语音识别权限。单修饰键和桌面操控需要辅助功能，看屏需要屏幕录制权限。

默认 `Alt+Space` 输入文字，按住右 `Option` 说话，轻点取消。已有设置优先。点「任务」看回执，点「放到桌面」查看资料。

在「工作台 → 个人偏好」管理明确保存的全局偏好。关闭后，已有记录仍保留，后续对话和任务不再使用。

## 看屏与交办

**自动看屏默认开启，画面可能发给所选模型。** 岛上发送或全局语音提交时，Wick 按需截取目标窗口，仅当轮使用。匹配失败时最多带上应用名和标题。工作台、已附图、明确拒绝看屏或关闭开关时跳过自动捕获。手动附图默认随会话保存。

- **连接 Codex**　先登录本机 Codex CLI，在「设置 → 开发工具」确认共享范围。首次交办可带原话、窗口线索、选文、网址、显式文件引用和图片，不附个人记忆或无关历史。Codex 可保留记录。
- **追加要求**　默认只发原话和显式上下文。明确指向画面才带新现场。区分本轮已收到、下轮排队和投递未确认。断连后先查原会话，重投可能重复执行。
- **[核对结果](src/codex/codex-verifier.ts)**　确认项目目录只决定工作位置，Wick 读取差异需另行授权。分开核对执行者自报、命令记录、文件差异和证据缺口。停止跟进会保留关联，外部任务仍可能继续运行。

## 隔离登录样例

验收包用 `启动演示.command`，单开隔离应用用 `启动Wick.command`。源码版按以下步骤复现。

1. [`npm run demo:m1`](scripts/m1-demo.mjs) 创建独立的[故障项目](scripts/m1-login/)和 Git 基线，只启动网页，打印目录与回环网址。
2. 另开终端进入该目录，运行 `npm test`。预期点击用例失败、接口用例通过。用鼠标点登录复现，键盘走另一条路径。
3. 用隔离的 Wick 交办。复跑 `npm test`，用 `git diff HEAD -- api.mjs server.mjs login.test.mjs` 核对改动。刷新网页点击登录，单独记录结果。
4. 按 `Ctrl+C` 停止网页。重跑保留旧目录。固定路径签名包会把旧项目移入 `history/`，重启前须结束外部执行并撤销文件夹授权。旧会话仍指向原路径，勿用于新项目。

## 开发与验证

[脚本清单](package.json) · [隔离烟测预设](.agents/skills/verify/features/README.md) · [macOS 签名](scripts/mac-sign.mjs)

| 目的 | 在仓库根目录运行 |
| --- | --- |
| 开发或只读诊断 | `npm run dev` 或 `npm run doctor`（脱敏） |
| 静态与契约检查 | `npm run check` |
| 回归 | `npm run test:ui` 只跑 UI。`npm test` 先构建，再跑 UI 和 Node/Electron。`npm run test:all` 另含模型与属性测试，需 Bun。 |
| V2 窗口验证 | 本地 `npm run smoke:v2` 构建当前预览，`npm run smoke:package:v2` 验证已有包。窗口在 Tart 的 `wick-test` 中运行。详见 [虚拟机与专项命令](v2/README.md#隔离回归)。 |
| V2 回归 | `npm run test:v2` 串行跑 V2 Node 测试和 TEAR。单跑模型用 `npm run test:tear:v2`，每个模型 300 轮。依赖和复现方法见 [V2 隔离回归](v2/README.md#隔离回归)。 |
| 无窗口测试 | `npm run build` 后跑 `npm run test:headless`。只扫顶层，[排除的套件](scripts/run-headless-tests.mjs)需单跑。 |
| 隔离烟测 | 构建后用 `npm run smoke:ui`，可换为 `smoke:voice`、`smoke:desktop` 或 `smoke:dictation`。听写需辅助功能权限。macOS 真实窗口测试与烟测须串行。 |
| 本地包 | `npm run package:dir` 后跑 `npm run package:smoke`。指定证书时给打包命令追加 `-- -c.mac.identity="<证书标识>"`。 |

- 用 `SWIFTC` 指定编译器，用 `WICK_FORCE_HELPER_BUILD=1 npm run build` 强制重编 Helper。沙箱若拦截宿主 PID、回环端口或窗口访问，在获准环境单跑受影响的测试。
- 可用 `git config core.hooksPath .githooks` 启用提交前检查和推送前 UI 测试。

### M1 验收预检

启动隔离包，替换两个绝对路径。预检核对模型、权限和验收热键左 `Option`（`LeftOption`）。查看 `violations` 和 `warnings`。Git SHA 只代表检出版本。

```sh
npm run acceptance:preflight -- --profile "/绝对路径/profile" --app "/绝对路径/Wick.app" --check-acceptance-state
```

加 `--sign-identity "<证书标识>"` 核对签名。只查上次交办时将 `--app` 及其后续参数换成 `--last-run`，跳过运行与权限检查。

## 项目约定

[设计](DESIGN.md) · [数据字典](docs/data-dictionary.md) · [协作约定](AGENTS.md)。运行 Wick 和 CI 无需安装 pstack。

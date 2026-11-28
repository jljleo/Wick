---
name: CodeLead
description: 极轻悬浮桌面个人 AI 助手的设计令牌与交互基线
colors:
  primary: "#7253ec"
  primary-hover: "#5c40d4"
  primary-soft: "#f3f0ff"
  rail: "#f5f5f7"
  rail-text: "#6a6a6a"
  paper: "#f5f5f7"
  white: "#ffffff"
  ink: "#181818"
  muted: "#6a6a6a"
  line: "#e5e5e5"
  success: "#13794e"
  warning: "#94580c"
  danger: "#b02e40"
  disabled-bg: "#ededed"
  disabled-fg: "#6a6a6a"
typography:
  body:
    fontFamily: 'Geist, "PingFang SC", system-ui, sans-serif'
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  title:
    fontFamily: 'Geist, "PingFang SC", system-ui, sans-serif'
    fontSize: "18px"
    fontWeight: 600
    lineHeight: 1.3
rounded:
  control: "8px"
  card: "20px"
  dialog: "24px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  xxl: "32px"
  xxxl: "48px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.white}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.white}"
  card:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "24px"
---

# CodeLead 设计与交互基线

> 设计令牌的唯一版本化来源为上方 YAML frontmatter（本地同步维护 `.impeccable/design.json`）。

## 共享设计基线继承与项目约束

- **极简中性基线与 90/10 配色**：全面遵循共享 `home-repo/DESIGN.md`：90% 界面使用纯中性黑、白、灰（`#ffffff` / `#f5f5f7` / `#ededed` / `#e5e5e5` / `#181818` / `#6a6a6a`），仅保留 `#7253ec`（悬停 `#5c40d4`）作为单一强调色标出核心主操作与空间轨迹；去除大框套小框、嵌套边框卡片、多余分割线、渐变色、高饱和填充及重投影，保留必要语义色点与文字标签以保障无障碍与 WCAG AA 对比度（禁用态 `--disabled-bg: #ededed` / `--disabled-fg: #6a6a6a`）。
- **字体、字号与栅格**：应用层经 `@fontsource-variable/geist` 本地随包打包 `.woff2` 字体并在 `csp.mjs` `font-src 'self'` 约束下真实加载 `Geist`，回退字体栈为 `Geist, "PingFang SC", system-ui, sans-serif`；标题统一 `18px` 加粗（600/700），界面交互与正文统一 `14px`（主要结果阅读正文 `16px`），字重取 `400/500`，全站严格使用 `4px` 间距栅格（`4 / 8 / 12 / 16 / 24 / 32 / 48`）与放大留白，组件圆角统一在 `8px–40px` 之间取值。
- **图标规范**：UI 图标使用 `reicon-react`（[Reicon](https://reicon.dev/docs)），图标本体 `18px`、线条粗细 `1.5px`，统一居中放置于 `24px × 24px` 透明外框内（`.ui-icon`）。
- **按意图显示与未来多级菜单**：桌面端列表行、组添加、侧栏折叠与结果工具等次要操作在 `:hover` / `:focus-within` 下以零布局跳动方式显隐，触屏环境保持可见，键盘焦点可达；若后续新增桌面端多级子菜单，须以共用原语同时实现开启延时、关闭延时、鼠标安全三角区及方向键/`Escape`/焦点恢复。

## 当前悬浮伴侣基线

主入口使用下述四态悬浮伴侣；旧 v2 大画布与持续帧流已移除。[CommandDock 原型](docs/design-v2/command-dock-prototype.html)保留为视觉参考。

## 关键交互约定

- **状态真实且图文并存**：运行、等待人工、暂停、停止中、失败、已归档均需配合文字标签，不用纯颜色区分；仅展示经过归属与魔数校验的真实 PNG 静态截图。
- **草稿与焦点稳定**：草稿按 Task、Session 与待办 Request 隔离；轮询、切换、提交失败与迟到响应不得清空较新的用户输入或抢占焦点。
- **未知结果不盲目重放**：创建或发送结果未知时保留输入并先核对状态；Browser 动作发生后若模型未正常结束，须经「查看工作记录与核对」门禁后才允许继续发送。
- **输入与浮层规范**：文本域无拖拽手柄、随内容自动增高并在超限后有界滚动；IME 组合输入期间的 `Escape` 不误关弹窗或清空搜索；覆盖层按栈逐层消费 `Escape` 并归还焦点给实际触发按钮。

## 响应式与可访问性验证尺寸

四态尺寸为 `260×48`、`520×160`、`460×640` 和 `760×680`；`npm run test:ui:runtime:full` 的完整场景使用展开与宽读两档窗口。具体验证记录和未覆盖项见 [tasks/todo.md](tasks/todo.md)。

---

## 路线 B 极轻悬浮伴侣交互

> 四态外壳已接入；真实浏览器和模型的完整人工验收仍待完成。原 `parallel-wall` 已取消。

- **单轻窗四态变形（Bottom-Anchored Upward Morph）**：
  - `pill`（`260×48px`）：平时极轻置顶悬浮胶囊，展示品牌/当前任务简态或空态提示；
  - `command`（`520×160px`）：按 `Option+Space`（Windows `Alt+Space`）或点击胶囊展开命令条；可识别明确的活跃页、选择其他标签或点 `×` 转为纯对话；焦点不明确时不猜测；
  - `expanded`（`460×640px`）：展开轻浮卡，集成任务切换、关联浏览器标签、步骤记录、PNG 静态截图及设置/浏览器配对/用量入口；失败记录保留在主时间线，成功重试目前也不折叠；
  - `wide`（`760×680px`）：浮卡右上角点击「宽读」一键切换，用于舒适阅读长调研结果或浏览用量明细，看完可缩回 `expanded` 或按 `Esc` 收回 `pill`。
- **停靠、拖放与托盘兜底**：默认锚定主屏 `workArea` 底部居中（避开顶部菜单栏与 Chrome 顶部标签栏），支持拖动胶囊自由停靠并记住坐标，变形时优先保持底边锚点向上展开并严格钳制于当前屏幕 `workArea` 内；同时提供系统菜单栏托盘常驻入口，全球热键冲突时降级保留托盘与设置页切换。
- **温和提醒与防打扰焦点纪律**：
  - 后台运行完成时胶囊转为绿色提示（「已完成 · 点击查看」），撞上验证码/登录/方案确认时转为琥珀色（`#94580c`）提示（「需要你确认」），**绝不主动 `window.focus()` 抢占用户在其他应用中的键盘输入焦点**；
  - 用户从 `expanded`/`wide` 切去 Chrome 处理滑块、登录或对照复制文字（窗口失焦 `blur`）时，展开轻卡保持原地打开、**绝不自动收起闪退**，仅在用户主动按 `Esc`、点收起/胶囊或提交新指令后收拢。

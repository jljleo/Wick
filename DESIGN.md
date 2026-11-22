---
name: CodeLead
description: 可监督 Browser Agent 工作台的浅色任务空间 UI
colors:
  primary: "#7253ec"
  primary-hover: "#5c40d4"
  primary-soft: "#f0ecff"
  rail: "#fcfbff"
  rail-text: "#58566f"
  paper: "#f8f8fd"
  white: "#ffffff"
  ink: "#24223c"
  muted: "#87879f"
  line: "#e9e8f1"
  success: "#1a9a65"
  warning: "#ba761b"
  danger: "#d35363"
typography:
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, PingFang SC, Microsoft YaHei, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.25
rounded:
  control: "8px"
  card: "16px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  xxl: "32px"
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
    padding: "16px"
---

# CodeLead 设计与交互基线

> 设计令牌的唯一来源为上方 YAML frontmatter，与 [design.json](.impeccable/design.json) 保持一致。

## 当前浅色工作台布局

- **整体调性**：低密度浅色桌面工作台，以 `#fcfbff` 侧栏、`#f8f8fd` 主画布、`#ffffff` 卡片和 `#7253ec` 品牌紫构成清晰层级。
- **三栏当前结构**：左侧任务导航（新建、搜索、筛选、任务分组、用量与设置）→ 中央 Task Space 画布与单 `Browser Agent` 卡片（支持聚焦检查 Dockview：Browser 证据、工具与日志、对话、会话信息）→ 右侧固定任务协调区（对话、待办、成果与 Composer）。
- **基础组件**：基于 `src/renderer/components/ui/` 的 shadcn/ui（Radix）组件与语义 CSS，共享按钮不暴露浏览器原生边框，始终保持可见键盘焦点环。

## 关键交互约定

- **状态真实且图文并存**：运行、等待人工、暂停、停止中、失败、已归档均需配合文字标签，不用纯颜色区分；无实时预览时明确提示「实时画面尚未接入」，仅展示真实登记截图。
- **草稿与焦点稳定**：草稿按 Task、Session 与待办 Request 隔离；轮询、切换、提交失败与迟到响应不得清空较新的用户输入或抢占焦点。
- **未知结果不盲目重放**：创建或发送结果未知时保留输入并先核对状态；Browser 动作发生后若模型未正常结束，须经「查看工作记录与核对」门禁后才允许继续发送。
- **输入与浮层规范**：文本域无拖拽手柄、随内容自动增高并在超限后有界滚动；IME 组合输入期间的 `Escape` 不误关弹窗或清空搜索；覆盖层按栈逐层消费 `Escape` 并归还焦点给实际触发按钮。

## 响应式与可访问性验证尺寸

所有核心界面修改均需在真实 Electron（`npm run test:ui:runtime:full`）覆盖以下五档尺寸且无整页横向溢出：

- **1500×960**（桌面宽屏三栏并列）
- **1024×720**（紧凑桌面）
- **600×800**（中等窄窗：导航收拢，右栏覆盖层）
- **390×844 / 390×610**（窄屏抽屉与模态覆盖层，背景设 `inert` 与 `aria-hidden`）

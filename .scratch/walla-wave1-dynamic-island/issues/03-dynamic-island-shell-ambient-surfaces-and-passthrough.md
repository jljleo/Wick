# 03: 顶部灵动岛双形态壳体、环境活态（静息 / 悬停 / 两翼 / 拖拽投喂舱 / 预留槽位）与点击穿透交互

**What to build:** 在固定透明画布内以 GPU 弹簧过渡的顶部灵动岛壳体替换 v1 桌面右下角小方盒，支持 MacBook 刘海融合（`notch`）与无刘海/外接屏顶边细胶囊（`pill`）双形态；端到端跑通静息态（`idle`）、非抢焦防抖悬停轻控台（`hover_peek`）、刘海对称两翼后台任务实况（`live_tasks`，点击直达抽屉 `任务` 页）、Finder 全局拖拽唤醒投喂舱（`drop_zone`，图片立即暂存进抽屉 `Context`，非图片本地文件给出诚实提示）及 Wave 2 `voice_listening` / Wave 4 `desktop_control` 预留视觉槽位；接入可见岛壳与已挂载 Radix 弹层命中区的动态点击穿透同步，并通过固定接口槽位组件临时包装旧抽屉/卡片/预览组件，为票据 `04` 与 `05` 提供可并行替换的洁净边界。

**Blocked by:** 02: 灵动岛状态仲裁机、固定透明顶栏窗口、点击穿透与 v3 持久化宿主闭环

**Status:** done

**Spec & references:** [spec.md](../spec.md) · [ADR-0001](../../../docs/adr/0001-dual-window-companion-topology.md) · [GLOSSARY.md](../../../GLOSSARY.md) · [DESIGN.md](../../../DESIGN.md) · [CODING_STANDARDS.md](../../../CODING_STANDARDS.md)

## Scope & File Ownership

- **Create**:
  - `src/renderer/companion/IslandHoverPeek.tsx`（非抢焦防抖悬停轻控台）
  - `src/renderer/companion/IslandLiveWings.tsx`（对称两翼后台 `Task` 实况）
  - `src/renderer/companion/IslandDropZone.tsx`（顶部拖拽投喂舱，图片分拣暂存与非图片诚实提示）
  - `src/renderer/companion/IslandReservedSlots.tsx`（Wave 2 `voice_listening` 与 Wave 4 `desktop_control` 预留表面槽位）
  - `src/renderer/companion/IslandDrawer.tsx`（过渡薄包装，暂委托给 `CommandBar`；由票据 `04` 正式替换）
  - `src/renderer/companion/IslandApprovalCard.tsx`（过渡薄包装，暂委托给 `GlanceBubble`；由票据 `05` 正式替换）
  - `src/renderer/companion/IslandDeliveryCard.tsx`（过渡薄包装，暂委托给 `GlanceBubble`；由票据 `05` 正式替换）
  - `src/renderer/companion/IslandQuickLook.tsx`（过渡薄包装，暂委托给 `QuickLookView`；由票据 `05` 正式替换）
- **Modify**:
  - `src/renderer/companion/CompanionRoot.tsx`（升级为顶部灵动岛根路由壳体、命中区点击穿透追踪与拖拽投喂处理）
  - `src/renderer/companion/companion.css`（双形态物理刘海融合与顶边胶囊样式、反向耳、黑曜石墨与太阳能琥珀令牌、GPU 弹簧过渡、`reduceMotion` 退化；过渡期保留旧类供未迁移组件使用）
  - `test/ui/companion.test.tsx`（覆盖双形态、静息/悬停/两翼/拖拽投喂/预留槽位/点击穿透/防安全黑区渲染）
- **Untouched**:
  - `src/renderer/companion/CommandBar.tsx`、`src/renderer/companion/GlanceBubble.tsx`、`src/renderer/companion/WallaBuddySvg.tsx`、`src/renderer/settings/*`、`src/renderer/workbench/*`、`src/electron/*`

## Canonical Contracts

### 1. `CompanionRoot` 根 DOM 属性与双形态几何变量

- 根 `<main>` 必须输出可测试属性与 CSS 几何变量：
  - `data-testid="companion-root"`
  - `data-display-form={displayGeometry.form}`（`'notch' | 'pill'`）
  - `data-surface={surface}`
  - 内联 CSS 变量：`--island-notch-width: ${displayGeometry.notchWidth}px`、`--island-notch-height: ${displayGeometry.notchHeight}px`、`--island-safe-top: ${Math.max(displayGeometry.notchHeight, displayGeometry.safeAreaTop)}px`
- 物理刘海安全黑区铁律：`notch` 形态下，`IslandLiveWings` 与 `IslandReservedSlots`（`desktop_control`）采用三列对称网格 `1fr var(--island-notch-width) 1fr`，中间列 `[data-testid="island-notch-safe-zone"]` 必须保持 `pointer-events: none` 且内含零文字、零按钮、零可聚焦元素；所有向下展开表面顶部保留不小于 `var(--island-safe-top)` 的安全顶距。

### 2. 跨票据固定槽位 Props 契约（供票据 `04` 与 `05` 直接实现，无需再改 `CompanionRoot.tsx`）

```ts
export type DrawerRequestRef = {
  operationId: string;
  requestId: string;
  taskId?: string;
  text: string;
  stagedImageIds: string[];
} | null;

export interface IslandDrawerProps {
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  target: BrowserTarget | undefined;
  setTarget: Dispatch<SetStateAction<BrowserTarget | undefined>>;
  request: RefObject<DrawerRequestRef>;
  dropNotice: string | null;
  onClearDropNotice: () => void;
}

export interface IslandApprovalCardProps {
  onDraftDirtyChange?: (dirty: boolean) => void;
}

export interface IslandDeliveryCardProps {}

export interface IslandQuickLookProps {
  taskId: string;
  onClose: () => void;
  onOpenInWorkbench: (taskId: string) => void;
  onDraftDirtyChange: (dirty: boolean) => void;
}
```

### 3. 表面分发与交互行为契约

- `stealth` → 透明空容器，不渲染可见岛壳。
- `desktop_control` / `voice_listening` → `IslandReservedSlots`（渲染清晰结构化预留态而不触发未实现控制调用）。
- `drop_zone` → `IslandDropZone`：接收 `onDragOver`/`onDrop` 后使用 `imageFilesFromDataTransfer` 与 `window.goallead.getPathForFile` 区分图片文件与非图片本地文件；图片文件立即调用 `stageImageFiles('companion', imageFiles, 'drop')` 暂存，存在任何非图片文件时设置 `dropNotice`（明确提示 Wave 1 暂仅支持图片直接投喂、普通本地文件将于 Wave 5 接入，并保留已识别文件名或路径概览），随后通过 `setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true })` 展开抽屉。
- `input` → 若 `previewTaskId` 非空则渲染 `IslandQuickLook`，否则渲染 `IslandDrawer`。
- `approval` → `IslandApprovalCard`；`delivery` → `IslandDeliveryCard`。
- `live_tasks` → `IslandLiveWings`：展示活跃非 `Home` 工作 `Task` 的状态脉冲、任务标题与最新动作摘要，点击调用 `setCompanionSurface({ action: 'open_drawer', tab: 'tasks', focus: true })`。
- `hover_peek` → `IslandHoverPeek`：指针悬停经过防抖（约 140–220ms）后同步 `setCompanionHover({ hovering: true })` 展露轻量入口（「文字输入」→ `open_drawer(chat, focus: true)`、「任务概览」→ `open_drawer(tasks, focus: true)`、「打开工作台」→ `openMainWindow({ view: 'workbench' })`），移出后防抖 `setCompanionHover({ hovering: false })`。
- `idle` → `notch` 态贴合硬件刘海边缘零侵占；`pill` 态渲染顶部居中超细黑曜胶囊，点击或悬停可唤醒。
- **点击穿透命中区同步**：监听根容器指针移动/进出以及 `MutationObserver` 观测 Radix 弹层（`[data-radix-popper-content-wrapper], [role="dialog"], [role="listbox"]`）；命中可见岛壳或弹层且处于可穿透表面时调用 `setCompanionMousePassthrough({ ignore: false })`，离开至透明背景防抖后调用 `setCompanionMousePassthrough({ ignore: true })`。
- **视觉护栏铁律**：岛本体采用黑曜石墨 `#070709`、内层 `#171719`、细描边 `rgba(255, 255, 255, 0.11)`、琥珀 `#D98416` / `#F4B44B`、语义绿 `#3CC587` 及 `--danger-*`；字号仅用 `12 / 14 / 16 / 20 / 24px`；严禁 `rounded-md` / `rounded-2xl` / `5-7px` 圆角；严禁在业务组件直接导入 `@radix-ui/*`；`reduceMotion` 为 `true` 或系统偏好减少动态效果时关闭弹性与脉冲动画。

## Acceptance Criteria

- [x] `notch` 形态渲染黑曜石墨刘海融合壳体与顶部反向耳（ears）；`live_tasks` 与 `desktop_control` 下 `[data-testid="island-notch-safe-zone"]` 宽度匹配 `--island-notch-width`、保持 `pointer-events: none` 且内含零文字和零交互控件；所有向下展开面板预留顶距 `>= max(notchHeight, safeAreaTop)`。
- [x] `pill` 形态渲染顶部居中悬浮细胶囊，两翼切换为紧凑左右分布且无物理刘海空白间隔。
- [x] 悬停防抖交互：光标短暂扫过立即移开不误触发 `setCompanionHover({ hovering: true })`；稳定悬停触发 `hover_peek` 且不主动聚焦；点击「文字输入」「任务概览」「打开工作台」分别准确触发 `open_drawer(chat)`、`open_drawer(tasks)` 与 `openMainWindow`。
- [x] `live_tasks` 正确排除 `homeTaskId` 与已归档 `Task`，展示运行中任务实时脉冲与标题摘要，点击两翼调用 `setCompanionSurface({ action: 'open_drawer', tab: 'tasks', focus: true })`。
- [x] `drop_zone` 拖入纯图片文件立即调用 `stageImageAttachment` 暂存并打开 `'chat'` 抽屉；拖入纯非图片文件不静默失败，明确展示非图片提示并切至抽屉；混合拖入图片与非图片文件时同时完成图片暂存与非图片跳过提示。
- [x] 命中区点击穿透：指针进入可见岛壳或 Radix 弹层时调用 `setCompanionMousePassthrough({ ignore: false })`，移回透明画布防抖后调用 `setCompanionMousePassthrough({ ignore: true })`。
- [x] `voice_listening` 与 `desktop_control` 预留槽位渲染稳定且无报错；`stealth` 渲染空容器；`reduceMotion` 正确附着减弱动效样式；`WallaBuddySvg.tsx` 完整保留供主工作台空态使用；`npm run check:ui` 全部机械护栏通过。
- [x] Verification commands pass: `npm run check && npm run test:ui -- test/ui/companion.test.tsx && npm test`.

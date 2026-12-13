# WALLA 个人助理目标架构设计（阶段 C 契约留存）

> **状态**：架构基调与路线重排已沉淀为 [ADR-0005](../adr/0005-personal-companion-cognition-and-proactivity.md) 与 [tasks/todo.md](../../tasks/todo.md)。**阶段 A（`CognitionModule` + Dreamer + 「WALLA 眼中的我」）已合入 `main`（`e96848a`）**，现行实现见 [docs/architecture.md](../architecture.md)；本稿精简后**仅保留尚未实施的阶段 C 接口契约、接缝纪律与测试靶点**。
> **研究与情景依据**：Stage C 晨间交接/请缨/守约场景、竞品源码实证、论文摘录与本地 SQLite/Pi 实验数据见 [2026-12-12-personal-companion.md](./2026-12-12-personal-companion.md)。

---

## 1. 阶段 C 深度模块与接缝纪律

核心架构决策（Local-First、事实/认知/授权三权分立、默认档位 A、Non-Goals 与红线）以 [ADR-0005](../adr/0005-personal-companion-cognition-and-proactivity.md) 与 [PRODUCT.md](../../PRODUCT.md) 为单一真源。阶段 A 已在 `src/core/cognition-module.ts`、`src/storage/cognition-store.ts` 与 `src/electron/{cognition-scheduler,power-adapter}.ts` 落地；阶段 C 在同一单向依赖骨架下新增两个深度模块：

```text
Electron 宿主壳（src/electron/）
  ├─ HostApp（薄装配：挂载 IPC、注入 OS 适配器、转发投影状态）
  ├─ IslandSurfaceProjector【阶段 C · 纯函数深化模块】
  │    合并现有 DeliveryObserver + IslandMachine 优先级，纯函数投影唯一灵动岛表面与合并单卡
  └─ ElectronPowerAdapter（阶段 A 已落地，实现 SystemPowerPort）
           │
           ▼ 依赖单向流入 src/core/（零 Electron / Renderer 依赖，由 npm run check:ui 强制）
核心域内核（src/core/）
  ├─ Workbench / CognitionModule（阶段 A 已落地）
  └─ ProactivityModule【阶段 C · 深度模块】
       4 个高杠杆接口隐藏：静音规则、去重/新鲜度/失效核验、预算控制、
       一次性 Commitment 跨重启履约、以及 Offer 生命周期（不拆浅层 SignalBus）
           │
           ▼ 本地可替代存储（SQLite Store 直连，不包假想 Repository）+ 真实多适配器 Port
       • ModelInferencePort / SystemPowerPort / ClockPort（阶段 A 已落地）
       • ProactiveSourceAdapter（阶段 C 接外部 MCP 源与内部任务源 ≥2 适配器时启用）
```

**切分与接缝原则**：
- **拒绝浅层转发**：不建泛化 `SignalBus` 总线层或单适配器 `MemoryRepository`；规则过滤、守约与请缨收口在 `ProactivityModule`，`DeliveryObserver` 与 `Offer` 卡片统一收口在纯函数 `IslandSurfaceProjector`。
- **历史考古按需检索（待后续按需启用）**：日常问答靠精简条件注入；仅当用户显式追问历史原因（如「当时为什么选密码」）时再引入只读检索工具，先按范围与状态过滤，再对中文短词使用字面子串/元数据匹配（避开 SQLite FTS5 `unicode61`/`trigram` 中文二字词漏查，实测见 [2026-12-12 研究档案](./2026-12-12-personal-companion.md)）。

---

## 2. 阶段 C 模块 1：`ProactivityModule`（守约与主动请缨）

### 2.1 外部接口（统一收口 Gate / Commitment / Offer）

| 方法 | 输入 → 输出 | 核心不变量与契约 |
| --- | --- | --- |
| **`registerCommitment(input)`** | `{ summary, checkAt, expiresAt, condition, entityRefs }` → `{ commitment }` | 仅由用户明确交办触发，跨重启持久化。不阻塞对话与已有任务。 |
| **`evaluateTrigger(trigger)`** | `TaskSettled \| SystemUnlocked \| CommitmentDue \| DreamerCandidates \| ExternalFacts` → `{ newOffers, dueReports, expiredIds }` | **所有主动逻辑的唯一门禁漏斗**。顺序执行 4 道确定性检查：① 源开关（默认档位 A：仅内部任务/守约与唤醒开启，闲聊候选与外部 MCP 默认关闭）与静音规则；② 去重键与新鲜度/失效核验；③ 休眠超期守约静默过期（绝不补发马后炮）；④ 冷却与重复合并。通过门禁的多项结果全部进入有序队列（不因界面一次只露 1 张卡而丢弃），仅高价值候选按需调用 `ModelInferencePort` 生成自然语言提议。 |
| **`respondToOffer(id, action)`** | `accept \| refine \| ignore \| dismissOnce \| muteCategory(scope)` → `{ dispatchIntent? }` | `ignore` 安静收起不推断讨厌；`dismissOnce` 仅抑制当前事件；`muteCategory` 写入门禁静音规则；`accept` **仅返回待转交 `Workbench` 的意图对象（不直接执行）**，原有 `Approval` 审批红线 100% 生效。 |
| **`listActiveState()`** | 无参 → `{ activeOffers, activeCommitments, sourceToggles }` | 供 `IslandSurfaceProjector` 投影与「WALLA 眼中的我」展示控制。 |

### 2.2 三分主动状态机硬合同

- **`Intervention`（沿用现有 [InterventionCoordinator](../../src/core/intervention-coordinator.ts)）**：阻塞原 `Task` 的审批/方案/登录卡点，与 `ProactivityModule` 物理隔离，绝不混用。
- **`Commitment`（一次性守约）**：由 `ProactivityModule` 内部持久表管理；到期执行一次核查，问题已解则静默归档，Mac 合盖睡过有效期则静默失效；材料不可读时记录明确的「未能核实」态，不伪装成已解决。
- **`Offer`（主动请缨）**：短暂易逝对象，自带理由、1–2 个动作、交付预览与失效条件；事实失效即自动撤回，未选绝不执行。

---

## 3. 阶段 C 模块 2：`IslandSurfaceProjector`（纯函数表面投影与三层容量）

深化现有 [delivery-observer.ts](../../src/electron/delivery-observer.ts) 与 [island-machine.ts](../../src/electron/island-machine.ts)，对外暴露**单个纯函数接口**（无副作用、零 Electron 窗口依赖），将“自动弹出时的克制”与“多任务/多请缨时的充足容量”解耦：

- **输入**：`(taskSnapshots, pendingInterventions, activeOffers, dueCommitments, islandInputs)`
- **输出**：`{ surface, priority, focusCard, pendingCount, groupedQueue: { approvals, deliveries, offers } }`
- **三层容量与投影不变量**：
  1. **严格优先级链**：`desktop_control` > `stealth` > `voice_listening / drop_zone` > `input` > `approval` > `delivery` > `offer`（排在 `delivery` 之后、`live_tasks` 之前，不抢焦点）> `live_tasks` > `hover_peek` > `idle`；
  2. **第 1 层 · 焦点单卡 + 堆叠角标**：自动弹出时只展示最高优先级的 1 张 `focusCard` 与轻角标（如 `+ 还有 3 项`），支持顺手切换或一键展开；未理会时缩回顶边仅留轻数量徽标，**绝不丢弃队列中的其余项**；
  3. **第 2 层 · 按需展开全览**：点击 `+N` 角标、拉开抽屉或主动追问时，展示 `groupedQueue`（审批 / 交付 / 请缨分区），支持非 FIFO 自由挑拣；
  4. **第 3 层 · 工作台深度接管**：长产物对照、多份证据与批量并发任务一键切入工作台；
  5. **同源合并与失效即撤**：绑在同一任务结果上的 `delivery + offer` 合并为单卡；任一项取消或过期，下一次投影自动移除。

---

## 4. 阶段 C 测试靶点与未决观察项

1. **接口级确定性黑盒测试（直接压在外部接口，不测私有实现）**：
   - **`ProactivityModule`**（内存 SQLite + 假 `ClockPort` + 假 `ModelInferencePort`）：断言重复信号、已静音类别、已取消安排、休眠超期守约全部 **0 次模型调用、0 条 `Offer` 输出**；`respondToOffer('ignore')` 不改静音规则、`accept` 只产出意图不越权执行。
   - **`IslandSurfaceProjector`**（纯函数）：断言 `stealth` / `desktop_control` / `approval` 绝对压制 `offer`；同源 `delivery + offer` 合并单卡；失效即收回。
   - **存储与迁移**：`v9 → v10` 迁移保留 `data/pi/*` 与 `usage_records` 零损；若重建旧表，严守 `PRAGMA foreign_keys=OFF` 置于事务外并执行 `PRAGMA foreign_key_check`。
2. **轻量真实自用校准（上线后 3–5 天）**：
   - 核对实际“少解释一次”与“理解偏了/多嘴了”案例；经 `usage_records` 单独核对 Dreamer 与 Gate 的真实 Token 成本并微调阈值。
   - 实测真实主力模型下 L1 撤回声明抑制同会话助手历史复述的稳定性；若偶发泄露，在撤回提示旁提供一键「开启新上下文」。

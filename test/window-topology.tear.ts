import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import {
  DualWindowController,
  type CompanionPanelPort,
  type DisplayDescriptor,
  type MainWindowPort,
  type Rect,
} from '../src/electron/window-topology.ts';
import type { IslandSurface } from '../src/electron/island-machine.ts';

type Act =
  | { op: 'desktop_control'; active: boolean }
  | { op: 'voice'; active: boolean }
  | { op: 'stealth'; stealth: boolean }
  | { op: 'hover'; hovering: boolean }
  | { op: 'reconcile_hover_outside' }
  | { op: 'open_drawer'; tab: 'chat' | 'tasks'; focus: boolean }
  | { op: 'collapse' }
  | { op: 'summon' }
  | { op: 'companion_blur' }
  | { op: 'main_focus' }
  | { op: 'main_blur' }
  | { op: 'env'; hasActiveTasks: boolean; hasPending: boolean }
  | { op: 'app_hidden'; hidden: boolean };

interface Snap {
  surface: IslandSurface;
  stealth: boolean;
  drawerOpen: boolean;
  desktopControlActive: boolean;
  voiceActive: boolean;
  mainFocused: boolean;
  appHidden: boolean;
  hasPending: boolean;
  pendingDismissed: boolean;
  panelVisible: boolean;
  ignoreMouseEvents: boolean | null;
}

const DISPLAY: DisplayDescriptor = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1512, height: 982 },
  workArea: { x: 0, y: 38, width: 1512, height: 944 },
};

class TopologyHarness {
  controller: DualWindowController;
  panelVisible = true;
  ignoreMouseEvents: boolean | null = null;
  bounds: Rect = { x: 0, y: 0, width: 640, height: 420 };
  cursor = { x: 756, y: 20 };
  voiceActive = false;
  appHidden = false;
  hasPending = false;
  pendingDismissed = false;

  constructor() {
    this.controller = new DualWindowController({
      directory: '/tmp/walla-tear-topology-unused',
      screen: {
        getPrimaryDisplay: () => DISPLAY,
        getDisplayMatching: () => DISPLAY,
        getDisplayAtCursor: () => DISPLAY,
        getAllDisplays: () => [DISPLAY],
        getCursorScreenPoint: () => this.cursor,
      },
      shortcuts: {
        register: () => true,
        unregister: () => {},
      },
      onCompanionDismiss: () => {
        this.voiceActive = false;
        this.controller.setVoiceListeningActive(false);
      },
      now: () => 1_700_000_000_000,
    });

    const companion: CompanionPanelPort = {
      getBounds: () => ({ ...this.bounds }),
      setBounds: next => { this.bounds = { ...next }; },
      showInactive: () => { this.panelVisible = true; },
      show: () => { this.panelVisible = true; },
      focus: () => {},
      hide: () => { this.panelVisible = false; },
      isVisible: () => this.panelVisible,
      isDestroyed: () => false,
      setIgnoreMouseEvents: ignore => { this.ignoreMouseEvents = ignore; },
      sendEvent: () => {},
    };
    const main: MainWindowPort = {
      show: () => {},
      hide: () => {},
      focus: () => {},
      isMinimized: () => false,
      restore: () => {},
      isDestroyed: () => false,
      sendEvent: () => {},
    };
    this.controller.attachCompanion(companion);
    this.controller.attachMain(main);
  }

  async apply(action: Act): Promise<string> {
    if (action.op === 'desktop_control') {
      this.controller.setDesktopControl(action.active ? {
        taskId: '00000000-0000-4000-8000-000000000001',
        targetApp: 'Notes',
        actionSummary: '输入文本',
        stopShortcutLabel: 'Option+Esc',
      } : null);
    } else if (action.op === 'voice') {
      this.voiceActive = action.active;
      this.controller.setVoiceListeningActive(action.active);
    } else if (action.op === 'stealth') {
      await this.controller.setStealth(action.stealth);
    } else if (action.op === 'hover') {
      this.cursor = action.hovering ? { x: 756, y: 20 } : { x: 10, y: 800 };
      this.controller.setHover(action.hovering);
    } else if (action.op === 'reconcile_hover_outside') {
      this.cursor = { x: 10, y: 800 };
      this.controller.reconcileHoverCursor();
    } else if (action.op === 'open_drawer') {
      this.controller.handleSurface({ action: 'open_drawer', tab: action.tab, focus: action.focus });
    } else if (action.op === 'collapse') {
      if (this.controller.getState().surface === 'approval' && !this.controller.isMainFocused()) {
        this.pendingDismissed = true;
      }
      this.controller.handleSurface({ action: 'collapse' });
    } else if (action.op === 'summon') {
      this.controller.summonCommand();
    } else if (action.op === 'companion_blur') {
      this.controller.handleCompanionBlur();
    } else if (action.op === 'main_focus') {
      this.controller.handleMainFocus();
    } else if (action.op === 'main_blur') {
      this.controller.handleMainBlur();
    } else if (action.op === 'env') {
      if (!action.hasPending || !this.hasPending) this.pendingDismissed = false;
      this.hasPending = action.hasPending;
      this.controller.setEnvironment({
        hasActiveTasks: action.hasActiveTasks,
        hasPendingIntervention: action.hasPending,
        pendingInterventionKey: action.hasPending ? 'pending-1' : null,
      });
    } else if (action.op === 'app_hidden') {
      this.appHidden = action.hidden;
      this.controller.setAppHidden(action.hidden);
    }
    return this.controller.getState().surface;
  }

  snapshot(): Snap {
    const state = this.controller.getState();
    return {
      surface: state.surface,
      stealth: state.stealth,
      drawerOpen: state.drawerOpen,
      desktopControlActive: state.desktopControl !== null,
      voiceActive: this.voiceActive,
      mainFocused: this.controller.isMainFocused(),
      appHidden: this.appHidden,
      hasPending: this.hasPending,
      pendingDismissed: this.pendingDismissed,
      panelVisible: this.panelVisible,
      ignoreMouseEvents: this.ignoreMouseEvents,
    };
  }

  async close(): Promise<void> {
    await this.controller.dispose();
  }
}

const topologyHost = host<TopologyHarness, Act, string, Snap>({
  open: () => new TopologyHarness(),
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
  close: app => app.close(),
});

export default test<Act, Record<string, never>, { topology: typeof topologyHost }>({
  id: 'window-topology-arbitration',
  maxSteps: 14,
  concurrency: 2,
  hosts: { topology: topologyHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: 'desktop_control', active: true }, 2),
      choice<Act>({ op: 'desktop_control', active: false }, 2),
      choice<Act>({ op: 'voice', active: true }, 2),
      choice<Act>({ op: 'voice', active: false }, 2),
      choice<Act>({ op: 'stealth', stealth: true }, 2),
      choice<Act>({ op: 'stealth', stealth: false }, 2),
      choice<Act>({ op: 'hover', hovering: true }, 2),
      choice<Act>({ op: 'hover', hovering: false }, 1),
      choice<Act>({ op: 'reconcile_hover_outside' }, 1),
      choice<Act>({ op: 'open_drawer', tab: 'chat', focus: true }, 2),
      choice<Act>({ op: 'open_drawer', tab: 'tasks', focus: false }, 1),
      choice<Act>({ op: 'collapse' }, 2),
      choice<Act>({ op: 'summon' }, 2),
      choice<Act>({ op: 'companion_blur' }, 2),
      choice<Act>({ op: 'main_focus' }, 2),
      choice<Act>({ op: 'main_blur' }, 2),
      choice<Act>({ op: 'env', hasActiveTasks: true, hasPending: true }, 1),
      choice<Act>({ op: 'env', hasActiveTasks: false, hasPending: false }, 1),
      choice<Act>({ op: 'app_hidden', hidden: true }, 1),
      choice<Act>({ op: 'app_hidden', hidden: false }, 1),
    ];
  },
  act(w, action) {
    w.hosts.topology.send(action);
  },
  check(w) {
    const s = w.snapshots.topology;
    // 1. 急停条绝对优先：只要未全局隐藏，无论是否 stealth 或主窗聚焦，急停条必须可见、可点且 surface 为 desktop_control
    if (s.desktopControlActive) {
      expect(s.surface, 'emergency-stop-surface-wins').toEqual('desktop_control');
      expect(s.ignoreMouseEvents, 'emergency-stop-always-clickable').toEqual(false);
      if (!s.appHidden) {
        expect(s.panelVisible, 'emergency-stop-always-visible').toEqual(true);
      }
    }
    // 2. 语音激活必须压过普通隐身并保持可点（除非急停条更高优）
    if (s.voiceActive && !s.desktopControlActive && !s.stealth) {
      expect(s.surface, 'voice-surface-wins').toEqual('voice_listening');
    }
    // 3. 隐身态且无急停条时，面板必须隐藏且鼠标必须穿透，绝不能隐形吞点击
    if (s.stealth && !s.desktopControlActive) {
      expect(s.panelVisible, 'stealth-panel-hidden').toEqual(false);
      expect(s.ignoreMouseEvents, 'stealth-mouse-passthrough').toEqual(true);
    }
    // 4. 应用全局隐藏时，面板必须隐藏
    if (s.appHidden) {
      expect(s.panelVisible, 'app-hidden-panel-hidden').toEqual(false);
    }
    // 5. 主窗聚焦只抑制悬停预览；审批/交付/请缨是逐条待办，聚焦主窗也不得静默吞掉。
    if (s.mainFocused && !s.desktopControlActive) {
      assert(
        s.surface !== 'hover_peek',
        'main-focus-suppresses-hover-peek',
        `mainFocused=true but surface=${s.surface}`,
      );
    }
    // 6. 逐条待办不可被主窗聚焦吞掉：无更高优先级遮挡且存在待处理审批时，surface 必须保持 approval。
    if (s.mainFocused && s.hasPending && !s.pendingDismissed && !s.desktopControlActive && !s.stealth
      && !s.voiceActive && !s.appHidden && !s.drawerOpen) {
      expect(s.surface, 'main-focus-never-swallows-approval').toEqual('approval');
    }
  },
});

import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { UserError } from '../storage/domain.ts';
import type { HostOs, HostWindow } from './host-app.ts';
import type { Rect, CompanionEvent, CompanionWindowState } from './window-topology.ts';
import type { WindowShell } from './window-shell.ts';
import { IPC_EVENTS } from './ipc-manifest.ts';
import { MaterialLibrary, materialKey, selectedText } from './material-library.ts';
import { arrangeMaterials, fitMaterial, materialBounds, MATERIAL_MIN } from './material-layout.ts';
import type { MaterialAction, MaterialPanelEvent, MaterialResult, MaterialSource } from './material-contract.ts';

type Panel = {
  win: HostWindow;
  source: MaterialSource;
  pinned: boolean;
  before?: Rect;
  lifetime: AbortController;
  rewriting?: boolean;
  captureId?: string;
  focusVersion: number;
  closing?: { promise: Promise<void>; resolve(): void; reject(reason: Error): void };
};
type LayoutAction = Extract<MaterialAction, { action: 'focus' | 'pin' | 'arrange' }>;
type Host = {
  os: HostOs;
  shell: WindowShell;
  library: MaterialLibrary;
  state(): CompanionWindowState;
  hidden(): boolean;
  island(event: CompanionEvent): void;
  showSource(source: MaterialSource): void | Promise<void>;
  showLibrary(): void;
};

/** Material windows never join the host's ordinary trusted window set. */
export class MaterialWindows {
  #host: Host;
  #panels = new Map<string, Panel>();
  #opening = new Map<string, Promise<void>>();
  #closingTasks = new Set<string>();
  #backdrop?: HostWindow;
  #timer?: ReturnType<typeof setInterval>;
  #checking = false;
  #closing = false;
  #lastAppearance = '';

  constructor(host: Host) { this.#host = host; }

  #layout(panel: Panel) {
    const { theme, reduceMotion } = this.#host.state();
    return { theme, reduceMotion, count: this.#panels.size, focused: Boolean(this.#backdrop), pinned: panel.pinned };
  }

  #send(panel: Panel, event: MaterialPanelEvent) {
    if (!panel.win.isDestroyed() && !panel.win.webContents.isDestroyed()) {
      panel.win.webContents.send(IPC_EVENTS.companionEvent, event);
    }
  }

  #notify() {
    for (const panel of this.#panels.values()) this.#send(panel, { kind: 'material-layout', layout: this.#layout(panel) });
    this.#host.island({ kind: 'material-library' });
  }

  syncAppearance(state: CompanionWindowState) {
    const appearance = [state.theme, state.reduceMotion, state.stealth].join();
    if (appearance === this.#lastAppearance) return;
    this.#lastAppearance = appearance;
    if (!this.#panels.size) return;
    if (state.stealth) this.exitFocus();
    for (const [key, { win }] of this.#panels) {
      if (state.stealth) win.hide();
      else if (!win.isVisible() && !this.#host.hidden() && !win.isMinimized() && !this.#opening.has(key)) win.showInactive();
    }
    this.#notify();
  }

  panelFor(sender: unknown, frame: unknown): HostWindow | undefined {
    for (const { win } of this.#panels.values()) {
      if (win.webContents === sender && !win.isDestroyed() && !win.webContents.isDestroyed()
        && frame === win.webContents.mainFrame && win.webContents.mainFrame.url === this.#host.shell.windowUrl('material')) return win;
    }
  }

  open(source: MaterialSource) {
    const key = materialKey(source);
    const opening = this.#opening.get(key);
    if (opening) return opening;
    const ready = this.#open(key, source).finally(() => this.#opening.delete(key));
    this.#opening.set(key, ready);
    return ready;
  }

  async #open(key: string, source: MaterialSource) {
    const { os, shell, library } = this.#host;
    await library.checkAccess(source);
    if (source.kind !== 'codex' && this.#closingTasks.has(source.taskId)) throw new UserError('任务正在关闭。', 409);
    if (this.#closing || this.#host.hidden() || this.#host.state().stealth) throw new UserError('当前无法展示资料。', 409);
    const existing = this.#panels.get(key);
    if (existing) {
      if (existing.win.isMinimized()) existing.win.restore();
      if (!existing.win.isVisible()) existing.win.showInactive();
      existing.win.moveTop();
      return;
    }
    const cursor = os.display.getCursorScreenPoint();
    const area = os.display.getDisplayNearestPoint(cursor).workArea;
    const bounds = materialBounds(area, cursor, [...this.#panels.values()].map(panel => panel.win.getBounds()));
    const preferences = shell.webPreferences();
    preferences.additionalArguments.push('--wick-material-panel');
    const win = os.createWindow({
      ...bounds, frame: false, show: false, skipTaskbar: true, resizable: true, fullscreenable: false,
      minWidth: Math.min(MATERIAL_MIN.width, area.width), minHeight: Math.min(MATERIAL_MIN.height, area.height),
      backgroundColor: this.#host.state().theme === 'dark' ? '#101216' : '#F9FAFC',
      webPreferences: preferences,
    });
    const panel: Panel = { win, source, pinned: false, lifetime: new AbortController(), focusVersion: 0 };
    this.#panels.set(key, panel);
    shell.configureWindow(win);
    win.on('closed', () => this.#forget(key, panel));
    win.on('blur', () => { panel.focusVersion++; delete panel.captureId; });
    win.on('close', event => {
      (event as { preventDefault(): void }).preventDefault();
      this.#send(panel, { kind: 'material-close' });
    });
    win.webContents.on('render-process-gone', () => this.#remove(panel));
    win.webContents.on('will-navigate', event => (event as { preventDefault(): void }).preventDefault());
    try {
      await win.loadURL(shell.windowUrl('material'));
      if (win.isDestroyed()) return;
      await library.checkAccess(source);
      if (win.isDestroyed() || this.#closing) return;
      if (!this.#host.hidden() && !this.#host.state().stealth) win.showInactive();
      if (this.#backdrop) this.#arrange(this.#backdrop.getBounds());
      this.#notify();
      if (!this.#timer) {
        this.#timer = setInterval(() => void this.revalidate(), 2000);
        this.#timer.unref();
      }
    } catch (error) {
      this.#remove(panel);
      throw error;
    }
  }

  #forget(key: string, panel: Panel) {
    if (this.#panels.get(key) !== panel) return;
    this.#panels.delete(key);
    panel.closing?.resolve();
    panel.lifetime.abort();
    if (!this.#panels.size) {
      clearInterval(this.#timer);
      this.#timer = undefined;
      this.exitFocus();
    }
    this.#notify();
  }

  #remove(panel: Panel) {
    this.#forget(materialKey(panel.source), panel);
    if (!panel.win.isDestroyed()) { panel.win.hide(); panel.win.destroy?.(); }
  }

  async revalidate(activeTasks?: Set<string>) {
    if (activeTasks) for (const panel of this.#panels.values()) {
      if (panel.source.kind !== 'codex' && !activeTasks.has(panel.source.taskId)) this.#remove(panel);
    }
    if (this.#checking || this.#closing) return;
    this.#checking = true;
    try {
      for (const panel of this.#panels.values()) {
        if (activeTasks && panel.source.kind !== 'codex') continue;
        try { await this.#host.library.checkAccess(panel.source); }
        catch { this.#remove(panel); }
      }
    } finally { this.#checking = false; }
  }

  list(query = '') {
    return this.#host.library.list(query, [...this.#panels.values()].map(panel => panel.source));
  }

  // Freeze the actual window at key-down. Speech recognition may finish after a focus change.
  prepareVoice() {
    const panels = [...this.#panels.values()];
    const panel = panels.find(item => item.win.isFocused?.());
    const captureId = randomUUID();
    if (panel) {
      panel.captureId = captureId;
      this.#send(panel, { kind: 'material-capture', captureId });
    }
    const home = this.#host.library.answer();
    const same = () => panel && !panel.lifetime.signal.aborted && panel.captureId === captureId && panel.win.isFocused?.();
    const controlWindow = (anchor: Panel, operation: LayoutAction) =>
      this.#control(anchor, operation, panels, panel ? captureId : undefined).then(result => result.notice ?? '');
    return (input: string): Promise<string> | undefined => {
      const text = input.replace(/^请/, '').replace(/[。！!.]$/, '');
      if (/^(?:打开|展开)(?:资料|资料库|成果)$/.test(text)) {
        this.#host.showLibrary();
        return Promise.resolve('');
      }
      const open = /^把(?:(?:刚才|上一条)的?(?:回答|回复)|(.{1,60}?)的(?:资料|草稿)|(周报))放(?:到|在)桌面(?:上)?$/.exec(text);
      if (open) {
        const name = open[1] ?? open[2];
        const source = name ? this.#host.library.answer(name) : home;
        return source ? this.open(source).then(() => '') : Promise.resolve('没有找到唯一的回答，请从原对话打开。');
      }
      const pair = /^(?:把)?(?:这)?两份资料并排(?:展示|摆好|放好)?$/.test(text);
      if (pair || (panel && /^(?:并排展示|并排阅读)$/.test(text))) {
        if ((pair && panels.length !== 2) || panels.length < 2) return Promise.resolve('资料数量有变化，请重新确认。');
        const anchor = panel ?? panels[0]!;
        return controlWindow(anchor, { action: 'arrange' });
      }
      if (!panel) return;
      const command = /^(?:把)?这(?:一)?(?:段|部分)(?:再|改得?|写得?)?短一点$/.test(text) ? 'shorten'
        : /^(?:这段)?换(?:一)?种写法(?:给我看看)?$/.test(text) ? 'alternative'
        : /^撤销(?:刚才的修改|上次修改)$/.test(text) ? 'undo'
        : /^引用这(?:段|部分)(?:话|文字)?$/.test(text) ? 'quote' : undefined;
      const control: MaterialAction | undefined = /^(?:取消)?固定这份资料$/.test(text)
        ? { action: 'pin', pinned: !text.startsWith('取消') }
        : /^(?:进入|退出)?专注阅读$/.test(text) ? { action: 'focus', enabled: !text.startsWith('退出') } : undefined;
      const close = /^(?:收起|关闭)这份资料$/.test(text);
      if (!command && !control && !close) return;
      if (!same()) return Promise.resolve('资料窗口已切换，请重新选择。');
      if (control) return controlWindow(panel, control);
      if (command) this.#send(panel, { kind: 'material-command', command, captureId });
      else this.#send(panel, { kind: 'material-close' });
      return Promise.resolve('');
    };
  }

  #arrange(area: Rect) {
    const slots = arrangeMaterials(area, this.#panels.size);
    let index = 0;
    for (const panel of this.#panels.values()) {
      if (this.#backdrop) {
        panel.before ??= panel.win.getBounds();
        panel.win.setAlwaysOnTop(true, 'floating');
      }
      panel.win.setBounds(slots[index++]!);
      panel.win.moveTop();
    }
  }

  #focus(area: Rect) {
    const { os } = this.#host;
    if (!this.#backdrop) {
      this.#backdrop = os.createWindow({
        ...area, frame: false, show: false, skipTaskbar: true, hasShadow: false, focusable: false, resizable: false,
        transparent: true, backgroundColor: '#6110141F', fullscreenable: false,
        ...(os.platform === 'darwin' && { vibrancy: 'under-window', visualEffectState: 'active' }),
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
      });
      this.#backdrop.setIgnoreMouseEvents(true);
      this.#backdrop.showInactive();
    }
    this.#arrange(area);
  }

  exitFocus() {
    if (!this.#backdrop) return;
    this.#backdrop.destroy?.();
    this.#backdrop = undefined;
    for (const panel of this.#panels.values()) {
      if (panel.before && !panel.win.isDestroyed()) {
        panel.win.setBounds(panel.before);
        panel.win.setAlwaysOnTop(panel.pinned, 'floating');
        delete panel.before;
      }
    }
    this.#notify();
  }

  displayChanged() {
    this.exitFocus();
    for (const { win } of this.#panels.values()) {
      const rect = win.getBounds();
      win.setBounds(fitMaterial(this.#host.os.display.getDisplayMatching(rect).workArea, rect));
    }
  }

  async action(win: HostWindow, input: MaterialAction): Promise<MaterialResult> {
    const panel = [...this.#panels.values()].find(item => item.win === win);
    if (!panel || win.isDestroyed()) throw new UserError('资料窗口已关闭。', 403);
    const { source, lifetime } = panel;
    const { library, os } = this.#host;
    if (input.action === 'pin' || input.action === 'arrange' || input.action === 'focus') {
      return this.#control(panel, input, [...this.#panels.values()]);
    }
    if (input.action === 'close') { this.#remove(panel); return {}; }
    if (input.action === 'stay') {
      panel.closing?.reject(new UserError('资料窗有未保存的内容，请先处理后重试。', 409));
      return {};
    }
    if (input.action === 'save' || input.action === 'keep' || input.action === 'restore') {
      const doc = await library.change(source, input, lifetime.signal);
      this.#notify();
      return { view: { ...doc, ...this.#layout(panel) } };
    }
    if (input.action === 'rewrite') {
      if (panel.rewriting) throw new UserError('上一段还在改写。', 409);
      panel.rewriting = true;
      try {
        const result = await library.rewrite(source, input, lifetime.signal);
        if (!result.document) return { candidate: result.candidate };
        this.#notify();
        return { view: { ...result.document, ...this.#layout(panel) } };
      } finally { panel.rewriting = false; }
    }
    const focusVersion = panel.focusVersion;
    const doc = await library.read(source);
    lifetime.signal.throwIfAborted();
    if (input.action === 'read') return { view: { ...doc, ...this.#layout(panel) } };
    if ((input.action === 'quote' || input.action === 'source')
        && (focusVersion !== panel.focusVersion || win.isFocused?.() === false || this.#host.hidden())) {
      return { notice: '资料窗口已切换，请重新选择。' };
    }
    if (input.action === 'quote') {
      const text = selectedText(doc, input);
      this.exitFocus();
      this.#host.island({ kind: 'material-quote', title: doc.title, text });
      return { notice: '引用已放入灵动岛，尚未发送' };
    }
    if (input.action === 'source') {
      this.exitFocus();
      await this.#host.showSource(source);
      return {};
    }
    if (input.action === 'export') {
      if (!doc.editable || !os.showMaterialSaveDialog) throw new UserError('仅文字草稿支持另存。', 403);
      if (input.revision !== doc.revision) throw new UserError('请先核对最新草稿。', 409);
      const file = await os.showMaterialSaveDialog(win);
      if (!file) return { notice: '已取消另存' };
      if (!['.txt', '.md'].includes(extname(file).toLowerCase())) throw new UserError('请选择 .txt 或 .md 文件。', 400);
      const current = await library.read(source);
      lifetime.signal.throwIfAborted();
      if (current.revision !== input.revision) throw new UserError('草稿已更新，请重新另存。', 409);
      try {
        await writeFile(file, current.text, { flag: 'wx', mode: 0o600 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new UserError('文件已存在，请改用新文件名。', 409);
        throw new UserError('无法写入该位置，请检查权限。', 403);
      }
      return { notice: '已另存为文件' };
    }
    return {};
  }

  async #control(panel: Panel, input: LayoutAction, panels: Panel[], captureId?: string): Promise<MaterialResult> {
    const { win } = panel;
    const { os, library } = this.#host;
    const targets = input.action === 'pin' ? [panel] : panels;
    await Promise.all(targets.map(item => library.checkAccess(item.source)));
    if (targets.some(item => item.lifetime.signal.aborted || item.closing)
        || (input.action !== 'pin' && panels.length !== this.#panels.size)) {
      return { notice: '资料数量有变化，请重新确认。' };
    }
    if (captureId && (panel.captureId !== captureId || !win.isFocused?.())) return { notice: '资料窗口已切换，请重新选择。' };
    if (this.#closing || this.#host.hidden() || this.#host.state().stealth) return {};
    const area = os.display.getDisplayMatching(win.getBounds()).workArea;
    if (input.action === 'pin') {
      panel.pinned = input.pinned;
      if (!this.#backdrop) win.setAlwaysOnTop(panel.pinned, 'floating');
    } else if (input.action === 'arrange') this.#arrange(area);
    else if (input.action === 'focus') {
      if (input.enabled) this.#focus(area);
      else { this.exitFocus(); if (win.isFocused?.()) win.blur?.(); }
    }
    this.#notify();
    return {};
  }

  #requestClose(panel: Panel) {
    if (panel.closing) return panel.closing.promise;
    const close = Promise.withResolvers<void>();
    const timer = setTimeout(() => close.reject(new UserError('仍有资料未保存，请检查资料窗后重试。', 409)), 5000);
    panel.closing = close;
    this.#send(panel, { kind: 'material-close' });
    return close.promise.finally(() => {
      clearTimeout(timer);
      delete panel.closing;
    });
  }

  async withTaskClosed<T>(taskId: string, change: () => Promise<T>): Promise<T> {
    if (this.#closingTasks.has(taskId)) throw new UserError('任务正在关闭。', 409);
    this.#closingTasks.add(taskId);
    try {
      const panels = [...this.#panels.values()].filter(item => item.source.kind !== 'codex' && item.source.taskId === taskId);
      await Promise.all(panels.map(panel => this.#requestClose(panel)));
      return await change();
    } finally { this.#closingTasks.delete(taskId); }
  }

  async closeAll(force = false) {
    this.#closing = true;
    this.exitFocus();
    try {
      if (force) for (const panel of this.#panels.values()) this.#remove(panel);
      await Promise.all([...this.#panels.values()].map(panel => this.#requestClose(panel)));
    } finally {
      this.#closing = false;
    }
  }
}

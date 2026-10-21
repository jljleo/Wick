import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_UI_SETTINGS, UI_SETTINGS_KEY, nextChoiceIndex, normalizeUiSettings, loadUiSettings, saveUiSettings, shouldSendOnKeydown, showSettingsPage } from '../web/settings.js';

const pageNames = ['overview', 'general', 'appearance', 'providers', 'archives', 'about'];
function fakeDialog() {
  const buttons = pageNames.map(page => ({
    dataset: { settingsPage: page },
    selected: false,
    attributes: new Map(),
    classList: { toggle(name, value) { assert.equal(name, 'selected'); this.owner.selected = value; } },
    setAttribute(name, value) { this.attributes.set(name, value); },
    removeAttribute(name) { this.attributes.delete(name); },
  }));
  for (const button of buttons) button.classList.owner = button;
  const panels = pageNames.map(page => ({ dataset: { settingsPanel: page }, hidden: true }));
  const body = { scrollTop: 100 };
  const targets = Object.fromEntries(['#settings-overview-title', '#settings-general-title', '#settings-appearance-title', '#provider-search', '#settings-archives-title', '#settings-about-title'].map(name => [name, { focused: false, focus() { this.focused = true; } }]));
  return {
    buttons, panels, body, targets,
    querySelectorAll(selector) { return selector === '.settings-nav [data-settings-page]' ? buttons : panels; },
    querySelector(selector) { return selector === '.settings-body' ? body : targets[selector]; },
  };
}
function memoryStorage() {
  const data = new Map();
  return {
    getItem(key) { return data.get(key) ?? null; },
    setItem(key, value) { data.set(key, value); },
    removeItem(key) { data.delete(key); },
  };
}
test('设置下拉选项遵守循环方向键及 Home/End 边界', () => {
  assert.equal(nextChoiceIndex(0, 'ArrowDown', 2), 1);
  assert.equal(nextChoiceIndex(1, 'ArrowDown', 2), 0);
  assert.equal(nextChoiceIndex(0, 'ArrowUp', 2), 1);
  assert.equal(nextChoiceIndex(1, 'ArrowUp', 2), 0);
  assert.equal(nextChoiceIndex(1, 'Home', 2), 0);
  assert.equal(nextChoiceIndex(0, 'End', 2), 1);
  assert.equal(nextChoiceIndex(0, 'ArrowDown', 0), -1);
});

test('设置分区切换、选中状态、滚动位置与焦点', () => {
  const dialog = fakeDialog();
  for (const page of pageNames) {
    dialog.body.scrollTop = 100;
    showSettingsPage(dialog, page, { focus: true });
    assert.deepEqual(dialog.panels.map(p => p.hidden), pageNames.map(name => name !== page));
    assert.deepEqual(dialog.buttons.map(b => b.selected), pageNames.map(name => name === page));
    assert.deepEqual(dialog.buttons.map(b => b.attributes.get('aria-current')), pageNames.map(name => name === page ? 'page' : undefined));
    assert.equal(dialog.body.scrollTop, 0);
  }
  assert.equal(dialog.targets['#settings-general-title'].focused, true);
  assert.equal(dialog.targets['#settings-appearance-title'].focused, true);
  assert.equal(dialog.targets['#provider-search'].focused, true);
});
test('拒绝未知设置页面且保持原状态', () => {
  const dialog = fakeDialog();
  showSettingsPage(dialog, 'providers');
  assert.throws(() => showSettingsPage(dialog, 'unknown'), /未知设置分类/);
  assert.equal(dialog.panels.find(p => p.dataset.settingsPanel === 'providers').hidden, false);
});
test('界面偏好默认值、保存、重启读取与恢复默认', () => {
  const storage = memoryStorage();
  assert.deepEqual(loadUiSettings(storage), DEFAULT_UI_SETTINGS);
  const chosen = { ...DEFAULT_UI_SETTINGS, restoreLastProject: false, defaultIntent: 'ask', sendShortcut: 'enter', density: 'compact', reduceMotion: true };
  assert.deepEqual(saveUiSettings(storage, chosen), chosen);
  assert.deepEqual(loadUiSettings(storage), chosen);
  assert.deepEqual(JSON.parse(storage.getItem(UI_SETTINGS_KEY)), chosen);
  saveUiSettings(storage, DEFAULT_UI_SETTINGS);
  assert.deepEqual(loadUiSettings(storage), DEFAULT_UI_SETTINGS);
});
test('损坏的本机设置或未知配置安全回退，不透传额外键', () => {
  const storage = memoryStorage();
  storage.setItem(UI_SETTINGS_KEY, '{broken');
  assert.deepEqual(loadUiSettings(storage), DEFAULT_UI_SETTINGS);
  storage.setItem(UI_SETTINGS_KEY, JSON.stringify({ restoreLastProject:'yes', defaultIntent:'invalid', sendShortcut:'bad', density:'weird', reduceMotion:1, secret:'do-not-preserve' }));
  assert.deepEqual(loadUiSettings(storage), DEFAULT_UI_SETTINGS);
  assert.deepEqual(normalizeUiSettings({ defaultIntent:'ask', density:'compact', extra:'test' }), { ...DEFAULT_UI_SETTINGS, defaultIntent:'ask', density:'compact' });
  const readonly = { setItem() { throw new Error('No storage'); } };
  assert.throws(() => saveUiSettings(readonly, { density:'compact' }), /No storage/);
});
test('发送按键遵守发送模式、Shift 换行与中文输入法组合态', () => {
  const e = (more = {}) => ({ key: 'Enter', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, keyCode: 13, ...more });
  assert.equal(shouldSendOnKeydown(e(), 'mod-enter'), false);
  assert.equal(shouldSendOnKeydown(e({ ctrlKey: true }), 'mod-enter'), true);
  assert.equal(shouldSendOnKeydown(e({ metaKey: true }), 'enter'), true);
  assert.equal(shouldSendOnKeydown(e(), 'enter'), true);
  assert.equal(shouldSendOnKeydown(e({ shiftKey: true }), 'enter'), false);
  assert.equal(shouldSendOnKeydown(e({ isComposing: true, ctrlKey: true }), 'enter'), false);
  assert.equal(shouldSendOnKeydown(e({ keyCode: 229 }), 'enter'), false);
  assert.equal(shouldSendOnKeydown(e({ key: 'A' }), 'enter'), false);
  assert.equal(shouldSendOnKeydown(e({ altKey: true }), 'enter'), false);
});

test('偏好保存不触碰项目恢复键，独立存储失败不会产生部分提交', () => {
  const storage = memoryStorage();
  const original = saveUiSettings(storage, DEFAULT_UI_SETTINGS);
  const attempted = { ...original, restoreLastProject: false };
  let projectTouched = false;
  const rejectsProjectKey = {
    getItem: storage.getItem,
    setItem(key, value) {
      if (key === 'codelead-project') { projectTouched = true; throw new Error('Project key quota'); }
      storage.setItem(key, value);
    },
    removeItem(key) {
      if (key === 'codelead-project') { projectTouched = true; throw new Error('Project key quota'); }
      storage.removeItem(key);
    },
  };
  assert.deepEqual(saveUiSettings(rejectsProjectKey, attempted), attempted);
  assert.equal(projectTouched, false);
  assert.deepEqual(loadUiSettings(storage), attempted);

  const rejectsPreferencesKey = {
    getItem: storage.getItem,
    setItem(key, value) {
      if (key === UI_SETTINGS_KEY) throw new Error('Preference quota');
      storage.setItem(key, value);
    },
  };
  assert.throws(() => saveUiSettings(rejectsPreferencesKey, DEFAULT_UI_SETTINGS), /Preference quota/);
  assert.deepEqual(loadUiSettings(storage), attempted);
});
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_UI_SETTINGS, UI_SETTINGS_KEY, nextChoiceIndex, normalizeUiSettings, loadUiSettings, saveUiSettings, shouldSendOnKeydown } from '../src/renderer/lib/ui-settings.ts';

function memoryStorage() {
  const data = new Map();
  return {
    getItem(key) { return data.get(key) ?? null; },
    setItem(key, value) { data.set(key, value); },
    removeItem(key) { data.delete(key); },
  };
}
globalThis.localStorage = memoryStorage();
test('设置下拉选项遵守循环方向键及 Home/End 边界', () => {
  assert.equal(nextChoiceIndex(0, 'ArrowDown', 2), 1);
  assert.equal(nextChoiceIndex(1, 'ArrowDown', 2), 0);
  assert.equal(nextChoiceIndex(0, 'ArrowUp', 2), 1);
  assert.equal(nextChoiceIndex(1, 'ArrowUp', 2), 0);
  assert.equal(nextChoiceIndex(1, 'Home', 2), 0);
  assert.equal(nextChoiceIndex(0, 'End', 2), 1);
  assert.equal(nextChoiceIndex(0, 'ArrowDown', 0), -1);
});

test('界面偏好默认值、保存、重启读取与恢复默认', () => {
  const storage = memoryStorage();
  globalThis.localStorage = storage;
  assert.deepEqual(loadUiSettings(storage), DEFAULT_UI_SETTINGS);
  const chosen = { ...DEFAULT_UI_SETTINGS, sendShortcut: 'enter', density: 'compact', reduceMotion: true };
  assert.deepEqual(saveUiSettings(chosen, storage), chosen);
  assert.deepEqual(loadUiSettings(storage), chosen);
  assert.deepEqual(JSON.parse(storage.getItem(UI_SETTINGS_KEY)), chosen);
  saveUiSettings(DEFAULT_UI_SETTINGS, storage);
  assert.deepEqual(loadUiSettings(storage), DEFAULT_UI_SETTINGS);
});
test('损坏的本机设置或未知配置安全回退，不透传额外键', () => {
  const storage = memoryStorage();
  globalThis.localStorage = storage;
  storage.setItem(UI_SETTINGS_KEY, '{broken');
  assert.deepEqual(loadUiSettings(storage), DEFAULT_UI_SETTINGS);
  storage.setItem(UI_SETTINGS_KEY, JSON.stringify({ restoreLastProject:'yes', sendShortcut:'bad', density:'weird', reduceMotion:1, secret:'do-not-preserve' }));
  assert.deepEqual(loadUiSettings(storage), DEFAULT_UI_SETTINGS);
  assert.deepEqual(normalizeUiSettings({ density:'compact', extra:'test' }), { ...DEFAULT_UI_SETTINGS, density:'compact' });
  const readonly = { setItem() { throw new Error('No storage'); } };
  assert.throws(() => saveUiSettings({ density:'compact' }, readonly), /No storage/);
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

test('偏好保存失败时不会产生部分提交', () => {
  const storage = memoryStorage();
  saveUiSettings(DEFAULT_UI_SETTINGS, storage);
  const attempted = { ...DEFAULT_UI_SETTINGS, density: 'compact' };
  const rejectsPreferencesKey = {
    getItem: storage.getItem,
    setItem(key, value) {
      if (key === UI_SETTINGS_KEY) throw new Error('Preference quota');
      storage.setItem(key, value);
    },
  };
  assert.throws(() => saveUiSettings(attempted, rejectsPreferencesKey), /Preference quota/);
  assert.deepEqual(loadUiSettings(storage), DEFAULT_UI_SETTINGS);
});

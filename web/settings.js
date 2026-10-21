// 界面偏好与模型供应商凭证分离，使用本机版本化存储。
export const UI_SETTINGS_KEY = 'codelead-ui-settings-v1';
export const DEFAULT_UI_SETTINGS = Object.freeze({
  restoreLastProject: true, defaultIntent: 'plan', sendShortcut: 'mod-enter',
  density: 'comfortable', reduceMotion: false,
});
const pages = new Set(['overview', 'general', 'appearance', 'providers', 'archives', 'about']);

export function normalizeUiSettings(value) {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    restoreLastProject: typeof input.restoreLastProject === 'boolean' ? input.restoreLastProject : DEFAULT_UI_SETTINGS.restoreLastProject,
    defaultIntent: ['plan', 'ask'].includes(input.defaultIntent) ? input.defaultIntent : DEFAULT_UI_SETTINGS.defaultIntent,
    sendShortcut: ['mod-enter', 'enter'].includes(input.sendShortcut) ? input.sendShortcut : DEFAULT_UI_SETTINGS.sendShortcut,
    density: ['comfortable', 'compact'].includes(input.density) ? input.density : DEFAULT_UI_SETTINGS.density,
    reduceMotion: typeof input.reduceMotion === 'boolean' ? input.reduceMotion : DEFAULT_UI_SETTINGS.reduceMotion,
  };
}
export function loadUiSettings(storage) {
  try { return normalizeUiSettings(JSON.parse(storage.getItem(UI_SETTINGS_KEY) ?? 'null')); }
  catch { return { ...DEFAULT_UI_SETTINGS }; }
}
export function saveUiSettings(storage, value) {
  const settings = normalizeUiSettings(value);
  storage.setItem(UI_SETTINGS_KEY, JSON.stringify(settings));
  return settings;
}
export function shouldSendOnKeydown(event, shortcut) {
  if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || event.altKey) return false;
  if (event.metaKey || event.ctrlKey) return true;
  return shortcut === 'enter' && !event.shiftKey;
}

export function nextChoiceIndex(current, key, count) {
  if (count <= 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return (current + (key === 'ArrowUp' ? -1 : 1) + count) % count;
}

// 菜单作为 dialog 的直接子节点，避免被 settings-body 的滚动容器裁剪。
export function initSettingsChoices(dialog) {
  const doc = dialog.ownerDocument;
  let opened = null;
  const choices = [];

  function close() {
    if (!opened) return;
    opened.menu.hidden = true;
    opened.trigger.setAttribute('aria-expanded', 'false');
    opened.trigger.removeAttribute('aria-activedescendant');
    opened = null;
  }

  function highlight(choice, index) {
    choice.highlighted = index;
    choice.items.forEach((item, i) => { item.dataset.active = String(i === index); });
    choice.trigger.setAttribute('aria-activedescendant', choice.items[index].id);
  }

  function position(choice) {
    const anchor = choice.trigger.getBoundingClientRect();
    const bounds = dialog.getBoundingClientRect();
    const width = Math.min(anchor.width, bounds.width - 16);
    choice.menu.style.width = `${width}px`;
    choice.menu.style.maxHeight = `${bounds.height - 16}px`;
    const height = choice.menu.offsetHeight;
    const spaceBelow = bounds.bottom - anchor.bottom - 8;
    const spaceAbove = anchor.top - bounds.top - 8;
    const showAbove = spaceBelow < height && spaceAbove > spaceBelow;
    const candidateTop = showAbove ? anchor.top - bounds.top - height - 5 : anchor.bottom - bounds.top + 5;
    choice.menu.style.top = `${Math.max(8, Math.min(candidateTop, bounds.height - height - 8))}px`;
    choice.menu.style.left = `${Math.max(8, Math.min(anchor.left - bounds.left, bounds.width - width - 8))}px`;
  }

  function open(choice) {
    if (choice.trigger.disabled || choice.select.disabled) return;
    close();
    opened = choice;
    choice.menu.hidden = false;
    choice.trigger.setAttribute('aria-expanded', 'true');
    highlight(choice, Math.max(0, choice.select.selectedIndex));
    position(choice);
    choice.trigger.focus();
  }

  function commit(choice, index) {
    if (index < 0) return;
    const value = choice.select.options[index].value;
    close();
    if (choice.select.value !== value) {
      choice.select.value = value;
      choice.select.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
    }
    choice.trigger.focus();
  }

  for (const wrapper of dialog.querySelectorAll('.settings-choice')) {
    const select = wrapper.querySelector('select[data-ui-setting]');
    const trigger = wrapper.querySelector('.settings-choice-trigger');
    const menu = doc.createElement('div');
    menu.id = `${select.id}-options`;
    menu.className = 'settings-choice-menu';
    menu.dataset.settingsChoiceMenu = select.dataset.uiSetting;
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('aria-labelledby', trigger.getAttribute('aria-labelledby').split(' ')[0]);
    menu.hidden = true;
    trigger.setAttribute('aria-controls', menu.id);

    const choice = { select, trigger, menu, items: [], highlighted: 0 };
    for (const [index, option] of [...select.options].entries()) {
      const item = doc.createElement('button');
      item.type = 'button';
      item.className = 'settings-choice-option';
      item.id = `${select.id}-option-${index}`;
      item.tabIndex = -1;
      item.setAttribute('role', 'option');
      item.textContent = option.textContent;
      item.addEventListener('click', () => commit(choice, index));
      menu.append(item);
      choice.items.push(item);
    }
    dialog.append(menu);
    choices.push(choice);

    trigger.addEventListener('click', () => opened === choice ? close() : open(choice));
    trigger.addEventListener('keydown', event => {
      if (event.key === 'Escape' && opened === choice) {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key === 'Tab' && opened === choice) { close(); return; }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const wasOpen = opened === choice;
        if (!wasOpen) open(choice);
        const index = wasOpen ? nextChoiceIndex(choice.highlighted, event.key, choice.items.length)
          : ['Home', 'End'].includes(event.key) ? nextChoiceIndex(0, event.key, choice.items.length)
          : choice.highlighted;
        highlight(choice, index);
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (opened === choice) commit(choice, choice.highlighted);
        else open(choice);
      }
    });
  }

  dialog.addEventListener('pointerdown', event => {
    if (opened && !opened.menu.contains(event.target) && !opened.trigger.contains(event.target)) close();
  });
  dialog.querySelector('.settings-body').addEventListener('scroll', close, { passive: true });
  dialog.addEventListener('close', close);
  doc.defaultView.addEventListener('resize', close);

  return {
    close,
    sync() {
      close();
      for (const choice of choices) {
        choice.trigger.querySelector('.settings-choice-value').textContent =
          choice.select.selectedOptions[0]?.textContent ?? '';
        choice.items.forEach((item, i) => {
          item.setAttribute('aria-selected', String(choice.select.options[i].value === choice.select.value));
        });
      }
    },
  };
}

export function showSettingsPage(dialog, page, { focus = false } = {}) {
  if (!pages.has(page)) throw new Error('未知设置分类');
  for (const button of dialog.querySelectorAll('.settings-nav [data-settings-page]')) {
    const active = button.dataset.settingsPage === page;
    button.classList.toggle('selected', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  for (const panel of dialog.querySelectorAll('[data-settings-panel]')) {
    panel.hidden = panel.dataset.settingsPanel !== page;
  }
  dialog.querySelector('.settings-body').scrollTop = 0;
  if (focus) {
    const target = page === 'providers' ? dialog.querySelector('#provider-search') : dialog.querySelector(`#settings-${page}-title`);
    target.focus();
  }
}
// 界面偏好与模型供应商凭证分离，使用本机版本化存储。
export const UI_SETTINGS_KEY = 'goallead-ui-settings-v1';
export const DEFAULT_UI_SETTINGS = Object.freeze({
  restoreLastProject: true, sendShortcut: 'mod-enter',
  density: 'comfortable', reduceMotion: false,
});
const pages = new Set(['general', 'appearance', 'providers']);

export function normalizeUiSettings(value) {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    restoreLastProject: typeof input.restoreLastProject === 'boolean' ? input.restoreLastProject : DEFAULT_UI_SETTINGS.restoreLastProject,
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

// 所有设置选择项共享同一套动态菜单；菜单作为 dialog 直接子节点，避免滚动容器裁剪。
export function initSettingsChoices(dialog) {
  const doc = dialog.ownerDocument;
  const win = doc.defaultView;
  let opened = null;
  const choices = [];

  function close({ restoreFocus = false } = {}) {
    if (!opened) return;
    const current = opened;
    current.menu.hidden = true;
    current.trigger.setAttribute('aria-expanded', 'false');
    current.trigger.removeAttribute('aria-activedescendant');
    current.search?.removeAttribute('aria-activedescendant');
    opened = null;
    if (restoreFocus && !current.trigger.disabled) current.trigger.focus();
  }

  function visibleItems(choice) {
    return choice.items.filter(item => !item.hidden && !item.disabled);
  }

  function highlight(choice, item, { focus = false } = {}) {
    choice.highlighted = item ?? null;
    choice.items.forEach(candidate => { candidate.dataset.active = String(candidate === item); });
    if (choice.empty) choice.empty.hidden = visibleItems(choice).length > 0;
    if (!item) {
      choice.trigger.removeAttribute('aria-activedescendant');
      choice.search?.removeAttribute('aria-activedescendant');
      return;
    }
    choice.trigger.setAttribute('aria-activedescendant', item.id);
    if (choice.search) choice.search.setAttribute('aria-activedescendant', item.id);
    item.scrollIntoView({ block: 'nearest' });
    if (focus) item.focus();
  }

  function preferredItem(choice) {
    const items = visibleItems(choice);
    return items.find(item => item.getAttribute('aria-selected') === 'true') ?? items[0] ?? null;
  }

  function move(choice, key) {
    const items = visibleItems(choice);
    if (!items.length) return;
    const current = items.indexOf(choice.highlighted);
    const index = nextChoiceIndex(current, key, items.length);
    highlight(choice, items[index], { focus: true });
  }

  function position(choice) {
    const anchor = choice.trigger.getBoundingClientRect();
    const bounds = dialog.getBoundingClientRect();
    const preferredWidth = choice.select.dataset.choiceKind === 'model' ? Math.max(anchor.width, 320) : anchor.width;
    const width = Math.min(preferredWidth, bounds.width - 16);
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

  function open(choice, { focusOption = false } = {}) {
    if (choice.trigger.disabled || choice.select.disabled) return;
    close();
    opened = choice;
    choice.menu.hidden = false;
    choice.trigger.setAttribute('aria-expanded', 'true');
    highlight(choice, preferredItem(choice));
    position(choice);
    if (focusOption) preferredItem(choice)?.focus();
    else if (choice.search) choice.search.focus();
    else choice.trigger.focus();
  }

  function commit(choice, item) {
    if (!item || item.disabled || choice.select.disabled) return;
    const option = choice.select.options[item.dataset.index];
    if (!option || option.disabled) return;
    const value = option.value;
    close();
    if (choice.select.value !== value) {
      choice.select.value = value;
      choice.select.dispatchEvent(new win.Event('change', { bubbles: true }));
    }
    if (!choice.trigger.disabled) choice.trigger.focus();
  }

  function handleKeydown(choice, event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && opened === choice) {
      event.preventDefault();
      event.stopPropagation();
      close({ restoreFocus: true });
      return;
    }
    if (event.key === 'Tab' && opened === choice) {
      const fromMenu = choice.menu.contains(doc.activeElement);
      close();
      if (fromMenu) choice.trigger.focus();
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      if (opened !== choice) {
        open(choice, { focusOption: true });
        if (event.key === 'Home' || event.key === 'End') move(choice, event.key);
      } else move(choice, event.key);
      return;
    }
    if (event.key === 'Enter' || (event.key === ' ' && event.target !== choice.search)) {
      event.preventDefault();
      if (opened === choice) commit(choice, choice.highlighted);
      else open(choice, { focusOption: true });
    }
  }

  for (const wrapper of dialog.querySelectorAll('.settings-choice')) {
    const select = wrapper.querySelector('select');
    const trigger = wrapper.querySelector('.settings-choice-trigger');
    if (!select || !trigger) continue;
    const menu = doc.createElement('div');
    menu.id = `${select.id}-options`;
    menu.className = 'settings-choice-menu';
    menu.dataset.settingsChoiceMenu = select.dataset.uiSetting || select.id;
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('aria-labelledby', trigger.getAttribute('aria-labelledby').split(' ')[0]);
    menu.hidden = true;
    trigger.setAttribute('aria-controls', menu.id);

    const choice = { select, trigger, menu, items: [], highlighted: null, search: null };
    if (select.dataset.choiceSearch === 'true') {
      const search = doc.createElement('input');
      search.type = 'search';
      search.className = 'settings-choice-search';
      search.placeholder = '搜索模型或供应商';
      search.autocomplete = 'off';
      search.setAttribute('aria-label', '搜索模型或供应商');
      search.setAttribute('aria-controls', menu.id);
      search.addEventListener('input', () => {
        const query = search.value.trim().toLocaleLowerCase();
        for (const item of choice.items) {
          item.hidden = !!query && !`${item.dataset.group} ${item.textContent}`.toLocaleLowerCase().includes(query);
        }
        for (const heading of menu.querySelectorAll('.settings-choice-group')) {
          heading.hidden = ![...choice.items].some(item => !item.hidden && item.dataset.group === heading.textContent);
        }
        highlight(choice, preferredItem(choice));
      });
      choice.search = search;
      choice.empty = doc.createElement('div');
      choice.empty.className = 'settings-choice-empty';
      choice.empty.textContent = '没有匹配的模型';
      choice.empty.hidden = true;
    }
    dialog.append(menu);
    choices.push(choice);

    trigger.addEventListener('click', () => opened === choice ? close() : open(choice));
    trigger.addEventListener('keydown', event => handleKeydown(choice, event));
    menu.addEventListener('keydown', event => handleKeydown(choice, event));
    menu.addEventListener('click', event => {
      const item = event.target.closest('.settings-choice-option');
      if (item) commit(choice, item);
    });
  }

  dialog.addEventListener('pointerdown', event => {
    if (opened && !opened.menu.contains(event.target) && !opened.trigger.contains(event.target)) close();
  });
  dialog.querySelector('.settings-body').addEventListener('scroll', () => close(), { passive: true });
  dialog.addEventListener('close', () => close());
  win.addEventListener('resize', () => close());

  return {
    close,
    sync() {
      const focusedChoice = choices.find(choice => choice.trigger === doc.activeElement || choice.menu.contains(doc.activeElement));
      close();
      for (const choice of choices) {
        const { select, trigger, menu } = choice;
        menu.replaceChildren();
        if (choice.search) {
          choice.search.value = '';
          menu.append(choice.search);
          menu.append(choice.empty);
        }
        choice.items = [];
        choice.highlighted = null;
        let group = null;
        for (const [index, option] of [...select.options].entries()) {
          const nextGroup = option.parentElement?.tagName === 'OPTGROUP' ? option.parentElement.label : '';
          if (nextGroup && nextGroup !== group) {
            const heading = doc.createElement('div');
            heading.className = 'settings-choice-group';
            heading.textContent = nextGroup;
            menu.append(heading);
            group = nextGroup;
          }
          const item = doc.createElement('button');
          item.type = 'button';
          item.className = 'settings-choice-option';
          item.id = `${select.id}-option-${index}`;
          item.tabIndex = -1;
          item.dataset.index = index;
          item.dataset.group = nextGroup;
          item.setAttribute('role', 'option');
          item.setAttribute('aria-selected', String(option.selected));
          item.disabled = option.disabled || select.disabled;
          item.textContent = option.textContent;
          item.title = option.textContent;
          menu.append(item);
          choice.items.push(item);
        }
        const selected = select.selectedOptions[0];
        const selectedGroup = selected?.parentElement?.tagName === 'OPTGROUP' ? selected.parentElement.label : '';
        const selectedText = selected ? `${selectedGroup ? `${selectedGroup} · ` : ''}${selected.textContent}` : '尚未选择';
        trigger.querySelector('.settings-choice-value').textContent = selectedText;
        trigger.disabled = select.disabled;
        trigger.title = select.dataset.disabledReason || selectedText;
        if (select.dataset.busy === 'true') trigger.setAttribute('aria-busy', 'true');
        else trigger.removeAttribute('aria-busy');
      }
      if (focusedChoice) {
        const target = focusedChoice.trigger.disabled ? dialog.querySelector('#close-settings') : focusedChoice.trigger;
        target?.focus();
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

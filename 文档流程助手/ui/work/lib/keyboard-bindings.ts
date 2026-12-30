// Chords use the same modifier names as aria-keyshortcuts. Resolve Mod for the local keyboard.
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform);
const linux = typeof navigator !== 'undefined' && /Linux/i.test(navigator.platform);

type Group = '全局' | '工作区' | '侧边栏' | '标签页' | '窗格' | '终端' | '聊天' | '编辑器' | '资源管理器' | '源代码管理';
function catalog(mac: boolean) {
  function action(group: Group, label: string, chords: string | string[], fixed = false) {
    const defaults = (typeof chords === 'string' ? [chords] : chords).map((chord) => chord.replace('Mod+', mac ? 'Meta+' : 'Control+'));
    return { group, label, defaults, fixed };
  }
  function history(direction: 'Left' | 'Right') {
    const arrow = 'Mod+Alt+Arrow' + direction;
    const alternate = direction === 'Left' ? 'Mod+Alt+-' : 'Mod+Alt+=';
    return mac ? [arrow] : linux ? [alternate, arrow] : [arrow, alternate];
  }
  return {
    'quick-open': action('全局', '转到文件', 'Mod+P'),
    palette: action('全局', '搜索全部', 'Mod+K'),
    'open-settings': action('全局', '打开或关闭设置', 'Mod+,'),
    'open-plugins': action('全局', '打开插件', mac ? 'Mod+Alt+X' : 'Mod+Shift+Y'),
    find: action('全局', '在当前视图中查找', 'Mod+F', true),
    'history-back': action('工作区', '后退', history('Left')),
    'history-forward': action('工作区', '前进', history('Right')),
    create: action('工作区', '新建工作区', ['Mod+N', 'Mod+Shift+N']),
    previous: action('工作区', '上一个工作区', 'Mod+Shift+ArrowUp'),
    next: action('工作区', '下一个工作区', 'Mod+Shift+ArrowDown'),
    'workspace-index': action('工作区', '切换到工作区 1–9', 'Mod+1'),
    'rename-workspace': action('工作区', '重命名工作区', mac ? 'Mod+Alt+R' : []),
    'remove-workspace': action('工作区', '移除所选工作区', 'Mod+Shift+Backspace'),
    'workspace-board': action('工作区', '切换工作区板', []),
    'toggle-left': action('侧边栏', '切换左侧工作区侧边栏', 'Mod+B'),
    'toggle-right': action('侧边栏', '切换右侧边栏', 'Mod+L'),
    'show-files': action('侧边栏', '显示资源管理器', 'Mod+Shift+E'),
    'show-search': action('侧边栏', '搜索工作区文件', 'Mod+Shift+F'),
    'show-search-panel': action('侧边栏', '显示搜索面板（文件和会话）', []),
    'show-changes': action('侧边栏', '显示源代码管理', 'Mod+Shift+G'),
    'show-history': action('侧边栏', '显示智能体会话历史', mac ? 'Mod+Shift+H' : []),
    'show-ports': action('侧边栏', '显示工作区端口', mac ? 'Mod+Shift+I' : []),
    'focus-list': action('侧边栏', '聚焦工作区列表', 'Mod+Shift+0'),
    'fold-projects': action('侧边栏', '折叠或展开全部项目', mac ? 'Mod+Alt+P' : 'Mod+Shift+H'),
    'new-tab': action('标签页', '新建终端标签页', 'Mod+T'),
    'new-agent': action('标签页', '新建默认智能体标签页', mac ? 'Mod+Alt+T' : []),
    'new-markdown': action('标签页', '新建 Markdown 文件', 'Mod+Shift+M'),
    'open-markdown': action('标签页', '打开 Markdown 文件', 'Mod+Shift+O'),
    'close-tab': action('标签页', '关闭当前标签页或终端窗格', 'Mod+W'),
    'close-editors': action('标签页', '关闭所有编辑器标签页', 'Mod+Alt+W'),
    'rename-tab': action('标签页', '重命名标签页', mac ? 'Mod+R' : []),
    'move-tab-left': action('标签页', '向左移动当前标签页', []),
    'move-tab-right': action('标签页', '向右移动当前标签页', []),
    'quick-commands': action('标签页', '打开或关闭快捷命令菜单', []),
    'reopen-tab': action('标签页', '重新打开已关闭的标签页', 'Mod+Shift+T'),
    'recent-tab': action('标签页', '切换最近使用的标签页', 'Control+Tab', true),
    'recent-reverse': action('标签页', '反向切换最近使用的标签页', 'Control+Shift+Tab', true),
    'previous-tab': action('标签页', '上一个标签页', 'Mod+Shift+['),
    'next-tab': action('标签页', '下一个标签页', 'Mod+Shift+]'),
    'previous-same': action('标签页', '上一个同类型标签页', 'Mod+Alt+['),
    'next-same': action('标签页', '下一个同类型标签页', 'Mod+Alt+]'),
    'previous-terminal': action('标签页', '上一个终端或智能体标签页', 'Control+PageUp'),
    'next-terminal': action('标签页', '下一个终端或智能体标签页', 'Control+PageDown'),
    'tab-index': action('标签页', '切换到标签页 1–9', mac ? 'Control+1' : 'Alt+1'),
    'split-right': action('窗格', '向右拆分窗格', mac ? 'Mod+D' : 'Mod+Shift+D'),
    'split-down': action('窗格', '向下拆分窗格', mac ? 'Mod+Shift+D' : 'Alt+Shift+D'),
    'previous-pane': action('窗格', '聚焦上一个窗格', 'Mod+['),
    'next-pane': action('窗格', '聚焦下一个窗格', 'Mod+]'),
    'expand-pane': action('窗格', '展开或还原窗格', 'Mod+Shift+Enter'),
    'terminal-copy': action('终端', '复制终端选区', mac ? 'Meta+C' : ['Control+Shift+C', 'Control+C']),
    'terminal-select-all': action('终端', '全选终端文本', mac ? 'Meta+A' : 'Control+Shift+A'),
    'terminal-paste': action('终端', '粘贴到终端', mac ? 'Meta+V' : ['Control+V', 'Control+Shift+V', 'Shift+Insert']),
    'terminal-clear': action('终端', '清空当前终端窗格', []),
    'terminal-session': action('终端', '复制终端会话 ID', []),
    'zoom-in': action('聊天', '增大聊天字号', ['Mod+=', 'Mod+Shift+=']),
    'zoom-out': action('聊天', '减小聊天字号', 'Mod+-'),
    'zoom-reset': action('聊天', '重置聊天字号', 'Mod+0'),
    dictation: action('聊天', '语音听写', 'Mod+E'),
    save: action('编辑器', '保存文件', 'Mod+S', true),
    replace: action('编辑器', '在源码中替换', mac ? 'Mod+Alt+F' : 'Mod+H', true),
    'go-line': action('编辑器', '转到行', 'Control+G', true),
    'word-wrap': action('编辑器', '切换源码自动换行', 'Alt+Z'),
    'copy-context': action('编辑器', '复制选中代码及文件路径和行号', 'Mod+Alt+C'),
    'toggle-changes': action('编辑器', '切换未提交的更改视图', []),
    'previous-change': action('编辑器', '上一个更改', 'Shift+F7'),
    'next-change': action('编辑器', '下一个更改', 'F7'),
    'markdown-preview': action('编辑器', '打开 Markdown 预览', 'Mod+Shift+V'),
    'review-note': action('编辑器', '为 AI 添加注释', 'Mod+Shift+A'),
    'undo-file': action('资源管理器', '撤销文件操作', 'Mod+Z'),
    'redo-file': action('资源管理器', '重做文件操作', mac ? 'Mod+Shift+Z' : ['Mod+Shift+Z', 'Control+Y']),
    'delete-file': action('资源管理器', '删除选中的文件', mac ? ['Mod+Backspace', 'Delete'] : 'Delete'),
    'toggle-dotfiles': action('资源管理器', '切换点文件显示', 'Mod+Shift+.'),
    'copy-path': action('资源管理器', '复制绝对路径', mac ? 'Mod+Alt+C' : 'Alt+Shift+C'),
    'copy-relative': action('资源管理器', '复制相对路径', 'Mod+Alt+Shift+C'),
    commit: action('源代码管理', '提交已暂存的更改', 'Mod+Enter'),
  };
}

export type ShortcutId = keyof ReturnType<typeof catalog>;
export type Overrides = Partial<Record<ShortcutId, string[]>>;
export type KeyboardPreferences = { overrides: Overrides; terminalFirst: boolean };
const macCatalog = catalog(true);
const otherCatalog = catalog(false);
export const shortcuts = IS_MAC ? macCatalog : otherCatalog;
export const shortcutIds = Object.keys(shortcuts) as ShortcutId[];
export const isIndexShortcut = (id: ShortcutId) => id === 'workspace-index' || id === 'tab-index';
export function defaultChords(id: ShortcutId, mac = IS_MAC) {
  return (mac ? macCatalog : otherCatalog)[id].defaults;
}

const printable: Record<string, string> = {
  ' ': 'Space', '+': '=', '_': '-', '{': '[', '}': ']', '<': ',', '>': '.', '?': '/', ':': ';', '~': '\x60', '|': '\\', '"': "'",
};
const physicalPunctuation: Record<string, string> = {
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Backquote: '\x60', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/',
};
const printableKey = /^[\p{Lu}0-9,./;'=[\]\\\x60-]$/u;
const special = /^(?:Enter|Backspace|Delete|Insert|Space|Tab|Home|End|PageUp|PageDown|Arrow(?:Left|Right|Up|Down)|F(?:[1-9]|1[0-9]|2[0-4]))$/;
const modifierKeys = ['Meta', 'Control', 'Alt', 'Shift'];
// Some webviews and synthetic keyboard events omit the physical code or modifier-state API.
type ShortcutEvent = Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'> &
  Partial<Pick<KeyboardEvent, 'code' | 'getModifierState' | 'isComposing' | 'keyCode' | 'defaultPrevented' | 'repeat'>>;
export function shortcutKey(event: ShortcutEvent): string | null {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.getModifierState?.('AltGraph')) return null;
  let key = event.key;
  if (!key || ['Dead', 'Process', 'Unidentified', 'Escape'].includes(key)) return null;
  if (!special.test(key)) {
    if (key.length !== 1) return null;
    const code = event.code ?? '';
    if (/^Digit[0-9]$/.test(code)) key = code.slice(-1);
    else if (/^Key[A-Z]$/.test(code) && !/[a-z]/i.test(key) && (event.altKey || !/\p{Script=Latin}/u.test(key))) key = code.slice(-1);
    else {
      key = printable[key] ?? key.toUpperCase();
      if (!printableKey.test(key) && Object.hasOwn(physicalPunctuation, code)) key = physicalPunctuation[code]!;
      if (key !== 'Space' && !printableKey.test(key)) return null;
    }
  }
  return [event.metaKey && 'Meta', event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+');
}

const macKeys: Record<string, string> = { Meta: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧', Backspace: '⌫', Delete: '⌦', Enter: '↵', Tab: '⇥' };
const arrowKeys: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
export function shortcutParts(chord: string, mac = IS_MAC) {
  return chord.split('+').map((key) => arrowKeys[key] ?? (mac ? macKeys[key] : key === 'Control' ? 'Ctrl' : key === 'Meta' ? (linux ? 'Super' : 'Win') : key) ?? key);
}
export function formatShortcut(chord: string, mac = IS_MAC) {
  return shortcutParts(chord, mac).join(mac ? '' : '+');
}

export function expandedChords(id: ShortcutId, chords: string[]) {
  return isIndexShortcut(id) ? chords.flatMap((key) => Array.from({length: 9}, (_, i) => key.slice(0, -1) + (i + 1))) : chords;
}

export function bindingError(id: ShortcutId, chord: string, mac = IS_MAC) {
  const parts = chord.split('+');
  const key = parts.pop()!;
  if (parts.includes('') || modifierKeys.filter((token) => parts.includes(token)).join('+') !== parts.join('+') ||
      !(special.test(key) || printableKey.test(key))) return '无法识别这个组合键';
  if (isIndexShortcut(id) && key !== '1') return '请按修饰键和数字 1，将同时设置 1–9';
  // Text editing keys are only available to their own command in the focused control.
  if (['terminal-copy', 'terminal-paste', 'terminal-select-all', 'undo-file', 'redo-file', 'delete-file'].includes(id) &&
      defaultChords(id, mac).includes(chord)) return null;
  if (!parts.some((m) => m !== 'Shift') && !/^F\d+$/.test(key)) return '请同时按下 Ctrl、Alt 或系统修饰键';
  if (mac && parts.includes('Alt') && !parts.includes('Meta') && !parts.includes('Control') && key.length === 1 &&
    !(id === 'word-wrap' && chord === 'Alt+Z')) return '此组合键用于输入特殊字符';
  if (['A', 'C', 'X', 'V', 'Z', 'Y', 'Q'].some((k) => chord === (mac ? 'Meta+' : 'Control+') + k) ||
      chord === 'Meta+Shift+Z' || chord === 'Control+Shift+Z' || chord === 'Alt+F4' || chord === 'Alt+Tab') return '此组合键由系统或文本编辑使用';
  return null;
}

// A focused terminal, editor or file tree can use the same key for different actions.
// A workbench command overlaps every local scope and has priority over a corrupt saved binding.
export type ShortcutScope = 'editor' | 'terminal' | 'explorer';
export function shortcutScope(id: ShortcutId): ShortcutScope | undefined {
  switch (shortcuts[id].group) {
    case '编辑器': return id === 'save' ? undefined : 'editor';
    case '终端': return 'terminal';
    case '资源管理器': return 'explorer';
    default: return undefined;
  }
}

// Resolve shortcuts once per preference change, so keydown never reads storage or scans the list.
export function buildBindings(settings: KeyboardPreferences, mac = IS_MAC) {
  const owners = new Map<string, ShortcutId>();
  const local: Record<ShortcutScope, Map<string, ShortcutId>> = { editor: new Map(), terminal: new Map(), explorer: new Map() };
  const conflicts = new Set<ShortcutId>();
  const chords = {} as Record<ShortcutId, string[]>;
  const labels = {} as Record<ShortcutId, string>;
  const hints = {} as Record<ShortcutId, string>;
  const aria = {} as Record<ShortcutId, string | undefined>;
  for (const id of shortcutIds) {
    const custom = settings.overrides[id];
    const selected = custom && !shortcuts[id].fixed ? custom : defaultChords(id, mac);
    chords[id] = selected;
    const scope = shortcutScope(id);
    const map = scope ? local[scope] : owners;
    const expanded = expandedChords(id, selected);
    for (const key of expanded) {
      const owner = map.get(key);
      if (owner && owner !== id) {
        conflicts.add(id);
        conflicts.add(owner);
        if (shortcuts[owner].fixed || (!shortcuts[id].fixed && (settings.overrides[owner] || !custom))) continue;
      }
      map.set(key, id);
    }
  }
  // Keep every configured chord in the editor, but only advertise keys that dispatch to this action.
  for (const id of shortcutIds) {
    const scope = shortcutScope(id);
    const active: string[] = [];
    const names: string[] = [];
    for (const chord of chords[id]) {
      const expanded = expandedChords(id, [chord]);
      const working = expanded.filter((key) => {
        const globalOwner = owners.get(key);
        if (!scope) return globalOwner === id;
        if (globalOwner) {
          conflicts.add(globalOwner);
          conflicts.add(id);
          return false;
        }
        return local[scope].get(key) === id;
      });
      active.push(...working);
      if (isIndexShortcut(id) && working.length === expanded.length) names.push(formatShortcut(chord + '–9', mac));
      else names.push(...working.map((key) => formatShortcut(key, mac)));
    }
    labels[id] = names[0] ?? '';
    hints[id] = names.join(' / ');
    aria[id] = active.join(' ') || undefined;
  }
  return { ...settings, owners, local, chords, conflicts, labels, hints, aria };
}

export type KeyboardBindings = ReturnType<typeof buildBindings>;
export function conflictingShortcut(id: ShortcutId, key: string, bindings: KeyboardBindings) {
  const scope = shortcutScope(id);
  const globalOwner = bindings.owners.get(key);
  if (globalOwner && globalOwner !== id) return globalOwner;
  const maps = scope ? [bindings.local[scope]] : Object.values(bindings.local);
  return maps.map((map) => map.get(key)).find((owner) => owner && owner !== id);
}

const keyAliases: Record<string, string> = {
  cmd: 'meta', command: 'meta', win: 'meta', super: 'meta', '⌘': 'meta', ctrl: 'control', '⌃': 'control',
  option: 'alt', '⌥': 'alt', '⇧': 'shift', '⌫': 'backspace', '⌦': 'delete', '↵': 'enter', '⏎': 'enter',
  return: 'enter', '⇥': 'tab', '↑': 'arrowup', '↓': 'arrowdown', '←': 'arrowleft', '→': 'arrowright',
  up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright', '1–9': '1', '1-9': '1',
};
// A modifier alone filters all chords containing it. Once a key is present, require the exact set.
export function matchesShortcut(id: ShortcutId, query: string, bindings: KeyboardBindings) {
  const value = query.trim().toLowerCase();
  if (!value) return true;
  const { label, group } = shortcuts[id];
  if ((label + group).toLowerCase().includes(value) || id === value) return true;
  const tokens = value.replace(/([⌘⌃⌥⇧⌫⌦↵⏎⇥↑↓←→])/g, ' $1 ').split(/[+\s]+/).filter(Boolean)
    .map((key) => Object.hasOwn(keyAliases, key) ? keyAliases[key]! : key);
  if (!tokens.length) return false;
  const modifiersOnly = tokens.every((key) => modifierKeys.some((mod) => mod.toLowerCase() === key));
  return expandedChords(id, bindings.chords[id]).some((chord) => {
    const keys = chord.toLowerCase().split('+');
    if (modifiersOnly) return tokens.every((token) => keys.includes(token));
    if (tokens.length === 1) return keys.at(-1) === tokens[0];
    return keys.length === tokens.length && keys.every((key) => tokens.includes(key));
  });
}

export function matchesShortcutSetting(query: string, bindings: KeyboardBindings, plugins: boolean) {
  return shortcutIds.some((id) => (id !== 'open-plugins' || plugins) && matchesShortcut(id, query, bindings));
}

export function parsePreferences(raw: unknown, mac = IS_MAC): KeyboardPreferences {
  const value = raw as Partial<KeyboardPreferences> | null;
  const overrides: Overrides = {};
  for (const id of shortcutIds) {
    const keys = value?.overrides?.[id];
    if (shortcuts[id].fixed || !Array.isArray(keys) || keys.length > 8 || !keys.every((key) => typeof key === 'string' && !bindingError(id, key, mac))) continue;
    overrides[id] = [...new Set(keys)];
  }
  return { overrides, terminalFirst: value?.terminalFirst === true };
}

const preferenceKey = 'work.keyboard.v1.' + (IS_MAC ? 'mac' : 'pc');
function readPreferences() {
  try { return parsePreferences(JSON.parse(localStorage.getItem(preferenceKey) ?? 'null')); }
  catch { return parsePreferences(null); }
}
const defaults = buildBindings(parsePreferences(null), !IS_MAC);
let current = buildBindings(readPreferences());
const listeners = new Set<() => void>();
function notify(settings: KeyboardPreferences) {
  current = buildBindings(settings);
  listeners.forEach((listener) => listener());
}
function sync(event: StorageEvent) {
  if (event.key === null || event.key === preferenceKey) notify(readPreferences());
}
export function subscribeBindings(listener: () => void) {
  if (!listeners.size) window.addEventListener('storage', sync);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', sync);
  };
}
export function getBindings() { return current; }
export function savePreferences(settings: KeyboardPreferences) {
  const next = parsePreferences(settings);
  try { localStorage.setItem(preferenceKey, JSON.stringify(next)); }
  catch { return false; }
  notify(next);
  return true;
}
export function shortcutAction(event: ShortcutEvent, mac = IS_MAC, allowRepeat = false, scope?: ShortcutScope) {
  if (event.repeat && !allowRepeat) return;
  if (!(event.metaKey || event.ctrlKey || event.altKey || event.key.startsWith('F') ||
    (scope === 'explorer' && event.key === 'Delete') || (scope === 'terminal' && event.key === 'Insert'))) return;
  const key = shortcutKey(event);
  if (!key) return;
  const bindings = mac === IS_MAC ? current : defaults;
  return bindings.owners.get(key) ?? (scope && bindings.local[scope].get(key));
}
export function scopedShortcut(scope: ShortcutScope, event: ShortcutEvent, allowRepeat = false) {
  return shortcutAction(event, IS_MAC, allowRepeat, scope);
}
export function withShortcut(label: string, shortcut: string | undefined) {
  return shortcut ? label + ' (' + shortcut + ')' : label;
}

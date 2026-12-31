// Copies, external YAML and user-authored tests use the normal browser profile.
const site = 'https://demo.playwright.dev/todomvc/'
const todoIds = new Set(['todo-add', 'todo-complete', 'todo-filter'])
export function isTodoExample(row: { id: string; url: string }) {
  return todoIds.has(row.id) && row.url === site
}

// Runs before the demo's scripts in the assigned page. Only the app's list
// key is redirected. Never clear the profile, even when reusing a test tab.
function isolateTodoList(scope: string, target: string) {
  if (window.top !== window || location.origin + location.pathname !== target) return
  const store = window.localStorage
  const { getItem, setItem, removeItem } = Storage.prototype
  Storage.prototype.getItem = function (key) {
    return this === store && key === 'react-todos' ? getItem.call(sessionStorage, scope) : getItem.call(this, key)
  }
  Storage.prototype.setItem = function (key, value) {
    if (this === store && key === 'react-todos') setItem.call(sessionStorage, scope, value)
    else setItem.call(this, key, value)
  }
  Storage.prototype.removeItem = function (key) {
    if (this === store && key === 'react-todos') removeItem.call(sessionStorage, scope)
    else removeItem.call(this, key)
  }
  Object.defineProperty(window, '__midsceneTodoScope', { value: scope })
}

export function todoInitScript(scope: string) {
  return '(' + isolateTodoList.toString() + ')(' + JSON.stringify(scope) + ',' + JSON.stringify(site) + ')'
}

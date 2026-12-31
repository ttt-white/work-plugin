// Loaded before the original, self-contained Midscene report in an opaque
// iframe. The viewer needs storage for layout preferences. Keep it per viewer.
;(() => {
  for (const key of ['localStorage', 'sessionStorage']) {
    const values = new Map()
    Object.defineProperty(window, key, {
      value: {
        get length() {
          return values.size
        },
        key: (i) => [...values.keys()][i] ?? null,
        setItem: (k, v) => values.set(String(k), String(v)),
        getItem: (k) => values.get(String(k)) ?? null,
        removeItem: (k) => values.delete(String(k)),
        clear: () => values.clear(),
      },
    })
  }
  // Some WebKit builds forbid even fragment-only history updates on opaque origins.
  const replace = history.replaceState.bind(history)
  history.replaceState = (state, title, url) => {
    try {
      replace(state, title, url)
    } catch {
      replace(state, title)
    }
  }
  const options = new URLSearchParams(location.search)
  function applyTheme(theme) {
    if (theme !== 'dark' && theme !== 'light') return
    const app = document.querySelector('.page-container')
    if (app && app.dataset.theme !== theme) app.querySelector('.theme-toggle-button')?.click()
  }
  window.addEventListener('message', (event) => {
    if (event.source === parent && event.data?.type === 'midscene:theme') applyTheme(event.data.theme)
  })
  const selected = Number(location.pathname.split('/').at(-1))
  const translations = {
    'Open in Playground': '在调试面板中打开',
    Information: '详细信息',
    Param: '参数',
    Meta: '元数据',
    type: '类型',
    status: '状态',
    start: '开始时间',
    end: '结束时间',
    finished: '已完成',
    failed: '失败',
    locate: '定位信息',
    'timing detail': '耗时明细',
    'total time': '总耗时',
    'unknown-timing': '截图时间',
    'UI Context': '页面状态',
    'captured at': '截取时间',
    'after-calling': '操作后',
    'before-calling': '操作前',
    'Element:': '元素区域',
    Report: '测试报告',
    Steps: '步骤',
    Player: '播放器',
    Record: '回放',
    Total: '总计',
    Passed: '通过',
    Failed: '失败',
    Other: '其他',
    All: '全部',
    Skipped: '跳过',
    'Switch: Command + Up / Down': '切换步骤 ⌘ ↑ / ↓',
    'Toggle theme': '切换主题',
    'Human View': '步骤视图',
    'Markdown View': 'Markdown 视图',
    'Replay all tasks': '回放全部操作',
    'Report view': '报告视图',
    'Resize report sidebar': '拖动调整侧栏',
    Execution: '执行步骤',
    'Model Call Details': '模型调用详情',
    Type: '类型',
    Time: '耗时',
    Elapsed: '总耗时',
    Model: '模型耗时',
    Tokens: '词元',
    Act: '操作',
    Action: '操作',
    Tap: '点击',
    Click: '点击',
    DoubleClick: '双击',
    RightClick: '右键点击',
    Hover: '悬停',
    Input: '输入',
    ClearInput: '清空输入',
    KeyboardPress: '按键',
    Scroll: '滚动',
    Sleep: '等待',
    WaitFor: '等待条件',
    Assert: '断言',
    Locate: '定位',
    Plan: '规划',
    Query: '查询',
    Navigate: '打开页面',
    DragAndDrop: '拖放',
    Log: '日志',
    'Focus on cursor': '聚焦指针',
    Subtitle: '字幕',
    'Playback speed': '播放速度',
    'Select a case': '选择用例',
    'Filter test cases by status': '筛选用例状态',
    'Search by name': '搜索用例名称',
    'No replay available': '暂无回放',
    'Preparing screenshots...': '正在准备截图…',
    'No UI context available': '暂无页面信息',
    'How to insert a custom log entry ?': '如何插入自定义日志？',
    'Learn more': '了解更多',
    'Step information': '步骤信息',
    'Execution steps': '执行步骤',
    'Execution view': '执行视图',
    'Screenshot timeline': '截图时间轴',
    Visual: '可视化',
    'Open step': '打开步骤',
    Screenshot: '截图',
    Screenshots: '截图',
    'JSON View': 'JSON 视图',
    'Model Call': '模型调用',
    Result: '结果',
    Parameters: '参数',
    Details: '详情',
    Detail: '详情',
    Timing: '计时',
    Duration: '耗时',
    Status: '状态',
    Prompt: '提示词',
    Response: '响应',
    Output: '输出',
    Reason: '原因',
    Error: '错误',
    Description: '描述',
    'Copy failed': '复制失败',
    Copy: '复制',
    Copied: '已复制',
    Download: '下载',
    Export: '导出',
    Play: '播放',
    Pause: '暂停',
    Replay: '重播',
    Fullscreen: '全屏',
    Settings: '设置',
    'Previous step': '上一步',
    'Next step': '下一步',
    'Keyboard shortcuts': '快捷键',
    'Go back': '返回',
    Close: '关闭',
  }
  function translate(node) {
    const parent = node.parentElement
    if (!parent || parent.closest('script,style,textarea,pre,code,.markdown-body,.option-content,.header-content')) return
    const value = node.nodeValue.trim()
    if (!value || value.length > 1024) return
    const limit = value.match(/Task stopped: the planning cycle limit \((\d+)\) has been reached/i)
    if (limit) {
      node.nodeValue = '操作已停止，重新规划达到 ' + limit[1] + ' 轮上限。请检查是否重复操作同一控件。'
      return
    }
    const stamp = value.match(/^(UI Context|after-calling|before-calling|unknown-timing) \/ captured at (.*)$/)
    if (stamp) {
      node.nodeValue = translations[stamp[1]] + ' · ' + stamp[2]
      return
    }
    if (parent.matches('.player-subtitle-text') && !/[\u4e00-\u9fff]/.test(value)) {
      const action = document.querySelector('.task-row.playing .title')?.textContent
      const instruction = action
        ?.split(/\s+[-·]\s+/)
        .slice(1)
        .join(' ')
      if (instruction && /[\u4e00-\u9fff]/.test(instruction)) {
        node.nodeValue = instruction
        return
      }
    }
    const prefix = value.match(
      /^(Act|Plan|Assert|Tap|Locate|Input|WaitFor|Query|KeyboardPress|Action|Log|Screenshot|Sleep|Scroll|DoubleClick|Hover)\s+-\s+/,
    )
    const translated = prefix
      ? translations[prefix[1]] + ' · ' + value.slice(prefix[0].length)
      : Object.hasOwn(translations, value)
        ? translations[value]
        : null
    if (translated) node.nodeValue = node.nodeValue.replace(value, () => translated)
  }
  const attrs = ['aria-label', 'title', 'placeholder']
  function localize(element) {
    for (const attr of attrs) {
      const value = element.getAttribute(attr)
      if (value && Object.hasOwn(translations, value)) element.setAttribute(attr, translations[value])
    }
  }
  function visit(root) {
    if (root.nodeType === Node.TEXT_NODE) {
      translate(root)
      return
    }
    if (root.nodeType !== Node.ELEMENT_NODE) return
    localize(root)
    root.querySelectorAll('[aria-label],[title],[placeholder]').forEach(localize)
    const tree = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    while (tree.nextNode()) translate(tree.currentNode)
  }
  function initialize() {
    // runYaml adds a second runner overview to the same report. Prefer the
    // original Playwright timeline when both official views are available.
    if (document.querySelector('script[type="midscene_web_dump"]')) {
      document.querySelectorAll('script[type="midscene_test_run_dump"]').forEach((el) => (el.type = 'workbench-run-summary'))
    }
    document.documentElement.lang = 'zh-CN'
    let lastIndex = -1
    let initialized = false
    function reportSelectedCase() {
      if (!initialized) return
      const title = document.querySelector('.selector-header')?.textContent.trim() ?? ''
      const match = title.match(/^(\d+)\s*·/)
      if (!match) return
      const index = Number(match[1]) - 1
      if (index !== lastIndex && index >= 0) {
        lastIndex = index
        parent.postMessage({ type: 'midscene:case', index }, '*')
      }
    }
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'characterData') translate(record.target)
        else if (record.type === 'attributes') localize(record.target)
        else record.addedNodes.forEach(visit)
      }
      if (records.some((r) => r.target.parentElement?.closest('.selector-header,.modern-playwright-selector')))
        reportSelectedCase()
    })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributeFilter: attrs })
    visit(document.body)
    const available = [...document.querySelectorAll('script[type="midscene_web_dump"]')].map(
      (node) => parseInt(node.getAttribute('playwright_test_title') ?? '', 10) - 1,
    )
    const target = selected >= 0 ? selected : Math.min(...available.filter(Number.isInteger))
    let attempts = 0,
      opened = false,
      chosen = false
    const setup = () => {
      const app = document.querySelector('.page-container')
      const selector = app?.querySelector('.selector-header')
      const retry = () => {
        attempts++
        requestAnimationFrame(setup)
      }
      if (!app) {
        if (attempts < 240) retry()
        return
      }
      // The React shell mounts before its asynchronous case list. A merged
      // report comes in worker completion order, not the original case order.
      if (available.length > 1 && available.includes(target) && attempts < 180) {
        if (!selector || !selector.textContent.trim()) return retry()
        const matches = (el) => el.textContent.trim().startsWith(String(target + 1) + ' ·')
        if (!matches(selector)) {
          if (!opened) {
            selector.click()
            opened = true
          } else if (!chosen) {
            const choice = [...document.querySelectorAll('.option-item')].find(matches)
            if (choice) {
              choice.click()
              chosen = true
            }
          }
          return retry()
        }
      }
      applyTheme(options.get('theme'))
      if (innerWidth <= 720) app.querySelector('.mobile-report-tabs button:last-child')?.click()
      initialized = true
      reportSelectedCase()
      parent.postMessage('midscene:ready', '*')
    }
    requestAnimationFrame(setup)
  }
  window.addEventListener('DOMContentLoaded', initialize, { once: true })
  window.addEventListener('keydown', (event) => {
    if (
      event.key === 'Escape' &&
      !document.fullscreenElement &&
      !document.querySelector('.modern-playwright-selector.expanded,.ant-modal-wrap,.ant-dropdown:not(.ant-dropdown-hidden)')
    )
      parent.postMessage('midscene:close', '*')
  })
})()

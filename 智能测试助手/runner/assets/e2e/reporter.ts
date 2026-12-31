import type { Reporter, TestCase, TestError, TestResult, TestStep } from '@playwright/test/reporter'
import { readFileSync, renameSync, writeSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { stripVTControlCharacters } from 'node:util'
import { explainFailure, failureKind, type Phase } from './failures'

const inputs: { mode: string }[] = JSON.parse(readFileSync(join(process.env.WB_DIR!, 'input.json'), 'utf8'))
function describeFailure(error?: TestError, phase: Phase = 'unknown') {
  const message = explainFailure(stripVTControlCharacters(error?.message ?? error?.value ?? ''))
  if (message.includes("Executable doesn't exist")) return '[RUNTIME_MISSING] 请在运行环境中安装匹配的 Chromium 和录屏组件'
  if (message.includes('net::ERR_')) return '页面加载失败，' + message.match(/net::ERR_[A-Z0-9_]+/)?.[0]
  if (message.includes('页面返回 HTTP')) return message.slice(0, 150)
  const timeout = message.match(/Test timeout of (\d+)ms/)
  if (timeout) return '用例超时，已达到 ' + Number(timeout[1]) / 1000 + ' 秒限制'
  if (failureKind(phase, message) === '模型' && /\b(401|403)\b/.test(message)) return '模型鉴权失败，请检查 API 密钥和权限'
  if (failureKind(phase, message) === '模型' && /\b429\b/.test(message)) return '模型请求受到限制，请检查额度或稍后重试'
  const key = process.env.MIDSCENE_MODEL_API_KEY
  const clean = key ? message.replaceAll(key, '[已隐藏]') : message
  return (
    clean
      .replace(/(Bearer\s+|sk-)[a-zA-Z0-9._-]+/gi, '[已隐藏]')
      .split('\n')
      .filter(Boolean)
      .slice(0, 3)
      .join(' ')
      .slice(0, 500) || '测试失败，请查看报告'
  )
}

// Windows GUI processes have no fd 3 or console signals. Keep ordinary
// stdout/stderr isolated, and let Go acknowledge consumption of the final
// event by closing this pipe before Playwright exits.
const report = process.env.WB_REPORT_PIPE ? connect(process.env.WB_REPORT_PIPE) : undefined
if (report) {
  const control = createInterface({ input: report })
  const stop = () => {
    process.emit('SIGINT', 'SIGINT')
  }
  control.on('line', (line) => {
    if (line === 'stop') stop()
  })
  control.on('error', stop)
  report.on('error', () => report.destroy())
}

function send(type: string, test?: TestCase, extra: Record<string, unknown> = {}) {
  const index = Number(test?.title.split(' · ')[0] ?? 1) - 1
  const line = JSON.stringify({ type, index, ...extra }) + '\n'
  if (report) report.write(line)
  else writeSync(3, line)
}

function operation(title: string) {
  const names: Record<string, string> = {
    Fill: '填写输入框',
    Press: '按键',
    Click: '点击',
    'Mouse wheel': '滚动',
    Wheel: '滚动',
    'Scroll into view if needed': '滚动到目标',
    Hover: '悬停',
    Check: '勾选',
    Uncheck: '取消勾选',
    'Select option': '选择下拉选项',
    Screenshot: '保存截图',
    Evaluate: '执行页面脚本',
    'Wait for timeout': '等待',
    Type: '输入文字',
    'Go to': '打开网页',
  }
  const assertion = title.match(/^Expect "(not )?(\w+)"/)
  if (assertion) {
    const labels: Record<string, string> = {
      toBeChecked: '选中状态',
      toBeVisible: '可见性',
      toHaveText: '文本',
      toContainText: '包含文本',
      toHaveClass: '样式类',
      toHaveCSS: '样式属性',
      toHaveCount: '元素数量',
      toBeNull: '空值',
      toHaveValue: '控件值',
      toHaveURL: '页面网址',
      toHaveTitle: '页面标题',
    }
    return '验证 · ' + (assertion[1] ? '非' : '') + (labels[assertion[2]] ?? assertion[2])
  }
  return names[title.split(' "')[0]] ?? title.replace(/".*?"/g, '…')
}

function phaseOf(step: TestStep, mode: string): Phase {
  if (mode === 'yaml' && step.title.startsWith('YAML · ')) {
    if (step.title.endsWith(' · javascript')) return 'script'
    if (step.title.endsWith(' · aiAssert')) return 'ai-assertion'
    if (step.title.endsWith(' · sleep')) return 'browser'
  }
  if (step.category === 'expect') return 'assertion'
  if (step.category === 'pw:api' || /^(?:菜单滚动|滚动|自动定位) · /.test(step.title)) return 'browser'
  if (step.title.startsWith('网站登录 · ')) return 'login'
  if (/^(使用独立待办列表打开 |打开 )/.test(step.title)) return 'navigation'
  if (mode === 'script') return 'script'
  if (step.title.startsWith('验证 · ')) return 'ai-assertion'
  return mode === 'ai' || mode === 'yaml' ? 'ai' : 'unknown'
}

type VisibleStep = { index: number; phase: Phase; step: TestStep }
export default class WorkbenchReporter implements Reporter {
  private readonly stepNumbers = new WeakMap<TestResult, number>()
  private readonly visible = new WeakMap<TestStep, VisibleStep>()
  private readonly failures = new WeakMap<TestResult, VisibleStep[]>()
  private emitStep(test: TestCase, result: TestResult, text: string, step?: TestStep) {
    const index = (this.stepNumbers.get(result) ?? 0) + 1
    this.stepNumbers.set(result, index)
    if (step) {
      const mode = inputs[Number(test.title.split(' · ')[0]) - 1]?.mode ?? ''
      this.visible.set(step, { index, phase: phaseOf(step, mode), step })
    }
    send('step', test, { text, at: step?.startTime.getTime() ?? Date.now(), status: step ? 'running' : 'passed' })
  }
  // If the owning service dies, stop the runner as well as its workers. Never
  // retry a case whose last action may already have reached the site.
  onBegin() {
    const owner = Number(process.env.WB_OWNER_PID)
    if (!owner || report) return
    const timer = setInterval(() => {
      if (process.ppid === owner) return
      clearInterval(timer)
      process.kill(process.pid, 'SIGINT')
    }, 800)
    timer.unref()
  }
  async onExit() {
    if (!report || report.destroyed) return
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => report.destroy(), 5000)
      report.once('close', () => {
        clearTimeout(timeout)
        resolve()
      })
      send('finish')
    })
  }
  onTestBegin(test: TestCase, result: TestResult) {
    const egoSpace = process.env.WB_BROWSER === 'ego' ? result.parallelIndex + 1 : undefined

    if (process.env.WB_HEADLESS !== 'true')
      this.emitStep(
        test,
        result,
        egoSpace
          ? 'ego lite · 空间 ' + egoSpace
          : process.env.WB_BROWSER === 'chrome'
            ? '可视化 · Chrome 稳定版 · 临时配置'
            : process.env.WB_BROWSER === 'msedge'
              ? '可视化 · Microsoft Edge · 临时配置'
              : '可视化 · ' + (test.parent.project()?.name || 'Chromium') + ' · 临时配置',
      )
  }
  onStepBegin(test: TestCase, result: TestResult, step: TestStep) {
    if (step.title === 'workbench:flush-scroll') return
    if (step.parent && !/^(?:原生下拉选择|AI 重新规划|菜单滚动|滚动|自动定位) · /.test(step.title)) return
    const index = Number(test.title.split(' · ')[0]) - 1
    if (step.category === 'test.step') this.emitStep(test, result, step.title, step)
    else if (inputs[index]?.mode === 'script' && ['pw:api', 'expect'].includes(step.category))
      this.emitStep(test, result, operation(step.title), step)
  }
  onStepEnd(test: TestCase, result: TestResult, step: TestStep) {
    const visible = this.visible.get(step)
    if (!visible) return
    if (step.error) {
      const errors = this.failures.get(result) ?? []
      errors.push(visible)
      this.failures.set(result, errors)
    }
    send('stepEnd', test, {
      step: visible.index,
      status: step.error ? 'failed' : 'passed',
      duration: step.duration,
      text: step.error ? describeFailure(step.error, visible.phase) : '',
    })
  }
  onTestEnd(test: TestCase, result: TestResult) {
    // Playwright finalizes attachments during fixture teardown, including failures.
    const recording = result.attachments.find((item) => item.name === 'video' && item.path)?.path
    if (recording) {
      const index = Number(test.title.split(' · ')[0]) - 1
      try {
        renameSync(recording, join(process.env.WB_DIR!, `case-${index}.webm`))
      } catch {
        this.emitStep(test, result, '录屏保存失败')
      }
    }
    const status =
      result.status === 'passed' ? 'passed' : ['interrupted', 'skipped'].includes(result.status) ? 'canceled' : 'failed'
    const videoStarted = Number(result.annotations.find((a) => a.type === 'workbench:video-start')?.description) || 0
    // Only link a step whose error reached the test result. A caught exception,
    // screenshot in finally or unrelated cleanup must not become the failure.
    const raw = result.error?.message ?? result.error?.value ?? ''
    const matches = (this.failures.get(result) ?? []).filter(({ step }) => {
      const message = step.error?.message ?? step.error?.value
      return message && (message === raw || raw.endsWith(message) || (message.endsWith(raw) && !!raw))
    })
    const failed = status === 'failed' && matches.length === 1 ? matches[0] : undefined
    const phase = failed?.phase ?? 'unknown'
    const evidence = result.annotations.find((a) => a.type === 'workbench:evidence')?.description
    const snapshot = result.annotations.find((a) => a.type === 'workbench:snapshot')?.description
    send('end', test, {
      evidence: evidence ? JSON.parse(evidence) : undefined,
      snapshot: snapshot ? JSON.parse(snapshot) : undefined,
      step: failed?.index,
      failureKind:
        status === 'failed'
          ? (['可访问性', '网络模拟', '视觉回归'].find((k) => raw.includes(k + ' · ')) ?? failureKind(phase, raw))
          : '',
      replans: result.annotations.filter((a) => a.type === 'workbench:replan').length,
      status,
      duration: result.duration,
      videoStarted,
      text: status === 'failed' ? describeFailure(result.error, phase) : '',
    })
  }
  onError(error: TestError) {
    send('error', undefined, { text: describeFailure(error) })
  }
}

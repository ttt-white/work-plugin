import { unescapeContent } from '@midscene/core/dump'
import { readReportDumpScripts } from '@midscene/core/report'
import { existsSync, readFileSync } from 'node:fs'
import { buildDraft, instructionOf, labels, latestExecutions, readTarget, text } from './draft.ts'
import { scrollPosition } from './scroll.ts'
import { dirname, join } from 'node:path'

// Read data tags with Midscene's parser, never load the HTML viewer. Do not
// forward raw model messages, model reasoning, DOM snapshots or HTML to MyGo.
const file = process.argv[2]
const frames = []
const scripts = {}
const groups = new Map()
const integer = (n) => (Number.isSafeInteger(n) && n > 0 ? n : 0)
// A merged HTML can contain separate snapshots of one case, with repeated
// execution IDs. Discard malformed groups without losing their neighbours.
for (const { openTag, content } of readReportDumpScripts(file)) {
  try {
    const dump = JSON.parse(unescapeContent(content))
    const title =
      openTag.match(/playwright_test_title=["'](\d+)/)?.[1] ??
      text(dump.groupName).match(/^(?:用例[ _]*\d+__)?(\d+)(?:[ _·]|$)/)?.[1]
    const index = Number(title) - 1
    if (!Number.isSafeInteger(index) || index < 0 || !Array.isArray(dump.executions)) continue
    if (!groups.has(index)) groups.set(index, [])
    for (const ex of dump.executions) if (Array.isArray(ex?.tasks)) groups.get(index).push(ex)
  } catch {
    /* Interrupted report writer. */
  }
}
for (const [index, group] of groups) {
  const executions = latestExecutions(group)
  const eventsPath = join(dirname(file), 'targets-' + index + '.json')
  let events = []
  try {
    if (existsSync(eventsPath)) {
      for (const event of JSON.parse(readFileSync(eventsPath, 'utf8')).slice(0, 2000)) {
        if (!Number.isSafeInteger(event?.at)) continue
        const row = event.kind === 'scroll' ? scrollPosition(event, !!event.frame) : readTarget(event, event.at)
        if (row) events.push({ ...row, at: event.at, settle: event.settle === true, truncated: event.truncated === true })
      }
    }
  } catch {
    /* A damaged optional target log must not hide the SDK actions. */
  }
  for (const ex of executions) {
    const instruction = instructionOf(ex.name)
    for (const task of ex.tasks) {
      if (typeof task?.type !== 'string') continue
      const kind = text(task.subType)
      const p = task.param ?? {},
        timing = task.timing ?? {},
        ui = task.uiContext ?? {}
      const success = task.status === 'finished' && !(kind === 'Assert' && task.output === false)
      const point = p.locate?.center ?? task.output?.element?.center
      const relative = (i, size) =>
        Number.isFinite(point?.[i]) && Number.isFinite(size) && size > 0
          ? Math.min(100, Math.max(0, (point[i] / size) * 100))
          : -1
      const screenshot =
        (Array.isArray(task.recorder) && task.recorder.findLast((entry) => entry?.screenshot?.id)?.screenshot) || ui.screenshot
      let title =
        task.type === 'Log' && instruction.startsWith('原生下拉选择 · ')
          ? '选择下拉选项'
          : Object.hasOwn(labels, kind)
            ? labels[kind]
            : task.type === 'Action Space'
              ? '执行操作'
              : '分析页面'
      let detail = ''
      if (kind === 'Plan' && task.output?.actions?.length === 0 && success) {
        title = '步骤完成'
        const output = text(task.output.output)
        if (/[\u4e00-\u9fff]/.test(output)) detail = output
      }
      if (kind === 'KeyboardPress') detail = text(p.keyName) === 'Enter' ? '回车键' : text(p.keyName)
      if (kind === 'Assert') detail = success ? '实际结果符合预期' : '未通过预期结果验证'
      if (kind === 'Scroll') {
        const directions = {
          down: '向下',
          up: '向上',
          left: '向左',
          right: '向右',
          scrollToTop: '到顶部',
          scrollToBottom: '到底部',
          scrollToLeft: '到最左侧',
          scrollToRight: '到最右侧',
        }
        detail =
          (text(directions[text(p.scrollType)]) || text(directions[text(p.direction)]) || '向下') +
          (Number.isFinite(p.distance) ? ' ' + p.distance + ' px' : '')
      }
      if (kind === 'Input') detail = '已向目标输入框填写内容'
      frames.push({
        index,
        title,
        instruction,
        detail,
        at: integer(timing.start),
        duration: Number.isFinite(timing.cost) ? integer(Math.round(timing.cost)) : 0,
        tokens: integer(task.usage?.total_tokens),
        status: success ? 'passed' : 'failed',
        image: text(screenshot?.id),
        x: relative(0, ui.shotSize?.width),
        y: relative(1, ui.shotSize?.height),
      })
    }
  }
  try {
    const script = buildDraft(executions, events)
    if (script) scripts[index] = script
  } catch {
    /* Keep other cases and the timeline readable. */
  }
}
process.stdout.write(JSON.stringify({ frames, scripts }))

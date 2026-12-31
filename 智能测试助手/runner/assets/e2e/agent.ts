import type { Agent, AiActProgressData } from '@midscene/core'
import { test } from '@playwright/test'
import { revealRequest, type RevealRequest } from './menu-visibility'
import { useNativeSelect, type NativeChoice, type SelectRequest } from './native-select'

// Only forward numeric counters and fixed messages. The SDK events may also
// contain screenshots, model output, action arguments or private page data.
export function configureAgent(
  agent: Agent,
  select: (request: SelectRequest) => Promise<NativeChoice | null>,
  reveal: (request: RevealRequest) => Promise<boolean>,
) {
  agent.setAIContext(
    'act',
    '目标不在当前视口时，先在目标所在的列表、弹窗、表格或页面内分段滚动查看，必要时横向滚动。每次滚动后核对新画面，看到目标再操作。画面没有变化时请检查滚动区域或方向，不重复提交。',
  )
  agent.addProgressListener(async ({ scope, phase, data }) => {
    if (scope !== 'aiAct' || phase !== 'plan_thinking') return
    const { planIndex, planLimit } = data as AiActProgressData
    if (!planIndex || !planLimit) return
    const count = planIndex - 1
    if (count > 0) test.info().annotations.push({ type: 'workbench:replan' })
    if (count > 0 && (count % 5 === 0 || count === planLimit)) {
      const progress = Number.isFinite(planLimit)
        ? count + '/' + planLimit + ' 轮' + (count === planLimit ? '，本次仍未完成将停止该步骤' : '')
        : '第 ' + count + ' 轮'
      await test.step('AI 重新规划 · ' + progress, async () => {})
    }
  })
  useNativeSelect(agent, async (request) => {
    const option = await select(request)
    if (option) await test.step('原生下拉选择 · 已核对选项「' + option.label + '」', async () => {})
    return option
  })
  // Wrap only this case's agent, so aiAct / aiAssert in YAML take the same
  // path, with no splitting, retrying or changing the original instruction.
  const expose = async (prompt: string, assertion = false) => {
    const request = revealRequest(prompt, assertion)
    if (request && (await reveal(request))) {
      const title = request.menu ? '菜单滚动 · 已定位目标项' : '自动定位 · 已滚动到目标'
      await test.step(title, async () => {})
    }
  }
  const act = agent.act.bind(agent),
    assert = agent.assert.bind(agent),
    invoke = agent.callActionInActionSpace.bind(agent)
  agent.act = async (prompt, opts) => {
    opts?.abortSignal?.throwIfAborted()
    if (typeof prompt === 'string') await expose(prompt)
    opts?.abortSignal?.throwIfAborted()
    return act(prompt, opts)
  }
  agent.assert = async (prompt, msg, opts) => {
    if (typeof prompt === 'string') await expose(prompt, true)
    return assert(prompt, msg, opts)
  }
  // Explicit YAML actions go straight to the action space. A previously
  // resolved coordinate, XPath or snapshot must never be moved underneath it.
  agent.callActionInActionSpace = async (type, opts, signal) => {
    signal?.throwIfAborted()
    const locate = (opts as { locate?: { prompt?: unknown; xpath?: string; center?: unknown; uiContext?: unknown } } | undefined)
      ?.locate
    if (typeof locate?.prompt === 'string' && !locate.center && !locate.xpath && !locate.uiContext) {
      if (['Input', 'ClearInput'].includes(type)) await expose('在「' + locate.prompt + '」中填写内容')
      else if (['Tap', 'DoubleClick', 'RightClick', 'MiddleClick', 'LongPress', 'Hover'].includes(type))
        await expose('点击「' + locate.prompt + '」')
    }
    signal?.throwIfAborted()
    return invoke(type, opts, signal)
  }
}

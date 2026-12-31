// Also normalize failures saved by earlier workbench versions, without
// rewriting the user's original report or local history.
export function explainFailure(message: string) {
  const limit = message.match(/planning cycle limit \((\d+)\)/i)
  if (limit) return '当前操作已达到 ' + limit[1] + ' 轮重新规划上限。请查看回放，确认是否需要拆分步骤或调整上限。'
  if (/Invalid parameters for action KeyboardPress/i.test(message))
    return '模型返回的按键指令缺少有效键名，请明确写出按键，或使用脚本操作。'
  return message
}

export type Phase = 'unknown' | 'navigation' | 'login' | 'assertion' | 'ai-assertion' | 'script' | 'browser' | 'ai'
// A business value (or a web API response) can be 401, 403 or 429 too.
// Numeric codes alone carry no information about the component that failed.
export function failureKind(phase: Phase, message: string) {
  if (phase === 'login') return '登录'
  if (phase === 'assertion') return '断言'
  if (phase === 'navigation' || /net::ERR_|页面返回 HTTP|page\.goto:/i.test(message)) return '页面加载'
  if (phase === 'ai' || phase === 'ai-assertion') {
    if (/planning cycle limit|规划上限|重新规划上限/i.test(message)) return '规划上限'
    if (
      /\b(?:openai(?:error)?|api key|ratelimiterror|authenticationerror|permissiondeniederror|model (?:request|response|provider|configuration|not found))\b|模型请求|模型鉴权|(?:^|Error:\s*)(?:401|403|429)\b/i.test(
        message,
      )
    )
      return '模型'
    if (phase === 'ai-assertion') return '断言'
  }
  if (/expect\(|assertionerror|expected:|断言/i.test(message)) return '断言'
  if (/locator\.|strict mode|找不到元素|element not found/i.test(message)) return '定位'
  if (/timeout|timed out|超时/i.test(message)) return '超时'
  if (phase === 'script' || /syntaxerror|typeerror|referenceerror/i.test(message)) return '脚本'
  return ''
}

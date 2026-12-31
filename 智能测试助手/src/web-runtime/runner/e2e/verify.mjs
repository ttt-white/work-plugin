import { runConnectivityTest } from '@midscene/core'
import { globalModelConfigManager as manager } from '@midscene/shared/env'

const result = await runConnectivityTest({
 defaultModelConfig: manager.getModelConfig('default'),
 planningModelConfig: manager.getModelConfig('planning'),
 insightModelConfig: manager.getModelConfig('insight'),
 locateModelConfig: manager.getModelConfig('locate'),
})
// Never forward provider payloads or the raw SDK exception to the WebView.
function explain(message) {
 const status = message.match(/\b(4\d\d|5\d\d)\b/)?.[1]
 if (status) return `HTTP ${status}，请检查密钥、权限和模型支持情况`
 if (/timeout|timed out/i.test(message)) return '请求超时'
 if (/connection|network|fetch failed/i.test(message)) return '连接失败，请检查接口地址和网络'
 return '模型响应未通过 Midscene 校验'
}
const checks = ['text', 'vision', 'aiLocate'].map(name => {
 const parts = result.checks.filter(check => check.name===name)
 const error = parts.find(check => !check.passed)
 return {name, passed: parts.length>0 && !error, message: error ? explain(error.message) : '', duration: Math.max(0,...parts.map(c=>c.durationMs))}
})
process.stdout.write(JSON.stringify(checks))

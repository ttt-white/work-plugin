import type { JSONValue, PanelAPI } from '../../src/sdk.ts'

const limit = 16 * 1024 * 1024
const small = 96 * 1024
const step = 84 * 1024
const eligible = new Set([
  'api.export',
  'api.document',
  'api.import',
  'api.debug',
  'api.saveFlow',
  'assets.save',
  'assets.dataset',
  'assets.import',
  'assets.shared',
  'assets.suite',
  'runs.preview',
])

// Work accepts 128 KiB per frame call (including the encoded payload and keys).
// Each chunk goes to a short-lived, method-bound host buffer. The final action
// is still a regular request, subject to the usual permission and review.
export async function sendToHost(
  api: PanelAPI,
  operation: string,
  input: JSONValue | undefined,
  current: () => boolean,
  pace: () => Promise<void>,
) {
  const method = 'testing.' + operation
  async function send(name: string, data?: JSONValue) {
    if (!current() || !api.host.has(name)) throw Error('可用接口已变化，请重新核对')
    await pace()
    if (!current() || !api.host.has(name)) throw Error('页面或授权已变化，请重新核对')
    return api.host.call(name, data)
  }
  if (!eligible.has(operation) || !input) return send(method, input)
  const raw = new TextEncoder().encode(JSON.stringify(input))
  if (raw.length <= small) return send(method, input)
  if (raw.length > limit) throw Error('请求展开后超过 16 MiB，请减少本次选择后重试')
  if (!api.host.has('testing.payload.append') || !api.host.has('testing.payload.drop'))
    throw Error('Work 暂不支持分块传输，请缩小内容或更新宿主。')
  let id = ''
  try {
    for (let offset = 0; offset < raw.length; offset += step) {
      const bytes = raw.subarray(offset, offset + step)
      let encoded = ''
      for (let pos = 0; pos < bytes.length; pos += 8192) encoded += String.fromCharCode(...bytes.subarray(pos, pos + 8192))
      const response = (await send('testing.payload.append', {
        id,
        method,
        offset,
        total: raw.length,
        chunk: btoa(encoded),
      })) as { id?: string }
      if (!response?.id || (id && response.id !== id)) throw Error('分块传输失败，请重新预览')
      id = response.id
    }
    const result = await send(method, { payloadId: id })
    id = ''
    return result
  } finally {
    if (id && current()) await send('testing.payload.drop', { id }).catch(() => {})
  }
}
// Leave space for visibility, page state and other host events as well as
// interactive actions. A large report must not exhaust the frame's request quota.
export function hostPacer() {
  const times: number[] = []
  return async () => {
    for (;;) {
      const now = performance.now()
      while (times.length && now - times[0]! >= 10100) times.shift()
      if (times.length < 145) {
        times.push(now)
        return
      }
      await new Promise((resolve) => setTimeout(resolve, Math.max(1, 10100 - (now - times[0]!))))
    }
  }
}

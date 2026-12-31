import { parse } from 'dotenv'
import { existsSync, readFileSync } from 'node:fs'

// Never populate process.env from these files. In particular, a provider
// chosen in the desktop app must not inherit other model credentials.
export function settings() {
  const read = (path: string) => (existsSync(path) ? parse(readFileSync(path)) : {})
  return { ...read('.env'), ...read('.env.local'), ...process.env } as NodeJS.ProcessEnv
}

export function planningLimit() {
  if (!process.env.MIDSCENE_MODEL_NAME) return undefined
  const value = settings().MIDSCENE_REPLANNING_CYCLE_LIMIT?.trim()
  if (!value) return undefined
  if (value === 'unlimited') return Number.POSITIVE_INFINITY
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw Error('MIDSCENE_REPLANNING_CYCLE_LIMIT 应为正整数或 unlimited，留空使用模型默认上限')
  return Number(value)
}

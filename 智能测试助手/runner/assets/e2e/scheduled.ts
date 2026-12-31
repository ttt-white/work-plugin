import { test as playwright } from '@playwright/test'
import { createConnection } from 'node:net'

// Automatic test fixtures run before page/context setup. A separate timeout
// slot keeps queue time out of Playwright's 180 second test budget.
export const test = playwright.extend<{ workbenchSlot: void }>({
  workbenchSlot: [
    // Playwright requires destructuring and no fixtures should start before the permit.
    // oxlint-disable-next-line no-empty-pattern
    async ({}, use, info) => {
      const path = process.env.WB_SLOTS
      if (!path) throw Error('请从工作台提交测试任务')
      await new Promise<void>((resolve, reject) => {
        const socket = createConnection(path)
        socket.on('connect', () => {
          socket.write(JSON.stringify({ index: Number(info.title.split(' · ')[0]) - 1, worker: info.parallelIndex + 1 }) + '\n')
        })
        let reply = ''
        socket.on('data', (chunk) => {
          reply += chunk
        })
        socket.once('error', () => reject(Error('调度服务已断开')))
        socket.once('close', () => (reply.trim() === 'go' ? resolve() : reject(Error('任务已停止'))))
      })
      await use()
    },
    { auto: true, timeout: 0 },
  ],
})

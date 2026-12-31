import type { InputPrimitives, PointerPoint, Size } from '@midscene/core/device'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer, type Socket } from 'node:net'
import { createInterface } from 'node:readline'
import { recordEgoVideo } from './ego-video'
import { planningLimit } from './settings'

// One private IPC endpoint per running case. A single native CLI round keeps
// the Page reference and recorder alive until the case finishes. The asset
// paths, including the script, are passed via stdin, never command arguments.
export async function connectEgo(slot: number, base: string, onScroll?: (title: string) => void) {
  const cli = process.env.WB_EGO_CLI!
  const spaces: { id: number; name: string }[] = JSON.parse(process.env.WB_EGO_SPACES ?? '[]')
  const space = spaces[slot]
  if (!space) throw Error('没有为本用例分配 ego lite 测试空间，请重启工作台后重试')
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:MIDSCENE_|OPENAI_|WB_)/i.test(key)))
  const folder = process.platform === 'win32' ? undefined : mkdtempSync('/tmp/midscene-ego-')
  const path = folder ? folder + '/page.sock' : String.raw`\\.\pipe\midscene-ego-` + randomUUID()
  const server = createServer()
  const accepted = new Promise<Socket>((resolve, reject) => {
    server.once('error', reject)
    server.once('connection', resolve)
  })
  server.listen(path)
  const runtime = new URL('./ego-runtime.mjs', import.meta.url).href
  const child = spawn(cli, ['nodejs'], { env, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
  const done = new Promise<void>((resolve) => {
    child.once('error', () => resolve())
    child.once('close', () => resolve())
  })
  child.stdin.on('error', () => {})
  child.stdin.end(
    `const space = ${JSON.stringify(space)};
     const task = await useTaskSpace(space.id);
     if (task.name !== space.name) throw Error('测试空间已变更');
     const { serve } = await import(${JSON.stringify(runtime)});
     await serve(task.page('p1'), ${JSON.stringify(path)}, ${spaces.length > 1});`,
  )
  const timeout = setTimeout(() => child.kill(), 12000)
  let socket: Socket
  try {
    const connection = await Promise.race([accepted, done])
    if (!connection) throw Error(`ego lite 未连接到空间 ${slot + 1}，请检查 CLI 版本及该空间是否已被接管或关闭`)
    socket = connection
  } catch (e) {
    child.kill()
    throw e
  } finally {
    clearTimeout(timeout)
    server.close()
    if (folder) rmSync(folder, { recursive: true, force: true })
  }
  const recording = process.env.WB_VIDEO === 'off' ? null : recordEgoVideo(base + '.mp4', env)
  let id = 0
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (err: Error) => void }>()
  const disconnected = () => {
    for (const p of pending.values()) p.reject(Error('ego lite 连接已断开，测试页可能已被关闭或接管'))
    pending.clear()
  }
  socket.on('error', disconnected)
  socket.on('close', disconnected)
  const incoming = createInterface({ input: socket })
  incoming.on('error', disconnected)
  incoming.on('line', (line) => {
    const event = JSON.parse(line)
    if (typeof event.scroll === 'string') {
      onScroll?.(event.scroll)
      return
    }
    if (event.frame) {
      recording?.push(event.frame, event.at)
      return
    }
    const waiter = pending.get(event.id)
    if (!waiter) return
    pending.delete(event.id)
    if (event.error) waiter.reject(new Error(event.error))
    else waiter.resolve(event.result)
  })
  function call<T = void>(op: string, args: object = {}): Promise<T> {
    if (socket.destroyed) return Promise.reject(Error('ego lite 测试空间已断开'))
    const seq = ++id
    return new Promise((resolve, reject) => {
      pending.set(seq, { resolve: (value) => resolve(value as T), reject })
      socket.write(JSON.stringify({ id: seq, op, args }) + '\n')
    })
  }
  const shotPath = base + '.png'
  const screenshot = () => call('screenshot', { path: shotPath })
  return {
    call,
    screenshot,
    shotPath,
    async close() {
      const kill = setTimeout(() => {
        socket.destroy()
        child.kill('SIGKILL')
      }, 4000)
      try {
        await call('close').catch(() => {})
        socket.end()
        await done
      } finally {
        clearTimeout(kill)
        socket.destroy()
      }
      return recording && (await recording.finish()) ? recording.startedAt : 0
    },
  }
}

type EgoClient = Awaited<ReturnType<typeof connectEgo>>
function located(target: unknown) {
  const center = (target as { center?: number[] } | undefined)?.center
  return center ? { x: center[0], y: center[1] } : undefined
}

// Midscene's public device interface keeps model calls, YAML parsing, and
// official report generation in the project Node process. Only concrete page
// operations, not model responses or credentials, go to the native CLI.
export function egoAgent({ call, screenshot, shotPath }: EgoClient, index: number, title: string) {
  const require = createRequire(import.meta.url)
  const { Agent } = require('@midscene/core/agent') as typeof import('@midscene/core/agent')
  const { defineActionsFromInputPrimitives } = require('@midscene/core/device') as typeof import('@midscene/core/device')
  const click = (p: PointerPoint, options: object = {}) => call('click', { ...p, options })
  const input: InputPrimitives = {
    pointer: {
      tap: (p) => click(p),
      doubleClick: (p) => click(p, { clickCount: 2 }),
      rightClick: (p) => click(p, { button: 'right' }),
      middleClick: (p) => click(p, { button: 'middle' }),
      longPress: (p, opts) => click(p, { delay: opts?.duration ?? 800 }),
      hover: (p) => call('move', p),
      dragAndDrop: (from, to) => call('drag', { from, to }),
    },
    keyboard: {
      typeText: (value, opts) => call('type', { value, replace: opts?.replace, target: located(opts?.target) }),
      clearInput: (target) => call('type', { value: '', replace: true, target: located(target) }),
      keyboardPress: (key, opts) => call('press', { key, target: located(opts?.target) }),
    },
    scroll: {
      scroll: ({ scrollType = 'singleAction', distance, direction = 'down', locate }) => {
        const edge = scrollType.match(/Top|Bottom|Left|Right/)?.[0]
        const axis = edge?.toLowerCase() ?? direction
        const delta = (edge ? 100000 : distance || 500) * (['top', 'up', 'left'].includes(axis) ? -1 : 1)
        const horizontal = ['left', 'right'].includes(axis)
        return call('scroll', { center: locate?.center, dx: horizontal ? delta : 0, dy: horizontal ? 0 : delta })
      },
    },
  }
  return new Agent(
    {
      interfaceType: 'web',
      inputPrimitives: input,
      size: () => call<Size>('size'),
      url: () => call<string>('url'),
      screenshotBase64: async () => {
        await screenshot()
        return 'data:image/png;base64,' + readFileSync(shotPath, 'base64')
      },
      actionSpace: () => defineActionsFromInputPrimitives(input),
      evaluateJavaScript: <T>(code: string) => call<T>('javascript', { code }),
      describe: () => 'ego lite',
    },
    {
      groupName: title,
      groupDescription: 'ego lite',
      replanningCycleLimit: planningLimit(),
      cache: false,
      generateReport: true,
      reportFileName: 'ego-' + index,
    },
  )
}

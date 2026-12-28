import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { getPanelAPI } from '../src/sdk.ts'
import { createClient, type Client, type Operation, type Params, type Result } from './domain/client.ts'
import { emptyLibrary, message, readLibrary } from './domain/model.ts'
import { scratchLibrary, updateScratch } from './domain/scratch.ts'
import type { CaseRevision, Library, RunSummary, Write } from './domain/types.ts'

function connect() {
  try {
    return createClient(getPanelAPI())
  } catch {
    return createClient()
  }
}
export function useBridge() {
  const [client] = useState(connect)
  const [state, setState] = useState({ visible: true, epoch: 0 })
  useEffect(
    () => client.subscribe((visible, changed) => setState((prev) => ({ visible, epoch: prev.epoch + Number(changed) }))),
    [client],
  )
  return { client, ...state }
}
export type Bridge = ReturnType<typeof useBridge>
export function useTask() {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const act = useCallback(async (job: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await job()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
      lock.current = false
    }
  }, [])
  return { error, setError, busy, act }
}
export function useQuery<T>(bridge: Bridge, watch: string, fn: (client: Client) => Promise<T>, enabled = true, period = 0) {
  const { client, epoch, visible } = bridge
  const ref = useRef(fn)
  ref.current = fn
  const [data, setData] = useState<{ key: string; epoch: number; value: T }>(),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const reload = useCallback(() => setRefresh((n) => n + 1), [])
  useEffect(() => {
    if (!enabled) {
      setData(undefined)
      setError('')
      setLoading(false)
      return
    }
    if (!visible) return
    let alive = true,
      timer: number | undefined
    async function read() {
      setLoading(true)
      try {
        const value = await ref.current(client)
        if (alive) {
          setData({ key: watch, epoch, value })
          setError('')
        }
      } catch (e) {
        if (alive) {
          setError(message(e))
          setData(undefined)
        }
      } finally {
        if (alive) setLoading(false)
      }
      if (alive && period) timer = window.setTimeout(read, period)
    }
    void read()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [client, enabled, visible, epoch, watch, period, refresh])
  return { data: enabled && data?.key === watch && data.epoch === epoch ? data.value : undefined, error, loading, reload }
}
export function useReports(bridge: Bridge, cursor: number, size: number, refresh: string | number) {
  const enabled = bridge.client.has('reports.list')
  const [interval, setIntervalMs] = useState(0)
  const page = useQuery(
    bridge,
    [cursor, size, refresh].join(':'),
    async (c) => {
      const r = await c.call('reports.list', { cursor, size })
      return { ...r, items: r.items ?? [] }
    },
    enabled,
    interval,
  )
  const hasActive = page.data?.items.some((r: RunSummary) =>
    ['queued', 'running', 'preparing', 'waiting', 'stopping'].includes(r.status),
  )
  useEffect(() => {
    setIntervalMs(!enabled || page.error ? 0 : hasActive ? 1500 : 10000)
  }, [enabled, hasActive, page.error])
  return page
}

type Mutable = { [K in Operation]: Params<K> extends Write ? K : never }[Operation]
export function useLibrary(bridge: Bridge) {
  const { client, visible, epoch } = bridge
  const [temporary] = useState(() => !client.has('assets.list') && !client.has('api.debug') && !client.has('runs.preview'))
  const versions = useRef<CaseRevision[]>([])
  const [lib, setLibrary] = useState<Library>(temporary ? scratchLibrary : emptyLibrary),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const lock = useRef(false),
    counter = useRef(0),
    last = useRef(lib)
  const commit = useCallback((data: Library) => {
    last.current = data
    setLibrary(data)
  }, [])
  const reload = useCallback(async () => {
    if (temporary) return last.current
    if (!client.visible) return
    const id = ++counter.current
    setError('')
    if (!client.has('assets.list')) {
      commit(emptyLibrary())
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const next = readLibrary(await client.call('assets.list', undefined))
      if (id === counter.current) {
        commit(next)
        return next
      }
    } catch (e) {
      if (id === counter.current) {
        commit(emptyLibrary())
        setError(message(e))
      }
    } finally {
      if (id === counter.current) setLoading(false)
    }
  }, [client, commit, temporary])
  useEffect(() => {
    if (visible) void reload()
    return () => {
      counter.current++
    }
  }, [visible, epoch, reload])
  const mutate = useCallback(
    async <K extends Mutable>(name: K, body: Omit<Params<K>, 'revision'>, revision?: string): Promise<Result<K>> => {
      if (lock.current) throw Error('正在更新项目，请稍候')
      const version = revision ?? last.current.revision
      if (!version) throw Error(client.missing())
      lock.current = true
      setSaving(true)
      try {
        if (temporary) {
          if (version !== last.current.revision) throw Error('临时库已变更，请刷新后重新核对')
          const { next, result } = updateScratch(last.current, name, body, versions.current)
          commit(next)
          return result
        }
        const result = await client.call(name, { ...body, revision: version } as Params<K>)
        await reload()
        return result
      } finally {
        lock.current = false
        setSaving(false)
      }
    },
    [client, reload, temporary, commit],
  )
  return useMemo(
    () => ({ ...bridge, temporary, versions, lib, loading, saving, error, reload, mutate }),
    [bridge, temporary, lib, loading, saving, error, reload, mutate],
  )
}
export type Session = ReturnType<typeof useLibrary>
export const SessionContext = createContext<Session | null>(null)
export function useSession() {
  const session = useContext(SessionContext)
  if (!session) throw Error('未连接 Work')
  return session
}

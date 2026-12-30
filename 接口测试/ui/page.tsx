import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeftRight,
  Boxes,
  ChartNoAxesCombined,
  ChevronRight,
  Database,
  FileClock,
  Globe2,
  PanelLeft,
  RefreshCw,
  Workflow,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { SelectField } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/class-names'
import { SessionContext, useBridge, useLibrary, useSession, useTask } from './session.tsx'
import { planRun, startRun, type Ticket } from './domain/client.ts'
import { clearUploads, destination, isRequest, original } from './domain/model.ts'
import type { LaunchRequest, RequestCase } from './domain/types.ts'
import { APIIcon, Confirm, IconButton, Notice } from './parts/common.tsx'
import { RunDialog, type Launch } from './parts/runs.tsx'
import { Collection, RequestDialogs, RequestsView, useRequests } from './views/requests.tsx'
import { Flows } from './views/flows.tsx'
import { Suites } from './views/suites.tsx'
import { Reports } from './views/reports.tsx'
import { Coverage } from './views/coverage.tsx'
import { Assets } from './views/assets.tsx'
import './theme.css'

const pages = [
  ['requests', '独立接口', ArrowLeftRight],
  ['flows', '调用动线', Workflow],
  ['suites', '回归套件', Boxes],
  ['reports', '运行报告', FileClock],
  ['coverage', '接口覆盖', ChartNoAxesCombined],
  ['assets', '项目资源', Database],
] as const
type Page = (typeof pages)[number][0]
function Workspace() {
  const session = useSession(),
    { client, lib, loading, temporary, saving } = session
  const store = useRequests()
  const [view, setView] = useState<Page>('requests'),
    [mobile, showMenu] = useState(false)
  const [environment, setEnvironment] = useState(original),
    [flowDirty, setFlowDirty] = useState(false)
  const [pending, setPending] = useState<{ input: LaunchRequest; rerun?: boolean; initialTicket?: Ticket }>(),
    [focus, setFocus] = useState<{ id: string; row?: string }>()
  const [leave, setLeave] = useState<{ accept: () => void }>(),
    [note, setNote] = useState('')
  const scroll = useRef<HTMLElement>(null)
  const { row, edit } = store,
    target = destination(row.url, environment, lib.environments)
  const prev = useRef({ target, id: row.id })
  const missingEnv = environment !== original && lib.revision && !lib.environments.some((e) => e.id === environment)
  const review = useTask()
  const blocked = !!(saving || store.dirty || flowDirty || store.dialog || store.discard || leave || pending || review.busy)
  useEffect(() => {
    const host = client.api?.host
    if (session.visible && host?.has('work.setProjectSwitchBlocked'))
      void host.call('work.setProjectSwitchBlocked', { blocked }).catch(() => {})
  }, [blocked, client, session.visible, session.epoch])
  const revision = useRef(0)
  useEffect(() => {
    revision.current++
  }, [session.visible, session.epoch, environment, view])
  useEffect(() => {
    const changed = prev.current.id === row.id && target !== prev.current.target
    prev.current = { target, id: row.id }
    if (changed && !loading && lib.revision) {
      const api = clearUploads(row.api)
      if (api !== row.api) {
        edit({ ...row, api })
        setNote('目标站点已变更，请重新选择上传文件并核对认证。')
      }
    }
  }, [target, row, edit, lib.revision, loading])
  useEffect(() => {
    if (store.dialog || store.discard) showMenu(false)
  }, [store.dialog, store.discard])
  useEffect(() => {
    scroll.current?.scrollTo(0, 0)
  }, [view, store.key])
  function navigate(page: Page, then?: () => void) {
    showMenu(false)
    const accept = () => {
      setNote('')
      setView(page)
      then?.()
    }
    if (flowDirty && view === 'flows' && page !== view) setLeave({ accept })
    else accept()
  }
  const launch: Launch = (input, rerun) => {
    if (!client.api?.host.reviewsTestRuns) return setPending({ input, rerun })
    const version = revision.current
    void review.act(async () => {
      const ticket = await planRun(client, { ...input, keepOrigins: [] })
      if (!client.visible || version !== revision.current) return
      const { plan } = ticket.preview
      if (plan.unmapped?.length || plan.modelIssue || plan.cases.some((c) => c.issue)) {
        setPending({ input, rerun, initialTicket: ticket })
        return
      }
      const id = await startRun(client, ticket)
      if (client.visible && version === revision.current) report(id)
    })
  }
  function report(id: string, row?: string) {
    navigate('reports', () => setFocus(id ? { id, row } : undefined))
  }
  function request(c: RequestCase, asDraft = false) {
    if (!asDraft && store.row.id === c.id) navigate('requests')
    else
      store.guard(() =>
        navigate('requests', () => {
          store.setFilter('*')
          store.setSearch('')
          store.replace(c, asDraft)
        }),
      )
  }
  const pageTitle = pages.find(([id]) => id === view)![1]
  const nav = (
    <div className="scrollbar-sleek flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-y-auto p-3">
      <header className="flex h-8 shrink-0 items-center gap-2 px-2">
        <APIIcon />
        <h1 className="text-sm font-semibold">接口测试</h1>
      </header>
      <nav aria-label="测试导航" className="flex flex-col gap-0.5">
        {pages.map(([id, title, Icon]) => (
          <Button
            key={id}
            aria-label={title}
            variant={view === id ? 'ghost' : 'ghost-muted'}
            size="sm"
            aria-current={view === id ? 'page' : undefined}
            onClick={() => navigate(id)}
            className={cn(
              'w-full justify-start gap-2.5 text-[13px] font-normal',
              view === id && 'bg-accent text-accent-foreground font-medium',
            )}
          >
            <Icon data-icon="inline-start" />
            {title}
            {((id === 'requests' && store.dirty) || (id === 'flows' && flowDirty)) && (
              <span className="bg-muted-foreground ml-auto size-1.5 rounded-full" aria-label="未保存" />
            )}
          </Button>
        ))}
      </nav>
      {view === 'requests' && (
        <>
          <Separator />
          <Collection store={store} show={() => showMenu(false)} />
        </>
      )}
    </div>
  )
  return (
    <div className="flex h-dvh min-w-0 overflow-hidden">
      <aside className="bg-muted/35 hidden h-full w-56 shrink-0 border-r md:block xl:w-60">{nav}</aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-2 border-b px-3 sm:px-5">
          <Sheet open={mobile} onOpenChange={showMenu}>
            <SheetTrigger asChild>
              <Button size="icon-toolbar" variant="ghost-muted" className="md:hidden" aria-label="打开测试导航">
                <PanelLeft data-icon="inline-start" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="gap-0 data-[side=left]:w-68 data-[side=left]:max-w-[95vw]">
              <SheetTitle className="sr-only">测试导航</SheetTitle>
              <SheetDescription className="sr-only">切换页面，搜索和管理接口用例</SheetDescription>
              {nav}
            </SheetContent>
          </Sheet>
          <div className="text-muted-foreground flex min-w-0 flex-1 items-center gap-2 text-xs">
            <span className="hidden lg:inline">接口测试</span>
            <ChevronRight className="hidden size-3 lg:block" aria-hidden />
            <span className="text-foreground truncate">{pageTitle}</span>
            {(loading || review.busy) && <Spinner className="size-3.5" />}
          </div>
          {temporary && (
            <Badge variant="outline" className="text-muted-foreground shrink-0 font-normal">
              临时库
            </Badge>
          )}
          {['requests', 'flows', 'coverage'].includes(view) && (
            <SelectField
              size="sm"
              className="w-fit max-w-32 min-w-0 border-0 bg-transparent px-1.5 text-xs shadow-none sm:max-w-60 dark:bg-transparent"
              label="运行环境"
              value={environment}
              disabled={saving}
              placeholder="环境已移除"
              options={[
                { value: original, label: '用例原址', icon: <Globe2 /> },
                ...lib.environments.map((e) => ({ value: e.id, label: e.name, icon: <Globe2 /> })),
              ]}
              change={setEnvironment}
            />
          )}
          {!temporary && (
            <IconButton label="刷新测试库" icon={RefreshCw} disabled={loading || saving} onClick={() => void session.reload()} />
          )}
        </header>
        <main ref={scroll} className="scrollbar-sleek min-h-0 min-w-0 flex-1 overflow-y-auto" aria-label={pageTitle}>
          <div className="mx-auto min-w-0 max-w-6xl space-y-5 p-4 sm:p-6 xl:p-8">
            {temporary && (
              <Notice>
                {client.has('assets.list')
                  ? '测试服务已可用。请先导出临时库，再重新打开页面接入项目。'
                  : '尚未连接测试服务。临时库将在关页后清空。'}
                {view !== 'assets' && (
                  <Button variant="link" size="xs" onClick={() => navigate('assets')}>
                    管理与导出
                  </Button>
                )}
              </Notice>
            )}
            {!temporary && !client.has('assets.list') && <Notice warning>{client.missing()}</Notice>}
            {missingEnv && <Notice warning>所选环境已被移除，请重新选择运行环境。</Notice>}
            <Notice error={session.error} retry={() => void session.reload()} />
            <Notice error={review.error} dismiss={() => review.setError('')} />
            {note && <Notice dismiss={() => setNote('')}>{note}</Notice>}
            {view === 'requests' && <RequestsView store={store} environment={environment} launch={launch} />}
            {view === 'flows' && <Flows environment={environment} launch={launch} report={report} block={setFlowDirty} />}
            {view === 'suites' && <Suites environment={environment} launch={launch} />}
            {view === 'reports' && (
              <Reports
                focus={focus}
                open={report}
                launch={launch}
                edit={(id) => {
                  const c = lib.cases.find((x) => x.id === id)
                  if (c && isRequest(c)) request(c)
                  else if (c) navigate('flows')
                  else setNote('此用例已移除，请刷新测试库确认。')
                }}
              />
            )}
            {view === 'coverage' && <Coverage environment={environment} report={report} request={request} />}
            {view === 'assets' && <Assets />}
          </div>
        </main>
      </div>
      <RequestDialogs store={store} />
      {leave && (
        <Confirm
          title="放弃尚未保存的动线修改？"
          description="离开前可返回保存来源用例或调用配置。"
          onClose={() => setLeave(undefined)}
          onAccept={() => {
            setLeave(undefined)
            leave.accept()
          }}
        />
      )}
      {pending && (
        <RunDialog
          {...pending}
          onClose={() => setPending(undefined)}
          started={(id) => {
            setPending(undefined)
            report(id)
          }}
        />
      )}
    </div>
  )
}
function PageRoot() {
  const bridge = useBridge(),
    session = useLibrary(bridge)
  return (
    <SessionContext.Provider value={session}>
      <Workspace />
    </SessionContext.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<PageRoot />)

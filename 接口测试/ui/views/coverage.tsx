import { useState } from 'react'
import { ChartNoAxesCombined, FileSearch, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'
import { useQuery, useSession } from '../session.tsx'
import { isRequest, newRequest, original, withURL } from '../domain/model.ts'
import type { CoverageItem, RequestCase } from '../domain/types.ts'
import { Blank, IconButton, Notice, Pager, SearchBox, Section, Status, Tabs, Verb } from '../parts/common.tsx'

const categories = {
  all: '全部',
  none: '未建用例',
  weak: '缺业务断言',
  unseen: '未观察',
  failed: '执行失败',
  incomplete: '未完整执行',
}
type Kind = keyof typeof categories
const missing = (r: CoverageItem, k: Kind) =>
  ({
    all: true,
    none: !r.cases,
    weak: r.cases > 0 && !r.business,
    unseen: !r.observed,
    failed: r.last === 'failed',
    incomplete: r.cases > 0 && !r.last,
  })[k]
export function Coverage({
  environment,
  report,
  request,
}: {
  environment: string
  report: (id: string) => void
  request: (c: RequestCase, asDraft: boolean) => void
}) {
  const session = useSession(),
    { lib, client } = session
  const [q, setQ] = useState(''),
    [kind, setKind] = useState<Kind>('all'),
    [offset, setOffset] = useState(0)
  const enabled = client.has('api.coverage') && !session.temporary
  const query = useQuery(
    session,
    environment + lib.revision,
    async (c) => (await c.call('api.coverage', { id: environment === original ? '' : environment })) ?? [],
    enabled,
  )
  const all = query.data ?? [],
    items = all.filter(
      (r) =>
        missing(r, kind) && (r.method + ' ' + r.url + ' ' + (r.document || '')).toLowerCase().includes(q.trim().toLowerCase()),
    )
  function build(r: CoverageItem) {
    const c = withURL(newRequest(r.projectID), r.url)
    request(
      {
        ...c,
        name: r.method + ' ' + r.url.replace(/^https?:\/\/[^/]+/i, ''),
        api: { ...c.api, method: r.method, document: r.document },
      },
      true,
    )
  }
  return (
    <div className="min-w-0 space-y-5">
      <Section title="接口覆盖" subtitle="按当前环境合并同一接口各有效数据行的最新结果。任一行失败会保留失败标记。">
        <IconButton label="刷新覆盖" icon={RefreshCw} onClick={query.reload} disabled={!enabled || query.loading} />
      </Section>
      {!enabled ? (
        <Blank icon={ChartNoAxesCombined} title="需要 Work 测试服务">
          {client.missing()}
        </Blank>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-2">
              <strong className="text-2xl font-semibold tabular-nums">
                {all.filter((r) => r.cases).length} / {all.length}
              </strong>
              <span className="text-muted-foreground text-xs">已建立用例的接口</span>
            </div>
            <SearchBox
              label="搜索方法、路径或文档"
              value={q}
              change={(v) => {
                setQ(v)
                setOffset(0)
              }}
            />
          </div>
          <Tabs
            label="按覆盖状态筛选"
            value={kind}
            change={(v) => {
              setKind(v)
              setOffset(0)
            }}
            items={(Object.keys(categories) as Kind[]).map((k) => [k, categories[k], all.filter((r) => missing(r, k)).length])}
          />
          <Notice error={query.error} retry={query.reload} />
          {query.loading ? (
            <Spinner />
          ) : items.length ? (
            <div className="divide-y">
              {items.slice(offset, offset + 50).map((r, i) => {
                const found = lib.cases.find(
                  (c) =>
                    isRequest(c) &&
                    c.api.method === r.method &&
                    c.url.split('?')[0] === r.url &&
                    (c.projectID === r.projectID || c.api.document === r.document),
                )
                return (
                  <section key={i} className="flex min-w-0 flex-wrap items-start gap-3 py-3">
                    <div className="min-w-0 flex-1 basis-56 space-y-2">
                      <p className="font-mono text-xs leading-5 wrap-anywhere">
                        <Verb method={r.method} /> {r.url}
                      </p>
                      <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                        {r.document} · {r.cases} 条用例{r.contract && <Badge variant="secondary">契约</Badge>}
                        {!r.observed && <span>未观察</span>}
                        {r.cases > 0 && !r.business && <span className="text-status-warning-text">缺业务断言</span>}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {r.last ? (
                        <Status value={r.last} />
                      ) : (
                        <Badge variant="secondary">{r.cases ? '未完整执行' : '未建用例'}</Badge>
                      )}
                      {!r.cases ? (
                        <Button size="toolbar" variant="outline" onClick={() => build(r)}>
                          新建用例
                        </Button>
                      ) : (
                        found &&
                        isRequest(found) && (
                          <Button size="toolbar" variant="ghost" onClick={() => request(found, false)}>
                            编辑用例
                          </Button>
                        )
                      )}
                      {r.runID && (
                        <Button size="toolbar" variant="outline" onClick={() => report(r.runID!)}>
                          查看报告
                        </Button>
                      )}
                    </div>
                  </section>
                )
              })}
            </div>
          ) : (
            !query.error && (
              <Blank icon={FileSearch} title={all.length ? '没有匹配的接口' : '暂无覆盖记录'}>
                导入文档或保存手写接口后可查看覆盖情况。
              </Blank>
            )
          )}
          <Pager start={offset} change={setOffset} size={50} total={items.length} />
        </>
      )}
    </div>
  )
}

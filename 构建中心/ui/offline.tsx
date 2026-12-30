import { api as panelAPI } from './bridge.ts';
import { useState, useRef } from 'react';

import { FileJson, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { Review, Warning } from './review.tsx';
import { sample, max, parse, prior, compare, report, statuses, type Run } from '../shared/model.ts';

export function Offline() {
  const [runs, load] = useState<Run[]>([]),
    [error, fail] = useState(''),
    [text, write] = useState(''),
    [busy, wait] = useState(false);
  const [term, filter] = useState(''),
    [state, choose] = useState('全部'),
    [active, select] = useState<Run>(),
    [count, more] = useState(30);
  const [confirm, ask] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  function start(next: Run[]) {
    load(next);
    select(next[0]);
    filter('');
    choose('全部');
    more(30);
    ask(false);
    write('');
    fail('');
  }
  async function importData(source?: File) {
    wait(true);
    try {
      if (source && source.size > max) throw Error('文件超过 2 MiB。');
      start(parse(source ? await source.text() : text));
    } catch (e) {
      fail(e instanceof Error ? e.message : '无法读取，请重试。');
    } finally {
      wait(false);
    }
  }
  const visible = runs.filter(
    (r) =>
      (state === '全部' || state === r.state) &&
      [r.name, r.branch, r.id, r.sha, r.project].some((v) => v.toLowerCase().includes(term.trim().toLowerCase())),
  );
  const base = active && prior(runs, active);
  const demo = runs === sample;
  return (
    <section className={panelAPI.surface === 'panel' ? 'mx-auto grid w-full min-w-0 gap-4 p-5 pointer-fine:gap-3' : 'mx-auto grid w-full max-w-6xl min-w-0 gap-4 pointer-fine:gap-3 p-3 sm:p-6'}>
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-semibold">离线对照</h2>
        {demo && <Badge variant="secondary">离线示例</Badge>}
        {active && (
          <>
            <Button size="sm" variant="outline" onClick={() => (confirm ? start([]) : ask(true))}>
              {confirm ? '确认清空' : '重新导入'}
            </Button>
            {confirm && (
              <Button size="sm" variant="ghost" onClick={() => ask(false)}>
                取消
              </Button>
            )}
          </>
        )}
      </header>
      {!active ? (
        <Card className="mx-auto mt-4 w-full max-w-xl">
          <CardHeader>
            <CardTitle>导入构建记录</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 pointer-fine:gap-3 text-sm">
            <p className="text-muted-foreground leading-6">
              选择 GitHub Actions 的 workflow_runs 对象或 GitLab 流水线数组。仅在本页面解析，最多 2 MiB、2000
              条。请先移除敏感信息。
            </p>
            <Input
              type="file"
              className="hidden"
              ref={file}
              accept=".json,application/json"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void importData(f);
              }}
            />
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => file.current?.click()}>
                <FileJson data-icon="inline-start" />
                选择 JSON 文件
              </Button>
              <Button disabled={busy} variant="outline" onClick={() => start(sample)}>
                查看离线示例
              </Button>
            </div>
            <Textarea
              aria-label="构建 JSON"
              value={text}
              disabled={busy}
              maxLength={max + 1}
              placeholder="或粘贴 JSON 记录"
              className="h-36 font-mono"
              onChange={(e) => write(e.target.value)}
            />
            <Button variant="outline" disabled={busy || !text.trim()} onClick={() => void importData()}>
              {busy && <Spinner />}解析粘贴内容
            </Button>
            {error && <Warning text={error} />}
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {['全部', ...statuses].map((s) => {
              const n = s === '全部' ? runs.length : runs.filter((r) => r.state === s).length;
              return (
                n > 0 && (
                  <Button
                    size="sm"
                    key={s}
                    aria-pressed={s === state}
                    variant={s === state ? 'default' : 'outline'}
                    onClick={() => {
                      choose(s);
                      more(30);
                    }}
                  >
                    {s} {n}
                  </Button>
                )
              );
            })}
          </div>
          <div className="grid min-w-0 items-start gap-4 pointer-fine:gap-3 lg:grid-cols-[1fr_1fr]">
            <section className="grid min-w-0 gap-3">
              <Input
                placeholder="搜索项目、分支、编号或提交"
                aria-label="搜索构建"
                value={term}
                onChange={(e) => {
                  filter(e.target.value);
                  more(30);
                }}
              />
              <div className="grid max-h-72 min-w-0 gap-1 overflow-auto rounded-lg border p-1 lg:max-h-[65dvh]">
                {visible.slice(0, count).map((r) => (
                  <Button
                    key={JSON.stringify([r.id, r.project])}
                    variant={r === active ? 'secondary' : 'ghost'}
                    className="h-auto w-full min-w-0 justify-start gap-2 p-3 text-left whitespace-normal"
                    aria-pressed={active === r}
                    onClick={() => select(r)}
                  >
                    <Badge variant={r.state === '失败' ? 'destructive' : 'outline'}>{r.state}</Badge>
                    <span className="grid min-w-0 flex-1 gap-1 wrap-anywhere">
                      <span>
                        #{r.id} · {r.name}
                      </span>
                      <span className="text-muted-foreground text-xs font-normal">
                        {r.branch || '分支未知'} · {new Date(r.time).toLocaleString('zh-CN')}
                      </span>
                    </span>
                    <ChevronRight className="size-4" />
                  </Button>
                ))}
                {!visible.length && (
                  <p className="text-muted-foreground p-4 text-sm">没有匹配的构建，请更换筛选条件。</p>
                )}
                {count < visible.length && (
                  <Button variant="outline" onClick={() => more(count + 30)}>
                    显示更多
                  </Button>
                )}
              </div>
            </section>
            <section className="grid min-w-0 gap-3">
              {!visible.includes(active) && (
                <p role="status" className="text-muted-foreground text-xs">
                  保留了筛选范围外的选中记录，请从列表选择新的构建。
                </p>
              )}
              <Card className="min-w-0 gap-2 py-4">
                <CardHeader className="px-4">
                  <CardTitle className="text-sm wrap-anywhere">
                    #{active.id} · {active.name} · {active.state}
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid gap-1 px-4 text-sm wrap-anywhere">
                  <p>{compare(active, base)}</p>
                  <p className="text-muted-foreground text-xs leading-5">
                    {active.source} · {active.duration === null ? '未提供耗时' : active.duration + ' 秒'} ·{' '}
                    {active.sha.slice(0, 12) || '提交未知'}
                  </p>
                  <p className="text-muted-foreground text-xs">对照同项目、同名、同分支上一次成功或失败的记录。</p>
                </CardContent>
              </Card>
              <Review generated={report(active, base)} demo={demo} />
            </section>
          </div>
        </>
      )}
    </section>
  );
}

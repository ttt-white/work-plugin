import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Sparkles } from 'lucide-react';
import { memo, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/class-names';
import { adjacentMonth, calendar, dayLabel, localDay, offset } from './dates.ts';
import type { Journal } from './journal.ts';

const small = window.matchMedia('(width < 740px)');
const watchWidth = (notify: () => void) => {
  small.addEventListener('change', notify);
  return () => small.removeEventListener('change', notify);
};
const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: 7, ArrowUp: -7 };
type MonthProps = Pick<ReturnType<Journal['snapshot']>, 'today' | 'month' | 'cards' | 'warning'> & {
  journal: Journal;
  selected: string;
  onPick: (date: string) => void;
};

export const Month = memo(function Month({ month, today, cards, warning, journal, selected, onPick }: MonthProps) {
  const [expanded, setExpanded] = useState(false);
  const narrow = useSyncExternalStore(watchWidth, () => small.matches);
  const weekly = narrow && !expanded;
  const grid = useRef<HTMLElement>(null);
  const focusAfterLoad = useRef('');
  const days = calendar(month);
  const week = Math.floor(days.indexOf(selected) / 7);
  const records = new Map(cards?.map((card) => [card.date, card]));
  const recent = cards?.slice().sort((a, b) => b.date.localeCompare(a.date)) ?? [];
  const active = localDay(selected);
  useLayoutEffect(() => {
    if (focusAfterLoad.current === selected) {
      grid.current?.querySelector<HTMLButtonElement>('[data-date="' + selected + '"]')?.focus({ preventScroll: true });
      focusAfterLoad.current = '';
    }
  }, [selected]);
  async function select(date: string, focus = false) {
    focusAfterLoad.current = focus ? date : '';
    if (await journal.openDate(date)) {
      setExpanded(false);
      if (!focus) onPick(date);
    } else if (focusAfterLoad.current === date) focusAfterLoad.current = '';
  }
  function move(event: KeyboardEvent<HTMLButtonElement>, date: string) {
    const step = steps[event.key];
    if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    void select(offset(date, step), true);
  }
  return (
    <aside
      aria-label="日期和本月日志"
      className="flex min-w-0 flex-col gap-5 min-[740px]:sticky min-[740px]:top-0 min-[740px]:max-h-[calc(100dvh-4rem)]"
    >
      <Card id="calendar" className="shrink-0 gap-3" size="sm">
        <CardHeader className="flex flex-row items-center justify-between gap-1">
          <CardTitle id="month" aria-live="polite" className="pl-1 tabular-nums">
            {active.getFullYear()}年{active.getMonth() + 1}月
          </CardTitle>
          <nav aria-label={weekly ? '切换周' : '切换月份'} className="flex items-center">
            <Button
              id="back"
              variant="ghost-muted"
              size="icon-toolbar"
              aria-label={weekly ? '上周' : '上个月'}
              onClick={() => void journal.openDate(weekly ? offset(selected, -7) : adjacentMonth(selected, -1))}
            >
              <ChevronLeft data-icon="inline-start" />
            </Button>
            <Button id="today" variant="ghost" size="toolbar" onClick={() => void select(today)}>
              今天
            </Button>
            <Button
              id="forward"
              variant="ghost-muted"
              size="icon-toolbar"
              aria-label={weekly ? '下周' : '下个月'}
              onClick={() => void journal.openDate(weekly ? offset(selected, 7) : adjacentMonth(selected, 1))}
            >
              <ChevronRight data-icon="inline-start" />
            </Button>
            <Button
              variant="ghost-muted"
              className="min-[740px]:hidden"
              size="icon-toolbar"
              aria-label={expanded ? '收起月历' : '展开月历'}
              aria-expanded={expanded}
              aria-controls="grid"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <ChevronUp data-icon="inline-start" /> : <ChevronDown data-icon="inline-start" />}
            </Button>
          </nav>
        </CardHeader>
        <CardContent className="flex flex-col gap-1">
          <div className="text-muted-foreground grid grid-cols-7 text-center text-xs" aria-hidden>
            {weekdays.map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
          <section ref={grid} id="grid" aria-label="月历" className="grid grid-cols-7 justify-items-center gap-y-1">
            {days.map((date, i) => {
              const current = date === today;
              const chosen = date === selected;
              const other = !date.startsWith(month);
              const card = records.get(date);
              const label = [
                dayLabel(date),
                current && '今天',
                !!card?.count && card.count + ' 条记录',
                card?.notes && '含手写补充',
                card?.preview && '新版待确认',
                card?.text,
              ]
                .filter(Boolean)
                .join('，');
              return (
                <Button
                  key={date}
                  className={cn(
                    'day relative size-8 max-w-full rounded-full tabular-nums',
                    other && 'opacity-40',
                    current && !chosen && 'ring-border ring-1',
                    weekly && Math.floor(i / 7) !== week && 'hidden',
                  )}
                  size="icon-sm"
                  variant={chosen ? 'default' : current ? 'secondary' : 'ghost'}
                  data-date={date}
                  data-today={current || undefined}
                  data-other={other || undefined}
                  aria-current={current ? 'date' : undefined}
                  aria-pressed={chosen}
                  aria-label={label}
                  title={card ? label : undefined}
                  tabIndex={chosen ? 0 : -1}
                  onKeyDown={(event) => move(event, date)}
                  onClick={() => void select(date)}
                >
                  {localDay(date).getDate()}
                  {card && (
                    <span
                      aria-hidden
                      className={cn(
                        'absolute bottom-0.5 size-1 rounded-full',
                        chosen
                          ? 'bg-primary-foreground'
                          : card.preview
                            ? 'bg-status-warning'
                            : card.notes
                              ? 'bg-status-success'
                              : 'bg-muted-foreground',
                      )}
                    />
                  )}
                </Button>
              );
            })}
          </section>
        </CardContent>
      </Card>
      {warning && (
        <Alert id="alert" variant="destructive">
          <AlertDescription>
            {warning}
            <Button variant="outline" size="xs" onClick={() => void journal.refresh()}>
              重新读取
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {cards && cards.length > 0 && (
        <section className="hidden min-h-0 flex-col gap-2 min-[740px]:flex" aria-label="本月日志">
          <div className="flex items-center justify-between gap-1 px-1.5">
            <h2 className="text-sm font-medium">本月日志</h2>
            <span id="counts" role="status" className="text-muted-foreground text-xs tabular-nums">
              {cards.length} 天 · {cards.reduce((sum, card) => sum + card.count, 0)} 条记录
            </span>
          </div>
          <div className="scrollbar-sleek flex min-h-0 flex-col gap-0.5 overflow-y-auto p-1">
            {recent.map((card) => (
              <Button
                key={card.date}
                size="sm"
                variant={selected === card.date ? 'secondary' : 'ghost'}
                className="h-auto min-w-0 justify-start gap-3 px-2 py-2 text-left"
                data-recent={card.date}
                aria-pressed={selected === card.date}
                title={card.text || undefined}
                onClick={() => void select(card.date)}
              >
                <span className="text-muted-foreground text-xs tabular-nums">{card.date.slice(-2)} 日</span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-normal">{card.text || '工作日志'}</span>
                {card.preview && <Sparkles data-icon="inline-end" className="text-status-warning-text" aria-label="新版待确认" />}
              </Button>
            ))}
          </div>
        </section>
      )}
    </aside>
  );
});

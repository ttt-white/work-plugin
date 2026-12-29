import { Download } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import calendarIcon from '../src/work-calendar.svg?inline';
import { localDay } from './dates.ts';
import { Notes, SaveProblem, SaveStatus } from './editor.tsx';
import { Month } from './month.tsx';
import { mount, type DiaryProps } from './mount.tsx';
import { Records } from './records.tsx';
import { Summary, summaryScope } from './summary.tsx';

export default function CalendarPage({ journal, state }: DiaryProps) {
  const { today, month, cards, warning, day } = state;
  const page = useRef<HTMLElement>(null);
  const body = useRef<HTMLElement>(null);
  const notes = useRef<HTMLTextAreaElement>(null);
  const writeOnBlankDate = useCallback(
    (date: string) => {
      // Leave arrows on the date grid. On touch displays avoid summoning a
      // virtual keyboard while the user is simply browsing the calendar.
      if (!window.matchMedia('(pointer: fine)').matches) return;
      requestAnimationFrame(() => {
        const { day, loadingDate } = journal.snapshot();
        if (day?.date === date && !loadingDate && !day.notes && !day.summary && !day.preview && !day.entries.length)
          notes.current?.focus({ preventScroll: true });
      });
    },
    [journal],
  );
  useLayoutEffect(() => {
    // The journal scrolls independently beside the month, and with the week on small screens.
    if (page.current) page.current.scrollTop = 0;
    if (body.current) body.current.scrollTop = 0;
  }, [day?.date]);
  if (!day) return null;
  const when = localDay(day.date);
  const disabled = state.writing || state.conflict || !!state.loadingDate;
  return (
    <main
      id="page"
      ref={page}
      className="scrollbar-sleek h-dvh overflow-y-auto min-[740px]:grid min-[740px]:grid-cols-[clamp(16rem,23vw,19.5rem)_minmax(0,1fr)] min-[740px]:grid-rows-[minmax(0,1fr)]"
    >
      <Month
        journal={journal}
        month={month}
        today={today}
        cards={cards}
        warning={warning}
        selected={day.date}
        onPick={writeOnBlankDate}
      />
      <article
        ref={body}
        id="body"
        aria-busy={!!state.loadingDate}
        className="scrollbar-sleek min-w-0 px-4 pt-5 pb-10 min-[640px]:px-6 min-[740px]:overflow-y-auto min-[740px]:pt-7 min-[980px]:px-[3vw] min-[1180px]:pt-9"
      >
        <div className="@container/journal mx-auto flex max-w-[70rem] flex-col gap-5 min-[980px]:gap-7">
          <header className="flex items-center justify-between gap-3">
            <div className="flex shrink-0 items-center gap-2 min-[440px]:gap-3" aria-live="polite">
              <h1
                id="date"
                className="flex items-center gap-2 text-xl font-semibold tracking-tight tabular-nums min-[640px]:text-2xl min-[980px]:text-[28px]"
              >
                <img src={calendarIcon} alt="" className="size-5 min-[640px]:size-6 min-[980px]:size-7" />
                <time dateTime={day.date}>
                  {when.getMonth() + 1}月{when.getDate()}日
                </time>
              </h1>
              <span className="text-muted-foreground hidden min-[440px]:inline">
                {when.toLocaleDateString('zh-CN', { weekday: 'long' })}
              </span>
              {day.date === today && (
                <Badge variant="secondary" className="h-5.5 rounded-md">
                  今天
                </Badge>
              )}
            </div>
            <div className="flex min-w-0 items-center gap-2 text-right text-balance min-[640px]:gap-4">
              <SaveStatus state={state} />
              <Button
                id="export"
                aria-label="导出 Markdown"
                title="导出 Markdown"
                variant="outline"
                size="sm"
                className="rounded-lg max-[440px]:size-8"
                disabled={disabled}
                onClick={() => void journal.exportMarkdown()}
              >
                <Download data-icon="inline-start" className="size-3.5" />
                <span className="hidden min-[440px]:inline">导出</span>
              </Button>
            </div>
          </header>
          <SaveProblem journal={journal} state={state} />
          <FieldGroup
            key={day.date}
            className="grid min-w-0 grid-cols-1 gap-4 pointer-fine:gap-3 @min-[39rem]/journal:grid-cols-2 @min-[52rem]/journal:gap-5"
          >
            <Notes journal={journal} state={state} inputRef={notes} />
            <Summary journal={journal} state={state} />
          </FieldGroup>
          <Records
            entries={day.entries}
            disabled={disabled}
            open={(id) => void journal.openSource(id)}
            description={day.entries.length ? summaryScope : undefined}
          />
        </div>
      </article>
    </main>
  );
}
// Vite keeps the preview root alive across Fast Refresh. The Work bundle mounts itself.
if (import.meta.env.PROD) mount(CalendarPage, 'page');

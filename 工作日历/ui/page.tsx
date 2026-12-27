import { Download } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { Separator } from '@/components/ui/separator';
import { localDay } from './dates.ts';
import { Notes, SaveProblem, SaveStatus } from './editor.tsx';
import { Month } from './month.tsx';
import { mount, type DiaryProps } from './mount.tsx';
import { Records } from './records.tsx';
import { Summary } from './summary.tsx';

export default function CalendarPage({ journal, state }: DiaryProps) {
  const { today, month, cards, warning, day } = state;
  const page = useRef<HTMLElement>(null);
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
    if (page.current) page.current.scrollTop = 0;
  }, [day?.date]);
  if (!day) return null;
  const when = localDay(day.date);
  const disabled = state.writing || state.conflict || !!state.loadingDate;
  return (
    <main id="page" ref={page} className="scrollbar-sleek h-dvh overflow-y-auto">
      <div className="mx-auto grid max-w-[86rem] items-start gap-4 px-4 py-4 min-[740px]:grid-cols-[16rem_minmax(0,1fr)] min-[740px]:gap-6 min-[740px]:px-6 min-[740px]:py-8 min-[980px]:grid-cols-[17.5rem_minmax(0,1fr)] min-[980px]:gap-10 min-[1180px]:px-10 min-[1500px]:pt-12">
        <Month
          journal={journal}
          month={month}
          today={today}
          cards={cards}
          warning={warning}
          selected={day.date}
          onPick={writeOnBlankDate}
        />
        <article className="flex min-w-0 flex-col gap-3 sm:gap-5" id="body" aria-busy={!!state.loadingDate}>
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 min-[440px]:gap-2.5" aria-live="polite">
              <h1 id="date" className="text-lg font-semibold tracking-tight tabular-nums min-[440px]:text-[22px] sm:text-2xl">
                {when.getMonth() + 1}月{when.getDate()}日
              </h1>
              <span className="text-muted-foreground hidden min-[440px]:inline">
                {when.toLocaleDateString('zh-CN', { weekday: 'long' })}
              </span>
              {day.date === today && <Badge variant="secondary">今天</Badge>}
            </div>
            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <SaveStatus state={state} />
              <Button
                id="export"
                aria-label="导出 Markdown"
                title="导出 Markdown"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => void journal.exportMarkdown()}
              >
                <Download data-icon="inline-start" />
                <span className="hidden min-[440px]:inline">导出</span>
              </Button>
            </div>
          </header>
          <Separator />
          <SaveProblem journal={journal} state={state} />
          <div
            key={day.date}
            className="grid min-w-0 items-start gap-7 min-[1140px]:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] min-[1140px]:gap-9"
          >
            <FieldGroup className="min-w-0 gap-4 min-[1140px]:gap-7">
              <Notes journal={journal} state={state} inputRef={notes} />
              <Summary journal={journal} state={state} />
            </FieldGroup>
            <Records entries={day.entries} disabled={disabled} open={(id) => void journal.openSource(id)} />
          </div>
        </article>
      </div>
    </main>
  );
}
// Vite keeps the preview root alive across Fast Refresh. The Work bundle mounts itself.
if (import.meta.env.PROD) mount(CalendarPage, 'page');

import { PanelSurface, PanelToolbar, PanelHeading, PanelBody } from './panel-layout';
import { Maximize2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { getPanelAPI } from '../src/sdk.ts';
import calendarIcon from '../src/work-calendar.svg?inline';
import { message } from './journal.ts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { Separator } from '@/components/ui/separator';
import { localDay } from './dates.ts';
import { Notes, SaveProblem, SaveStatus } from './editor.tsx';
import { mount, type DiaryProps } from './mount.tsx';
import { Records } from './records.tsx';

// The workbench panel reads only one day. No month grid or model picker.
export default function TodayPanel({ journal, state }: DiaryProps) {
  const { day, today } = state;
  const [navigationError, setNavigationError] = useState('');
  const { host } = getPanelAPI();
  async function openPage() {
    setNavigationError('');
    if (!(await journal.save())) return;
    try {
      await host.call('work.openPage');
    } catch (cause) {
      setNavigationError(message(cause));
    }
  }
  if (!day) return null;
  const current = day.date === today;
  const when = localDay(day.date).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });
  return (
    <PanelSurface id="today-panel">
      <PanelToolbar>
        <PanelHeading>
          <img src={calendarIcon} alt="" className="size-5" />
          {current ? '今日工作' : '工作日志'}
        </PanelHeading>
        <div className="flex items-center gap-2">
          {current ? (
            <time className="text-muted-foreground text-xs" dateTime={day.date}>
              {when}
            </time>
          ) : (
            <Button size="xs" variant="outline" onClick={() => void journal.openDate(today)}>
              {when} · 回到今天
            </Button>
          )}
          {host.has('work.openPage') && (
            <Button
              variant="ghost-muted"
              size="icon-toolbar"
              title="打开工作日历"
              aria-label="打开工作日历"
              disabled={state.writing || state.conflict || !!state.loadingDate}
              onClick={() => void openPage()}
            >
              <Maximize2 data-icon="inline-start" />
            </Button>
          )}
        </div>
      </PanelToolbar>
      <PanelBody>
      {navigationError && (
        <Alert variant="destructive">
          <AlertDescription>{navigationError}</AlertDescription>
        </Alert>
      )}
      <FieldGroup key={day.date} className="gap-2">
        <Notes journal={journal} state={state} compact />
        <SaveStatus state={state} />
        <SaveProblem journal={journal} state={state} />
      </FieldGroup>
      {(day.summary || day.preview) && (
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-1.5">
              <Sparkles aria-hidden className="size-4" />
              AI 总结
              {day.preview && <Badge variant="secondary">新版待确认</Badge>}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-1.5">
            <p className="line-clamp-5 leading-6 wrap-anywhere whitespace-pre-wrap">{day.summary}</p>
            {day.preview &&
              (host.has('work.openPage') ? (
                <Button variant="outline" size="sm" disabled={state.writing || state.conflict} onClick={() => void openPage()}>
                  查看新版
                </Button>
              ) : (
                <p className="text-muted-foreground text-xs">在左侧工作日历中查看新版。</p>
              ))}
          </CardContent>
        </Card>
      )}
      <Separator />
      <Records
        compact
        entries={day.entries}
        disabled={state.writing || state.conflict || !!state.loadingDate}
        open={(id) => void journal.openSource(id)}
      />
    </PanelBody>
    </PanelSurface>
  );
}
if (import.meta.env.PROD) mount(TodayPanel, 'panel');

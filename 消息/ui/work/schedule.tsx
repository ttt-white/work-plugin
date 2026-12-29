import { useService } from '../service';
import { pickerRule, repeats, rulePicker, scheduleLabel, weekdays, type SchedulePicker } from '@/work/lib/automations';
import { botError, refreshBots } from '@/work/lib/use-bot-feed';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Bubble, Message } from '@/components/ui/messages';
import { SelectField } from '@/components/ui/select';
import { type BotSchedule, type BotTopic } from '@/contracts';
import { CalendarClock } from 'lucide-react';
import { useState } from 'react';
import { AssistantAvatar } from './assistant-avatar';

function firstSchedule(topic: string): BotSchedule {
  return {
    id: '',
    topicId: topic,
    revision: 0,
    enabled: false,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    nextRunAt: 0,
    rule: pickerRule({ preset: 'weekdays', time: '09:00', day: 1, custom: '' }),
  };
}

function ScheduleReceipt({
  topic,
  schedule,
  pause,
  edit,
  busy,
  error,
}: {
  topic: BotTopic;
  schedule: BotSchedule;
  pause: () => void;
  edit: () => void;
  busy: boolean;
  error: string;
}) {
  const profile = topic.plan?.coordinator;
  const picker = rulePicker(schedule.rule);
  const next = new Date(schedule.nextRunAt);
  const cadence = picker.preset === 'weekdays' ? '周一至周五 ' + picker.time : scheduleLabel(schedule.rule);
  return (
    <Message
      avatar={<AssistantAvatar profile={profile} />}
      header={
        <>
          <span className="text-foreground truncate font-medium">{profile?.name || 'Work Bot'}</span>
          {!!schedule.updatedAt && (
            <time title={new Date(schedule.updatedAt).toLocaleString()}>
              {new Date(schedule.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
            </time>
          )}
        </>
      }
    >
      <Bubble user={false} error={false}>
        <section data-bot-schedule-receipt="" aria-label="定时计划" className="space-y-2.5 py-0.5">
          <h3 className="font-semibold">{schedule.revision === 1 ? '定时任务已创建。' : '定时任务已更新。'}</h3>
          <ul className="marker:text-muted-foreground list-disc space-y-1.5 pl-4">
            <li>名称 · {schedule.name || topic.conversation.title}</li>
            <li>
              触发 · {cadence}（{schedule.timezone}）{' '}
              <code className="bg-foreground/8 rounded-md px-1.5 py-0.5 text-xs">{pickerRule(picker, true)}</code>
            </li>
            {schedule.nextRunAt > 0 && (
              <li>
                <strong>
                  下次执行 ·{' '}
                  <time dateTime={next.toISOString()}>
                    {next.toLocaleString('zh-CN', {
                      timeZone: schedule.timezone,
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                      weekday: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                  </time>
                </strong>
              </li>
            )}
            <li>
              产出 · 每次以只读方式执行{topic.plan?.steps.length ? ' ' + topic.plan.steps.length + ' 项任务' : '已保存的计划'}
              ，结果回传「{topic.conversation.title}」话题。
            </li>
          </ul>
          <p className="text-muted-foreground text-xs leading-5">
            由本机 Work 在后台执行。退出或休眠可能延迟，超过 3 小时会跳过本次。可在这里暂停或修改时间。
          </p>
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="xs" variant="outline" disabled={busy} onClick={edit}>
              修改时间
            </Button>
            <Button size="xs" variant="ghost-muted" disabled={busy} onClick={pause}>
              暂停定时
            </Button>
          </div>
        </section>
      </Bubble>
    </Message>
  );
}

export function ScheduleCard({ topic }: { topic: BotTopic }) {
  const BotService = useService();
  const existing = topic.schedule;
  const [draft] = useState(() => existing ?? firstSchedule(topic.conversation.id));
  const [picker, setPicker] = useState(() => rulePicker(draft.rule));
  const [mode, setMode] = useState<'prompt' | 'editing' | 'collapsed'>(
    existing || (topic.plan?.scheduleRequested && !topic.scheduleDismissed) ? 'prompt' : 'collapsed',
  );
  const [preview, show] = useState<BotSchedule>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  function update(change: Partial<SchedulePicker>) {
    show(undefined);
    fail('');
    setPicker((prev) => ({ ...prev, ...change }));
  }
  async function change(action: 'preview' | 'save' | 'pause' | 'dismiss') {
    if (busy) return;
    wait(true);
    fail('');
    try {
      if (action === 'dismiss') {
        if (topic.plan?.scheduleRequested) await BotService.dismissSchedule(topic.conversation.id, topic.plan.revision);
        show(undefined);
        setMode('collapsed');
        refreshBots();
      } else if (action === 'preview') {
        const p = await BotService.previewSchedule({ ...draft, rule: pickerRule(picker) });
        show(p);
        setMode('prompt');
      } else {
        if (action === 'pause' && existing) await BotService.pauseSchedule(existing);
        else if (preview) await BotService.confirmSchedule(preview);
        show(undefined);
        refreshBots();
      }
    } catch (e) {
      fail(botError(e));
      show(undefined);
    } finally {
      wait(false);
    }
  }
  if (existing?.enabled && mode === 'prompt' && !preview) {
    return (
      <ScheduleReceipt
        topic={topic}
        schedule={existing}
        pause={() => void change('pause')}
        edit={() => setMode('editing')}
        busy={busy}
        error={error}
      />
    );
  }
  if (mode === 'collapsed')
    return (
      <Button variant="outline" size="toolbar" onClick={() => setMode('prompt')}>
        <CalendarClock />
        定时执行
      </Button>
    );
  return (
    <section className="flex flex-col gap-2 rounded-xl border border-(--work-divider) p-4 text-xs" aria-label="定时计划">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <CalendarClock className="size-4" />
        {existing ? (existing.enabled ? '修改定时计划' : '定时已暂停') : '需要定时执行这份计划吗？'}
      </h3>
      {mode === 'editing' ? (
        <div className="flex flex-wrap items-center gap-2">
          <SelectField
            label="重复频率"
            size="sm"
            className="w-32"
            value={picker.preset}
            options={repeats}
            change={(preset) => update({ preset: preset as SchedulePicker['preset'] })}
          />
          {picker.preset === 'weekly' && (
            <SelectField
              label="星期"
              className="w-28"
              size="sm"
              options={weekdays.map((label, i) => ({ value: String(i), label }))}
              value={String(picker.day)}
              change={(day) => update({ day: Number(day) })}
            />
          )}
          {picker.preset === 'custom' ? (
            <Input
              aria-label="cron 表达式"
              value={picker.custom}
              placeholder="0 9 * * 1-5"
              onChange={(e) => update({ custom: e.target.value })}
            />
          ) : (
            <Input
              aria-label="执行时间"
              type="time"
              className="w-32"
              value={picker.time}
              onChange={(e) => update({ time: e.target.value })}
            />
          )}
        </div>
      ) : (
        <p className="font-medium">
          {scheduleLabel(pickerRule(picker))} · {draft.timezone}
        </p>
      )}
      <p className="text-muted-foreground wrap-anywhere">
        {topic.conversation.scope.workspacePath} · {topic.conversation.scope.branch} · 始终只读 · 结果回传当前话题
      </p>
      {topic.plan?.steps.map(
        (s, i) =>
          s.target && (
            <p key={i} className="text-muted-foreground wrap-anywhere">
              任务 {i + 1} · {s.target.workspacePath} · {s.target.branch}
            </p>
          ),
      )}
      <p className="text-muted-foreground">Work 在本机运行时后台执行。休眠或退出可能延迟，错过 3 小时后跳过本次。</p>
      {preview && <p>下次执行 {new Date(preview.nextRunAt).toLocaleString('zh-CN', { timeZone: preview.timezone })}</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {!existing && (
          <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => void change('dismiss')}>
            暂不需要
          </Button>
        )}
        {mode !== 'editing' && (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => {
              show(undefined);
              setMode('editing');
            }}
          >
            修改时间
          </Button>
        )}
        {existing && (mode === 'editing' || preview) && (
          <Button
            variant="ghost-muted"
            size="xs"
            disabled={busy}
            onClick={() => {
              update(rulePicker(draft.rule));
              setMode('prompt');
            }}
          >
            取消
          </Button>
        )}
        {preview ? (
          <Button size="xs" disabled={busy} onClick={() => void change('save')}>
            {existing ? '确认更新并启用' : '确认创建'}
          </Button>
        ) : (
          (!existing?.enabled || mode === 'editing') && (
            <Button size="xs" disabled={busy || !pickerRule(picker)} onClick={() => void change('preview')}>
              预览定时计划
            </Button>
          )
        )}
      </div>
    </section>
  );
}

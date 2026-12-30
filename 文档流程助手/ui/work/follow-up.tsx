import { CollapsibleTrigger } from "@/components/ui/collapsible";
import { Collapsible } from "@/components/ui/collapsible";
import { FieldSet } from "@/components/ui/field";
import { FieldLabel } from "@/components/ui/field";
import { useService } from '../service';
import {
  applyFollowLine,
  clipFollowName,
  followPresets,
  groupFollowRuns,
  localMinute,
  parseFollowLine,
  type FollowFields,
} from '@/work/lib/bot-follow';
import { workerAgents } from '@/work/lib/orchestration';
import { botError, refreshBots } from '@/work/lib/use-bot-feed';
import { useShellFields } from '@/work/runtime';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Panel, PanelContent, PanelDescription, PanelFooter, PanelTitle, PanelHeader, PanelBody } from '../panel-layout';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { type BotFollowUp, type BotFollowRun, type BotProfile, type BotTopic, type BotTaskBinding } from '@/contracts';
import { ArrowUpRight, CalendarClock, ChevronRight, CircleCheck, Clock3, Pause, Play, RotateCcw } from 'lucide-react';
import { useContext, useEffect, useRef, useState } from 'react';
import { LocateBotMessage } from './message-navigation';
import { OpenMessageTask } from './task-navigation';
import { agentLabel } from './shared/option-copy';

const when = (ms: number, timezone?: string) =>
  new Date(ms).toLocaleString('zh-CN', {
    timeZone: timezone,
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
const field = 'flex min-w-0 flex-col gap-1.5 text-xs font-medium';
const defaultRule = '0 9 * * 1-5';
export function FollowEditor({ topic, profile, close }: { topic: BotTopic; profile: BotProfile; close: () => void }) {
  const BotService = useService();
  const { shell, actions } = useShellFields('catalog', 'available');
  const agents = workerAgents.filter((a) => a !== 'antigravity' && (shell.catalog[a] ?? []).length);
  const [agent, select] = useState(() => agents.find((a) => a === profile.agent) ?? agents[0]);
  const models = agent ? (shell.catalog[agent] ?? []) : [];
  const [model, choose] = useState(
    () => models.find((m) => m.value === profile.model)?.value ?? (models.find((m) => m.default) ?? models[0])?.value ?? '',
  );
  const [requestId] = useState(() => crypto.randomUUID());
  const [line, setLine] = useState('');
  const [fields, update] = useState<FollowFields>(() => ({
    name: clipFollowName(topic.conversation.title),
    prompt: '',
    rule: defaultRule,
    once: '',
  }));
  const touched = useRef(new Set<keyof FollowFields>());
  const [preview, setPreview] = useState<BotFollowUp>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const [manualCron, setManualCron] = useState(false);
  const once = !manualCron && fields.rule === 'once';
  const custom = manualCron || !Object.hasOwn(followPresets, fields.rule);
  function reset() {
    setPreview(undefined);
    fail('');
  }
  function change(key: keyof FollowFields, value: string) {
    reset();
    touched.current.add(key);
    update((prev) => ({ ...prev, [key]: value }));
  }
  function parse() {
    reset();
    const match = parseFollowLine(line);
    if (!match) {
      fail('没有识别到时间。可试试“每周一上午 10 点整理上周的周报”，或直接设置下方字段。');
      return;
    }
    update((prev) => applyFollowLine(prev, match, touched.current));
  }
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!once) return;
    const timer = window.setInterval(() => setClock(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [once]);
  const instant = new Date(fields.once);
  const invalidTime = once && !(instant.getTime() > clock && localMinute(instant) === fields.once);
  const valid =
    !!fields.prompt.trim() &&
    agent &&
    model &&
    fields.rule.trim() &&
    (!custom || fields.rule.trim().split(/\s+/).length === 5) &&
    !invalidTime;
  async function submit() {
    if (!valid || busy) return;
    wait(true);
    fail('');
    try {
      if (preview) {
        await BotService.confirmFollowUp(preview);
        refreshBots();
        actions.notifyToast('已创建定时跟进，结果将发回原话题');
        close();
        return;
      }
      const data: BotFollowUp = {
        requestId,
        agent,
        model,
        profileId: profile.id,
        profileRevision: profile.revision,
        prompt: fields.prompt,
        schedule: {
          name: fields.name,
          id: '',
          revision: 0,
          topicId: topic.conversation.id,
          enabled: true,
          rule: once ? '' : fields.rule,
          timezone,
          nextRunAt: 0,
        },
        ...(once ? { onceAt: instant.getTime() } : {}),
      };
      setPreview(await BotService.previewFollowUp(data));
    } catch (e) {
      fail(botError(e));
      setPreview(undefined);
    } finally {
      wait(false);
    }
  }
  return (
    <Panel
      open
      onOpenChange={(value) => {
        if (!value && !busy) close();
      }}
    >
      <PanelContent  data-bot-follow-editor="">
        <PanelHeader>
          <PanelTitle>
            <CalendarClock className="size-4" />
            定时跟进
          </PanelTitle>
          <PanelDescription>
            在原工作区执行一条新的只读指令。预览不保存，点击创建后才会在本机调度。
          </PanelDescription>
        </PanelHeader>
        <PanelBody>
          <FieldSet disabled={busy} className="flex min-w-0 flex-col gap-3">
            <div className="flex items-end gap-2">
              <FieldLabel className={field + ' flex-1'}>
                一句话说清楚
                <Input
                  value={line}
                  placeholder="每周一上午 10 点整理上周的周报"
                  onChange={(e) => {
                    reset();
                    setLine(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault();
                      parse();
                    }
                  }}
                />
              </FieldLabel>
              <Button size="sm" variant="outline" disabled={!line.trim()} onClick={parse}>
                填入
              </Button>
            </div>
            <FieldLabel className={field}>
              名称
              <Input
                value={fields.name}
                maxLength={160}
                placeholder="留空时取指令前 24 个字符"
                onChange={(e) => change('name', e.target.value)}
              />
            </FieldLabel>
            <FieldLabel className={field}>
              跟进指令
              <Textarea
                value={fields.prompt}
                rows={3}
                maxLength={8192}
                placeholder="例如，核对本周合并的变更，列出需要复查的部分。"
                onChange={(e) => change('prompt', e.target.value)}
              />
            </FieldLabel>
            <div className="flex flex-wrap items-end gap-2">
              <div className={field + ' flex-1'}>
                运行时间
                <SelectField
                  label="运行时间"
                  value={custom ? 'custom' : fields.rule}
                  options={followPresets}
                  change={(v) => {
                    setManualCron(v === 'custom');
                    change('rule', v === 'custom' ? '' : v);
                    touched.current.add('once');
                  }}
                />
              </div>
              {custom && (
                <FieldLabel className={field + ' flex-1'}>
                  五段 cron
                  <Input
                    aria-label="跟进 cron"
                    placeholder={defaultRule}
                    value={fields.rule}
                    onChange={(e) => change('rule', e.target.value)}
                  />
                </FieldLabel>
              )}
              {once && (
                <FieldLabel className={field}>
                  本机时间
                  <Input
                    type="datetime-local"
                    min={localMinute(new Date(clock))}
                    aria-invalid={!!fields.once && invalidTime}
                    value={fields.once}
                    onChange={(e) => change('once', e.target.value)}
                  />
                </FieldLabel>
              )}
            </div>
            {!!fields.once && invalidTime && (
              <p role="alert" className="text-destructive text-xs">
                请选择晚于现在的有效本机时间。
              </p>
            )}
            <Collapsible open className="rounded-lg bg-(--work-field) p-3 text-xs">
              <CollapsibleTrigger className="cursor-pointer font-medium">高级设置</CollapsibleTrigger>
              <div className="mt-3 flex flex-col gap-2">
                <div className="grid grid-cols-2 gap-2">
                  <div className={field}>
                    执行智能体
                    <SelectField
                      label="执行智能体"
                      value={agent ?? ''}
                      options={agents.map((a) => ({ value: a, label: agentLabel(a) }))}
                      change={(a) => {
                        const next = agents.find((entry) => entry === a);
                        if (!next) return;
                        reset();
                        select(next);
                        const list = (shell.catalog[next] ?? []);
                        choose((list.find((m) => m.default) ?? list[0])?.value ?? '');
                      }}
                    />
                  </div>
                  <div className={field}>
                    执行模型
                    <SelectField
                      label="执行模型"
                      value={model}
                      options={models.map((m) => ({ value: m.value, label: m.label || m.value }))}
                      change={(m) => {
                        reset();
                        choose(m);
                      }}
                    />
                  </div>
                </div>
                {!agent && <p className="text-destructive">请先配置可后台执行的 Pi、Claude 或 Codex 模型。</p>}
                <p className="wrap-anywhere">
                  结果发到 · {topic.conversation.title} · {profile.name}
                </p>
                <p className="text-muted-foreground wrap-anywhere">
                  {topic.conversation.scope.workspacePath} · {topic.conversation.scope.branch || '本机目录'} · {timezone}
                </p>
              </div>
            </Collapsible>
          </FieldSet>
          {preview && (
            <p role="status" className="flex items-start gap-1.5 text-xs leading-5 wrap-anywhere">
              <CircleCheck className="mt-0.5 size-4 shrink-0" />
              {preview.schedule.name} · {once ? '执行' : '下次'} {when(preview.schedule.nextRunAt, timezone)} · 本机后台只读
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive text-xs wrap-anywhere">
              {error}
            </p>
          )}
        </PanelBody>
        <PanelFooter>
          <Button size="sm" variant="outline" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button size="sm" disabled={busy || !valid} onClick={() => void submit()}>
            {busy ? '正在核对…' : preview ? '创建' : '预览跟进'}
          </Button>
        </PanelFooter>
      </PanelContent>
    </Panel>
  );
}

const states: Record<string, string> = {
  completed: '已完成',
  failed: '失败',
  running: '运行中',
  asking: '等你回复',
  skipped_missed: '已错过',
  cancelled: '已停止',
};
function FollowPlan({ plan, times, tasks }: { plan: BotFollowUp; times: number[]; tasks: BotTaskBinding[] }) {
  const BotService = useService();
  const openTask = useContext(OpenMessageTask);
  const locate = useContext(LocateBotMessage);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const { schedule: s, runs = [] } = plan;
  const groups = groupFollowRuns(runs, times);
  const [active, show] = useState<BotFollowRun>();
  async function act(run?: BotFollowRun) {
    if (busy) return;
    wait(true);
    fail('');
    try {
      if (run) await BotService.retryFollowUp(s, run.id);
      else if (s.enabled) await BotService.pauseSchedule(s);
      else await BotService.resumeFollowUp(s);
    } catch (e) {
      fail((run ? '没能重跑。' : '') + botError(e));
    } finally {
      wait(false);
      refreshBots();
    }
  }
  function open(row: BotFollowRun) {
    const task = tasks.find((t) => t.ref.runId === row.runId && t.ref.dispatchId);
    fail('');
    if (task && openTask) {
      openTask(task);
      return;
    }
    if (row.messageSeq && locate) {
      locate(row.messageSeq);
      return;
    }
    show(row);
  }
  function record(row: BotFollowRun, retry: boolean, count = 0) {
    return (
      <div key={row.id} className="flex min-w-0 flex-wrap items-center gap-1 text-xs">
        <Button variant="ghost-muted" size="xs" onClick={() => open(row)}>
          <Clock3 />
          {when(row.createdAt)} · {states[row.status] ?? row.status}
          {count > 1 ? ' × ' + count : ''}
          <ArrowUpRight />
        </Button>
        {retry && (
          <Button variant="outline" size="xs" disabled={busy} onClick={() => void act(row)}>
            <RotateCcw />
            重跑
          </Button>
        )}
        {row.error && (
          <span className="text-destructive w-full truncate" title={row.error}>
            {row.error}
          </span>
        )}
      </div>
    );
  }
  return (
    <section
      data-bot-follow=""
      className="flex min-w-0 flex-col gap-2 rounded-xl border border-(--work-divider) px-3 py-2.5 text-xs"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <CalendarClock className="size-4" />
        <strong className="min-w-0 flex-1 truncate" title={s.name}>
          {s.name}
        </strong>
        <Badge>{s.enabled ? '已启用' : plan.onceAt && runs.length ? '已结束' : '已暂停'}</Badge>
        {(!plan.onceAt || !runs.length) && (
          <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => void act()}>
            {s.enabled ? (
              <>
                <Pause />
                暂停跟进
              </>
            ) : (
              <>
                <Play />
                恢复跟进
              </>
            )}
          </Button>
        )}
      </div>
      <Collapsible className="group/follow text-muted-foreground">
        <CollapsibleTrigger className="flex cursor-pointer list-none items-center gap-1 [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-3.5 group-open/follow:rotate-90" />
          {s.enabled ? '下次 ' + when(s.nextRunAt, s.timezone) : '查看设置'} ·{' '}
          {plan.onceAt
            ? '单次'
            : Object.hasOwn(followPresets, s.rule)
              ? followPresets[s.rule as keyof typeof followPresets]
              : s.rule}
        </CollapsibleTrigger>
        <div className="mt-2 flex flex-col gap-1 wrap-anywhere">
          <p>{plan.prompt}</p>
          <p>
            {plan.agent} · {plan.model} · {s.timezone} · 只读
          </p>
        </div>
      </Collapsible>
      {groups.map(({ head, older, retry }) => (
        <div key={head.id}>
          {record(head, retry, older.length + 1)}
          {older.length > 0 && (
            <Collapsible>
              <CollapsibleTrigger className="text-muted-foreground cursor-pointer">展开其余 {older.length} 次</CollapsibleTrigger>
              {older.map((row) => record(row, false))}
            </Collapsible>
          )}
        </div>
      ))}
      {active && (
        <div className="bg-muted rounded-lg p-2 wrap-anywhere">
          {when(active.createdAt)} · {states[active.status] ?? active.status} · {active.error || plan.prompt}
          <Button variant="ghost" size="xs" onClick={() => show(undefined)}>
            收起
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive wrap-anywhere">
          {error}
        </p>
      )}
    </section>
  );
}
export function FollowPlans({ topic }: { topic: BotTopic }) {
  const times = topic.messages.map((m) => m.createdAt);
  return (
    <div className="flex flex-col gap-2" aria-label="话题定时跟进">
      {topic.followUps?.map((plan) => (
        <FollowPlan key={plan.schedule.id} plan={plan} times={times} tasks={topic.tasks} />
      ))}
    </div>
  );
}

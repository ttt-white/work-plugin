import { FieldLabel } from "@/components/ui/field";
import { useService } from '../service';
import { groupBotNotices } from '@/work/lib/bot-follow';
import { botError, refreshBots, useBotVersion } from '@/work/lib/use-bot-feed';
import { useScopedRead } from '@/work/lib/use-scoped-read';
import { Button } from '@/components/ui/button';
import { PanelHeader, type PanelControls } from './panel';
import { Input } from '@/components/ui/input';
import { SelectMenuField } from '@/components/ui/select-menu';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { type BotPreferences, type BotProfile } from '@/contracts';
import { ArrowUpRight, Bell, BookOpen, Check, Inbox, Plus, Settings2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

const field = 'flex min-w-0 flex-col gap-1.5 text-xs font-medium';
const group = 'flex min-w-0 flex-col gap-3 rounded-xl border border-(--work-divider) p-3.5';
const noteGroups = { done: '做过的', learned: '学到的', context: '背景' };
function Toggle({
  title,
  checked,
  set,
  hint,
  disabled = false,
}: {
  title: string;
  checked: boolean;
  set: (v: boolean) => void;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <FieldLabel className="flex min-w-0 items-center justify-between gap-3">
      <span className="flex min-w-0 flex-col gap-1 text-[13px] font-medium">
        {title}
        {hint && <span className="text-muted-foreground text-xs leading-5 font-normal">{hint}</span>}
      </span>
      <Switch aria-label={title} disabled={disabled} checked={checked} onCheckedChange={set} />
    </FieldLabel>
  );
}
function Notes({ go }: { go: (id: string, seq: number) => void }) {
  const BotService = useService();
  const version = useBotVersion();
  const read = useCallback((signal: AbortSignal) => BotService.botActivity.with({ signal })(), []);
  const { value, error } = useScopedRead(true, read, version, 'activity');
  const [kind, choose] = useState('done');
  const [body, edit] = useState('');
  const [busy, wait] = useState(false);
  const [problem, fail] = useState('');
  const [deleting, ask] = useState('');
  const [expanded, expand] = useState(false);
  const notices = groupBotNotices(value?.notices ?? []);
  async function change(id?: string) {
    if (busy) return;
    wait(true);
    fail('');
    try {
      if (id) await BotService.removeBotNote(id);
      else {
        await BotService.addBotNote(kind, body);
        edit('');
      }
      ask('');
      refreshBots();
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="flex flex-col gap-3 text-xs">
      <section className={group}>
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <BookOpen className="size-4" />
          本机笔记
        </h3>
        <Tabs value={kind} onValueChange={choose}>
          <TabsList aria-label="笔记分组">
            {Object.entries(noteGroups).map(([id, title]) => (
              <TabsTrigger value={id} key={id}>
                {title} {value?.notes.filter((n) => n.kind === id).length ?? 0}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Textarea
          rows={2}
          maxLength={2000}
          aria-label="笔记内容"
          placeholder="记下经验、决定或项目背景…"
          value={body}
          onChange={(e) => edit(e.target.value)}
        />
        <Button className="self-end" disabled={!body.trim() || busy} size="xs" onClick={() => void change()}>
          <Plus />
          添加笔记
        </Button>
        {value?.notes
          .filter((n) => n.kind === kind)
          .map((n) => (
            <article key={n.id} className="flex min-w-0 items-start gap-2 rounded-lg bg-(--work-field) p-2.5">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <p className="text-[13px] leading-5 wrap-anywhere whitespace-pre-wrap">{n.body}</p>
                <time className="text-muted-foreground">{new Date(n.createdAt).toLocaleString()}</time>
              </div>
              {deleting === n.id ? (
                <>
                  <Button variant="ghost-muted" size="xs" onClick={() => ask('')}>
                    取消
                  </Button>
                  <Button size="xs" disabled={busy} onClick={() => void change(n.id)}>
                    确认删除
                  </Button>
                </>
              ) : (
                <Button variant="ghost-muted" size="icon-xs" aria-label="删除笔记" onClick={() => ask(n.id)}>
                  <Trash2 />
                </Button>
              )}
            </article>
          ))}
      </section>
      <section className={group}>
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Bell className="size-4" />
          最近 24 小时的提醒
        </h3>
        {!notices.length && <p className="text-muted-foreground">暂无提醒。开启主动提醒后，简报和停顿提示会出现在这里。</p>}
        {notices.slice(0, expanded ? undefined : 4).map(({ item, count }) => (
          <Button
            key={item.seq}
            size="toolbar"
            variant="ghost-muted"
            className="w-full justify-start"
            onClick={() => go(item.topicId, item.seq)}
          >
            <span className="min-w-0 flex-1 truncate text-left">
              {item.title}
              {count > 1 ? ' × ' + count : ''}
            </span>
            <time>{new Date(item.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</time>
            <ArrowUpRight />
          </Button>
        ))}
        {notices.length > 4 && (
          <Button size="xs" variant="ghost-muted" onClick={() => expand(!expanded)}>
            {expanded ? '收起' : '查看更早的提醒'}
          </Button>
        )}
      </section>
      {(problem || error) && (
        <p className="text-destructive" role="alert">
          {problem || error}
        </p>
      )}
    </div>
  );
}

function Settings({
  initial,
  tab,
  choose,
  profiles,
  go,
  close,
}: {
  initial: BotPreferences;
  tab: string;
  choose: (v: string) => void;
  profiles: BotProfile[];
  go: (id: string, seq: number) => void;
  close: () => void;
}) {
  const BotService = useService();
  const page = tab;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [p, set] = useState(initial);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const patch = (delta: Partial<BotPreferences>) => set((prev) => ({ ...prev, ...delta }));
  async function save() {
    if (busy) return;
    wait(true);
    fail('');
    try {
      set(await BotService.saveBotPreferences(p));
      refreshBots();
      if (mounted.current) close();
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <Tabs
        className="shrink-0 border-b border-(--work-divider) px-4 py-2 @max-[23rem]/panel:px-2"
        value={page}
        onValueChange={choose}
      >
        <TabsList className="flex w-full [&>button]:flex-1 @max-[23rem]/panel:[&>button]:px-1" aria-label="Bot 设置分类">
          <TabsTrigger value="local">
            <Settings2 className="size-3.5" />
            本机
          </TabsTrigger>
          <TabsTrigger value="inbox">
            <Inbox className="size-3.5" />
            收件箱
          </TabsTrigger>
          <TabsTrigger value="activity">动态与笔记</TabsTrigger>
        </TabsList>
      </Tabs>
      <div
        key={page}
        className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 text-xs @max-[23rem]/panel:px-2.5"
      >
        <p className="text-muted-foreground leading-5">偏好保存在本机。笔记和提醒仅在此 Work 配置中可见。</p>
        {initial.needsReset && (
          <p role="alert" className="bg-muted rounded-lg p-3 leading-5">
            原偏好无法读取，暂时采用派单前先确认，关闭主动提醒和 AI 整理。核对并保存后将替换原偏好。
          </p>
        )}
        {page === 'local' && (
          <>
            <section className={group}>
              <Toggle
                title="派单前先确认建议"
                checked={p.reviewPlans}
                set={(reviewPlans) => patch({ reviewPlans })}
                hint="对聊天生成的计划生效。手动提交的任务仍按所选权限执行。"
              />
              <FieldLabel className={field}>
                我的规矩
                <Textarea
                  rows={3}
                  value={p.rules}
                  maxLength={2000}
                  onChange={(e) => patch({ rules: e.target.value })}
                  placeholder="例如，先说结论，列出依据和下一步。"
                />
              </FieldLabel>
              <p className="text-muted-foreground">在后续问答与规划时提供给助手，不能改变任务授权。</p>
            </section>
            <section className={group}>
              <Toggle
                title="主动提醒"
                checked={p.proactive}
                set={(proactive) => patch({ proactive })}
                hint="Work 运行时每分钟检查一次。简报和提醒在本机按规则生成。"
              />
              {p.proactive && (
                <>
                  <Toggle title="每日简报" checked={p.brief} set={(brief) => patch({ brief })} />
                  {p.brief && (
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                      <FieldLabel className="flex items-center gap-2">
                        本机时间
                        <Input
                          className="w-32"
                          type="time"
                          value={p.briefTime}
                          onChange={(e) => patch({ briefTime: e.target.value })}
                        />
                      </FieldLabel>
                      <Toggle title="仅工作日" checked={p.weekdays} set={(weekdays) => patch({ weekdays })} />
                    </div>
                  )}
                  <div className="grid grid-cols-2 items-end gap-3">
                    <div className={field}>
                      任务停顿
                      <SelectMenuField
                        label="任务停顿"
                        options={{ remind: '提醒我', brief: '仅放入简报', resume: '只读失败自动续跑一次', off: '关闭' }}
                        value={p.stallMode}
                        change={(stallMode) => patch({ stallMode })}
                      />
                    </div>
                    <FieldLabel className={field}>
                      等待分钟数
                      <Input
                        type="number"
                        min={10}
                        max={10080}
                        value={p.stallMinutes || ''}
                        disabled={['brief', 'off'].includes(p.stallMode)}
                        onChange={(e) => patch({ stallMinutes: Number(e.target.value) })}
                      />
                    </FieldLabel>
                  </div>
                  {p.stallMode === 'resume' && (
                    <p className="text-muted-foreground leading-5">
                      仅对开启后新派发的只读计划生效。单项明确失败时重试一次，须在原窗口显示任务格，会使用模型额度。审批、待核实、手动暂停和定时任务仍由你处理。
                    </p>
                  )}
                  <Toggle
                    title="免打扰"
                    checked={p.quiet}
                    set={(quiet) => patch({ quiet })}
                    hint="时段内暂缓主动提醒，任务问题与审批照常显示。"
                  />
                  {p.quiet && (
                    <div className="grid grid-cols-2 gap-3">
                      <FieldLabel className={field}>
                        开始
                        <Input type="time" value={p.quietStart} onChange={(e) => patch({ quietStart: e.target.value })} />
                      </FieldLabel>
                      <FieldLabel className={field}>
                        结束
                        <Input type="time" value={p.quietEnd} onChange={(e) => patch({ quietEnd: e.target.value })} />
                      </FieldLabel>
                    </div>
                  )}
                </>
              )}
            </section>
          </>
        )}
        {page === 'inbox' && (
          <>
            <section className={group}>
              <div className={field}>
                打开条目时
                <SelectMenuField
                  label="收件箱阅读方式"
                  options={{ detail: '精简详情', thread: '原话题' }}
                  value={p.openIn}
                  change={(openIn) => patch({ openIn })}
                />
              </div>
              <Toggle
                title="用 AI 整理要点"
                checked={p.ai}
                set={(ai) => patch({ ai })}
                hint="默认截取原文。开启后可以单独整理指定条目，模型会收到该条消息或卡片答复的前 4000 字。"
              />
              {p.ai && p.openIn === 'thread' && (
                <Toggle title="在原话题展开已有摘要" checked={p.autoExpand} set={(autoExpand) => patch({ autoExpand })} />
              )}
            </section>
            {p.ai && (
              <section className={group}>
                <h3 className="text-sm font-semibold">后台模型、次数与守则</h3>
                <div className={field}>
                  整理助手
                  <SelectMenuField
                    label="整理助手"
                    value={p.backgroundProfile}
                    options={profiles
                      .filter((item) => !item.disabled)
                      .map((item) => ({ label: item.name + ' · ' + item.model, value: item.id }))}
                    change={(backgroundProfile) => patch({ backgroundProfile })}
                  />
                </div>
                <FieldLabel className={field}>
                  每日调用上限
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={p.dailyLimit || ''}
                    onChange={(e) => patch({ dailyLimit: Number(e.target.value) })}
                  />
                </FieldLabel>
                <p className="text-muted-foreground leading-5">
                  按本机日期统计请求次数，失败也占一次。达到上限后保留原文。费用由所选模型的账号承担。
                </p>
                <FieldLabel className={field}>
                  整理守则
                  <Textarea
                    rows={3}
                    value={p.guidance}
                    maxLength={1000}
                    placeholder="例如，优先标出要我决定的问题。"
                    onChange={(e) => patch({ guidance: e.target.value })}
                  />
                </FieldLabel>
              </section>
            )}
          </>
        )}
        {page === 'activity' && <Notes go={go} />}
      </div>
      {error && (
        <p role="alert" className="text-destructive px-4 pb-2 text-xs wrap-anywhere">
          {error}
        </p>
      )}
      <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-(--work-divider) px-4 py-3">
        <Button size="sm" variant="outline" disabled={busy} onClick={close}>
          取消
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void save()}>
          <Check />
          保存偏好
        </Button>
      </footer>
    </>
  );
}
export default function BotSettings({
  controls,
  tab,
  choose,
  profiles,
  go,
}: {
  controls: PanelControls;
  tab: string;
  choose: (v: string) => void;
  profiles: BotProfile[];
  go: (id: string, seq: number) => void;
}) {
  const BotService = useService();
  const read = useCallback((signal: AbortSignal) => BotService.botPreferences.with({ signal })(), []);
  const [retry, refresh] = useState(0);
  const { value, error } = useScopedRead(true, read, retry, 'settings');
  return (
    <>
      <PanelHeader title="Work Bot 设置" controls={controls} />
      <div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col">
        {value ? (
          <Settings initial={value} tab={tab} choose={choose} close={controls.close} profiles={profiles} go={go} />
        ) : error ? (
          <p role="alert" className="text-destructive m-auto flex flex-wrap items-center gap-2 p-3 text-sm wrap-anywhere">
            {error}
            <Button size="xs" variant="outline" onClick={() => refresh((v) => v + 1)}>
              重试
            </Button>
          </p>
        ) : (
          <p role="status" className="text-muted-foreground m-auto text-sm">
            读取设置…
          </p>
        )}
      </div>
    </>
  );
}

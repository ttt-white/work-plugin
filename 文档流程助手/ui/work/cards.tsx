import { CollapsibleTrigger } from "@/components/ui/collapsible";
import { Collapsible } from "@/components/ui/collapsible";
import { FieldSet } from "@/components/ui/field";
import { FieldLabel } from "@/components/ui/field";
import { useService } from '../service';
import { botError, refreshBots } from '@/work/lib/use-bot-feed';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Panel, PanelContent, PanelDescription, PanelFooter, PanelTitle, PanelHeader, PanelBody } from '../panel-layout';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { type BotAnswer, type BotCard, type BotCardRequest, type BotCardSpec, type BotScope } from '@/contracts';
import { Check, ClipboardList, MessageCircleQuestion, NotebookPen, Send, UsersRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { atCardDeadline } from './card-deadline';

const label = 'flex min-w-0 flex-col gap-1.5 text-xs font-medium';
const compact = 'flex items-center gap-2 text-xs';
const types = { question: '提问', collect: '收集答复', form: '填写表单', follow: '跟进建议', item: '跟进事项' };
const states: Record<string, string> = {
  open: '待处理',
  skipped: '已跳过',
  closed: '已关闭',
  answered: '已回答',
  completed: '已完成',
  declined: '已拒绝',
};
const splitLines = (s: string) =>
  s
    .split(/\r?\n/)
    .map((v) => v.trim())
    .filter(Boolean);
const splitPeople = (s: string) =>
  s
    .split(/[、，,\n]/)
    .map((v) => v.trim())
    .filter(Boolean);
const blank: BotAnswer = { person: '我', at: 0 };

export function CardEditor({ topic, close }: { topic: string; close: () => void }) {
  const BotService = useService();
  const [kind, pick] = useState('collect');
  const [title, name] = useState('');
  const [options, choices] = useState('');
  const [fields, questions] = useState('');
  const [people, members] = useState('');
  const [multiple, multi] = useState(false);
  const [allowText, custom] = useState(true);
  const [allowEdit, editable] = useState(true);
  const [anonymous, hide] = useState(false);
  const [deadline, date] = useState('');
  const [skippable, skip] = useState(false);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const [id] = useState(() => crypto.randomUUID());
  async function save() {
    if (busy || !title.trim()) return;
    wait(true);
    fail('');
    try {
      await BotService.createBotCard(topic, id, {
        kind,
        title,
        options: splitLines(options),
        fields: splitLines(fields),
        people: splitPeople(people),
        allowText,
        multiple,
        allowEdit,
        anonymous,
        skippable,
        deadline: deadline ? new Date(deadline).getTime() : 0,
      });
      refreshBots();
      close();
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Panel
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <PanelContent>
        <PanelHeader>
          <PanelTitle>新建协作卡片</PanelTitle>
          <PanelDescription>
            仅保存在当前 Work 的本机消息中。填写他人姓名用于代填记录，不会向外部联系人发消息。
          </PanelDescription>
        </PanelHeader>
        <PanelBody>
          <FieldSet disabled={busy} className="flex min-w-0 flex-col gap-3">
            <div className={label}>
              类型
              <SelectField
                label="卡片类型"
                value={kind}
                options={{ collect: '收集答复', form: '填写表单', follow: '跟进事项', question: '提问' }}
                change={pick}
              />
            </div>
            <FieldLabel className={label}>
              标题
              <Input
                value={title}
                maxLength={240}
                placeholder={kind === 'follow' ? '需要继续跟进什么？' : '希望收集什么信息？'}
                onChange={(e) => name(e.target.value)}
              />
            </FieldLabel>
            {kind !== 'follow' && (
              <>
                <FieldLabel className={label}>
                  备选答案
                  <Textarea
                    rows={3}
                    placeholder="每行一个选项，留空时可直接填写文字"
                    value={options}
                    onChange={(e) => choices(e.target.value)}
                  />
                </FieldLabel>
                {kind !== 'question' && (
                  <FieldLabel className={label}>
                    附加问题
                    <Textarea
                      rows={2}
                      placeholder="每行一个必填问题，选填"
                      value={fields}
                      onChange={(e) => questions(e.target.value)}
                    />
                  </FieldLabel>
                )}
                <div className="flex flex-wrap gap-3">
                  <FieldLabel className={compact}>
                    <Checkbox checked={multiple} disabled={!options.trim()} onCheckedChange={(v) => multi(v === true)} />
                    允许多选
                  </FieldLabel>
                  <FieldLabel className={compact}>
                    <Checkbox checked={allowText} onCheckedChange={(v) => custom(v === true)} />
                    允许补充文字
                  </FieldLabel>
                  {kind === 'collect' ? (
                    <>
                      <FieldLabel className={compact}>
                        <Checkbox checked={allowEdit} onCheckedChange={(v) => editable(v === true)} />
                        允许修改
                      </FieldLabel>
                      <FieldLabel className={compact}>
                        <Checkbox checked={anonymous} onCheckedChange={(v) => hide(v === true)} />
                        摘要隐藏姓名
                      </FieldLabel>
                    </>
                  ) : (
                    <FieldLabel className={compact}>
                      <Checkbox checked={skippable} onCheckedChange={(v) => skip(v === true)} />
                      允许跳过
                    </FieldLabel>
                  )}
                </div>
              </>
            )}
            <FieldLabel className={label}>
              参与人
              <Input placeholder="用顿号分隔，留空由我填写" value={people} onChange={(e) => members(e.target.value)} />
            </FieldLabel>
            {kind === 'collect' && (
              <FieldLabel className={label}>
                截止时间（可选）
                <Input type="datetime-local" value={deadline} onChange={(e) => date(e.target.value)} />
              </FieldLabel>
            )}
          </FieldSet>
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
        </PanelBody>
        <PanelFooter>
          <Button size="sm" variant="outline" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button size="sm" disabled={busy || !title.trim()} onClick={() => void save()}>
            创建卡片
          </Button>
        </PanelFooter>
      </PanelContent>
    </Panel>
  );
}

type Respond = (answer: BotAnswer, skip: boolean) => void;
export function AnswerFields({
  spec,
  busy,
  respond,
  initial = blank,
  cancel,
}: {
  spec: BotCardSpec;
  busy: boolean;
  respond: Respond;
  initial?: BotAnswer | undefined;
  cancel?: (() => void) | undefined;
}) {
  const [selected, pick] = useState(initial.selected ?? []);
  const [text, edit] = useState(initial.text ?? '');
  const [values, fill] = useState(initial.values ?? spec.fields?.map(() => '') ?? []);
  const instant = spec.kind === 'question' && !spec.multiple && !spec.fields?.length;
  const ok =
    (selected.length > 0 || !!text.trim() || (!spec.options?.length && values.length > 0)) && values.every((v) => v.trim());
  function submit(skip = false, items = selected) {
    if (busy || (!skip && !ok && !items.length)) return;
    respond({ ...initial, text: text.trim(), selected: items, values }, skip);
  }
  return (
    <FieldSet disabled={busy} className="flex min-w-0 flex-col gap-2.5 text-xs">
      {!!spec.options?.length && (
        <div className="flex flex-wrap gap-1.5">
          {spec.options.map((item) => (
            <Button
              key={item}
              size="xs"
              variant={selected.includes(item) ? 'default' : 'outline'}
              className="h-auto max-w-full py-1.5 text-left wrap-anywhere whitespace-normal"
              aria-pressed={selected.includes(item)}
              onClick={() => {
                if (instant) {
                  submit(false, [item]);
                  return;
                }
                pick((prev) => (prev.includes(item) ? prev.filter((v) => v !== item) : spec.multiple ? [...prev, item] : [item]));
              }}
            >
              {selected.includes(item) && <Check />}
              {item}
            </Button>
          ))}
        </div>
      )}
      {spec.fields?.map((prompt, i) => (
        <FieldLabel className={label} key={prompt}>
          {prompt}
          <Input
            maxLength={500}
            value={values[i] ?? ''}
            onChange={(e) => fill(values.map((v, j) => (i === j ? e.target.value : v)))}
          />
        </FieldLabel>
      ))}
      {spec.allowText && (
        <Textarea
          rows={2}
          aria-label="补充回答"
          maxLength={950}
          value={text}
          placeholder={spec.options?.length ? '补充说明或其他答案…' : '填写回答…'}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault();
              e.stopPropagation();
              if (ok) submit();
            }
          }}
        />
      )}
      <div className="flex flex-wrap justify-end gap-1.5">
        {cancel && (
          <Button size="xs" variant="ghost-muted" onClick={cancel}>
            取消修改
          </Button>
        )}
        {spec.skippable && spec.kind !== 'collect' && (
          <Button size="xs" variant="ghost-muted" onClick={() => submit(true)}>
            跳过
          </Button>
        )}
        {(!instant || spec.allowText) && (
          <Button size="xs" disabled={!ok} onClick={() => submit()}>
            <Send />
            {initial.at ? '保存修改' : '提交回答'}
          </Button>
        )}
      </div>
    </FieldSet>
  );
}
function AnswerLog({ card }: { card: BotCard }) {
  if (!card.answers?.length) return null;
  const { spec } = card;
  return (
    <Collapsible className="text-muted-foreground min-w-0 text-xs">
      <CollapsibleTrigger className="cursor-pointer">
        {spec.kind === 'item'
          ? card.answers.length + ' 条反馈'
          : spec.kind === 'collect'
            ? card.answers.length + ' 人已提交'
            : '查看作答记录'}
      </CollapsibleTrigger>
      <ol className="mt-2 flex min-w-0 flex-col gap-2">
        {card.answers.map((answer, i) => (
          <li className="min-w-0 wrap-anywhere" key={answer.at + '-' + i}>
            <div className="flex flex-wrap items-center gap-1.5">
              <strong className="text-foreground">
                {spec.anonymous ? '答复 ' + (i + 1) : answer.proxy ? '我代 ' + answer.person + ' 填写' : answer.person}
              </strong>
              <time>{new Date(answer.at).toLocaleString()}</time>
            </div>
            {!!answer.selected?.length && <p>{answer.selected.join('、')}</p>}
            {answer.values?.map((value, j) => (
              <p key={j}>
                {spec.fields?.[j]} · {value}
              </p>
            ))}
            {answer.text && <p className="whitespace-pre-wrap">{answer.text}</p>}
          </li>
        ))}
      </ol>
    </Collapsible>
  );
}

export function ActionCard({
  card,
  seq,
  topicId,
  scope,
  embedded = false,
}: {
  card: BotCard;
  seq: number;
  topicId: string;
  scope: BotScope;
  embedded?: boolean;
}) {
  const BotService = useService();
  const { spec, state, revision } = card;
  const { kind, people = [] } = spec;
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const [person, select] = useState(people.includes('我') ? '我' : (people[0] ?? '我'));
  const [proxy, setConfirmation] = useState<{ answer: BotAnswer; skip: boolean }>();
  const [editing, edit] = useState(false);
  const [title, name] = useState(spec.title);
  const [group, textGroup] = useState('');
  const [names, list] = useState(people.join('、'));
  const [feedback, comment] = useState('');
  const [complete, finish] = useState(false);
  const [expired, expire] = useState(() => !!spec.deadline && spec.deadline <= Date.now());
  useEffect(() => {
    if (!spec.deadline || expired) return;
    return atCardDeadline(spec.deadline, () => expire(true));
  }, [spec.deadline, expired]);
  // Successful writes normally remount the card with its next revision.
  // If the bridge loses that refresh, allow an explicit retry. The server
  // checks the original revision before accepting any second submission.
  const [saved, markSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => {
      wait(false);
      markSaved(false);
      fail('已保存，请刷新消息查看最新内容。');
      refreshBots();
    }, 6000);
    return () => clearTimeout(timer);
  }, [saved]);
  const open = state === 'open';
  const collecting = kind === 'collect';
  const answered = card.answers?.find((row) => row.person === person);
  const Icon =
    kind === 'question' ? MessageCircleQuestion : collecting ? UsersRound : kind === 'item' ? NotebookPen : ClipboardList;
  async function act(action: string, extra: Partial<BotCardRequest> = {}) {
    if (busy) return;
    wait(true);
    fail('');
    try {
      await BotService.respondToCard({
        topicId,
        seq,
        revision,
        requestId: crypto.randomUUID(),
        action,
        scope,
        answer: blank,
        ...extra,
      });
      // The parent remounts this view with the committed revision. Keep the
      // previous form disabled until then, including its attribution picker.
      setConfirmation(undefined);
      markSaved(true);
    } catch (e) {
      fail(botError(e));
      wait(false);
    } finally {
      refreshBots();
    }
  }
  function respond(answer: BotAnswer, skip: boolean, confirmed = false) {
    if (person !== '我' && !confirmed) {
      setConfirmation({ answer, skip });
      return;
    }
    void act(skip ? 'skip' : 'answer', { answer: { ...answer, person, proxy: confirmed } });
  }
  return (
    <section
      data-bot-card={kind}
      data-card-revision={revision}
      aria-busy={busy}
      aria-label={types[kind as keyof typeof types]}
      className="bg-background mt-2 flex w-full max-w-xl min-w-0 flex-col gap-3 rounded-xl border border-(--work-divider) p-3.5 text-xs"
    >
      {!embedded && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Icon className="text-muted-foreground size-4" />
            <strong>{types[kind as keyof typeof types]}</strong>
            <Badge>{open && expired ? '已截止' : (states[state] ?? state)}</Badge>
            {card.group && <span className="text-muted-foreground truncate">{card.group}</span>}
          </div>
          <p className="text-sm leading-5 font-medium wrap-anywhere">{spec.title}</p>
        </>
      )}
      {embedded && card.group && <p className="text-muted-foreground wrap-anywhere">本机分组 · {card.group}</p>}
      {!!spec.deadline && <p className="text-muted-foreground">截止于 {new Date(spec.deadline).toLocaleString()}</p>}
      {kind === 'item' && !!people.length && <p className="text-muted-foreground wrap-anywhere">负责人 · {people.join('、')}</p>}
      <AnswerLog card={card} />
      {open && kind === 'follow' && (
        <>
          <FieldLabel className={label}>
            事项名称
            <Input value={title} maxLength={240} onChange={(e) => name(e.target.value)} />
          </FieldLabel>
          <FieldLabel className={label}>
            负责人
            <Input placeholder="用顿号分隔" value={names} onChange={(e) => list(e.target.value)} />
          </FieldLabel>
          <FieldLabel className={label}>
            本机分组（可选）
            <Input value={group} maxLength={60} placeholder="留空只建事项" onChange={(e) => textGroup(e.target.value)} />
          </FieldLabel>
          <div className="flex justify-end gap-2">
            <Button variant="ghost-muted" size="xs" disabled={busy} onClick={() => void act('decline')}>
              不用了
            </Button>
            <Button
              size="xs"
              disabled={busy || !title.trim()}
              onClick={() => void act('accept', { title, group, people: splitPeople(names) })}
            >
              {group.trim() ? '分组并建事项' : '只建事项'}
            </Button>
          </div>
        </>
      )}
      {open && kind === 'item' && (
        <>
          <Textarea
            rows={2}
            aria-label="验收意见"
            placeholder="补充验收意见…"
            maxLength={950}
            value={feedback}
            onChange={(e) => comment(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <FieldLabel className={compact}>
              <Checkbox checked={complete} onCheckedChange={(v) => finish(v === true)} />
              同时标记完成
            </FieldLabel>
            <span className="text-muted-foreground ml-auto tabular-nums">{feedback.length}/950</span>
            <Button
              size="xs"
              disabled={busy || !feedback.trim()}
              onClick={() => void act('comment', { answer: { ...blank, text: feedback }, complete })}
            >
              发送反馈
            </Button>
          </div>
        </>
      )}
      {open && !expired && ['question', 'collect', 'form'].includes(kind) && (
        <>
          {!!people.length && (
            <div className={label}>
              答复人
              <SelectField
                label="答复人"
                disabled={busy}
                size="sm"
                value={person}
                options={people.map((v) => ({ value: v, label: v }))}
                change={(v) => {
                  select(v);
                  edit(false);
                }}
              />
            </div>
          )}
          {answered && !editing ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">已收到答复</span>
              {spec.allowEdit && (
                <Button size="xs" variant="outline" disabled={busy} onClick={() => edit(true)}>
                  修改答复
                </Button>
              )}
            </div>
          ) : (
            <AnswerFields
              key={person}
              spec={spec}
              busy={busy}
              initial={answered}
              respond={respond}
              cancel={editing ? () => edit(false) : undefined}
            />
          )}
        </>
      )}
      {collecting && (
        <div className="flex flex-wrap justify-end gap-1.5">
          {open && (
            <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => void act('close')}>
              关闭收集
            </Button>
          )}
          <Button size="xs" variant="outline" disabled={busy || !card.answers?.length} onClick={() => void act('summarize')}>
            交给助手汇总
          </Button>
        </div>
      )}
      {busy && (
        <p role="status" className="text-muted-foreground">
          正在更新…
        </p>
      )}
      {error && (
        <p className="text-destructive wrap-anywhere" role="alert">
          {error}
        </p>
      )}
      {proxy && (
        <Panel
          open
          onOpenChange={(v) => {
            if (!v && !busy) setConfirmation(undefined);
          }}
        >
          <PanelContent >
            <PanelHeader>
              <PanelTitle>{proxy.skip ? '代为跳过' : '确认代填'}</PanelTitle>
              <PanelDescription>
                将记录为你代「{person}」{proxy.skip ? '跳过问题' : '填写答复'}。此记录只保存在本机。
              </PanelDescription>
            </PanelHeader>
            <PanelBody>
              {error && (
                <p className="text-destructive text-xs" role="alert">
                  {error}
                </p>
              )}
            </PanelBody>
            <PanelFooter>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirmation(undefined)}>
                取消
              </Button>
              <Button size="sm" disabled={busy} onClick={() => respond(proxy.answer, proxy.skip, true)}>
                确认代答
              </Button>
            </PanelFooter>
          </PanelContent>
        </Panel>
      )}
    </section>
  );
}

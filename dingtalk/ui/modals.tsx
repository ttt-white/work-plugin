import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Button as Control } from '@/components/ui/button';
import { TargetPicker } from './target-picker';
import { useRef, useState, type ReactNode } from 'react';
import { AtSign, CircleAlert, Info, Play } from 'lucide-react';
import { Service, type Rule } from '@/service';
import {
  accountLabel,
  dateValue,
  errorText,
  modes,
  priorities,
  ruleName,
  ruleTargets,
  scopeName,
  scopes,
  subscriptionCount,
  useDesk,
  type Modal,
} from './desk';
import { Button, Dialog, Select, Toggle } from './controls';

type Options = {
  title: string;
  verb: string;
  danger?: boolean;
  disabled?: boolean;
  children: ReactNode;
  submit: () => Promise<unknown>;
  success?: string;
  after?: () => void;
};
function Sheet({ title, verb, danger, children, submit, success, disabled, after }: Options) {
  const { show, run } = useDesk();
  const [pending, setPending] = useState(false);
  const [error, fail] = useState('');
  async function save() {
    if (pending || disabled) return;
    setPending(true);
    fail('');
    let complete = true;
    await run(async () => {
      try {
        await submit();
      } catch (e) {
        complete = false;
        fail(errorText(e));
      }
    }, undefined);
    setPending(false);
    if (complete) {
      show(null);
      after?.();
      if (success) announce(success);
    }
  }
  const { toast: announce } = useDesk();
  return (
    <Dialog
      title={title}
      onSave={() => void save()}
      locked={pending}
      error={error}
      footer={(confirm) => (
        <>
          <Button disabled={pending} onClick={() => show(null)}>
            取消
          </Button>
          <Button variant={danger ? 'danger' : 'solid'} disabled={disabled} onClick={confirm} loading={pending}>
            {verb}
          </Button>
        </>
      )}
    >
      {children}
    </Dialog>
  );
}
function TaskSheet({ modal }: { modal: Extract<Modal, { kind: 'task' }> }) {
  const { state: s, open } = useDesk();
  const { task, message } = modal;
  const old = task?.draft;
  const request = message?.details?.find((item) => item.label === '事项')?.value;
  const suggested =
    request ||
    (message?.details?.some((x) => ['电话', '联系方式', '邮箱', '联系人'].includes(x.label))
      ? '跟进客户资料'
      : message?.body);
  const [title, setTitle] = useState(
    old?.title ||
      Array.from(suggested?.replace(/\s+/g, ' ') || '')
        .slice(0, 150)
        .join(''),
  );
  const [note, setNote] = useState(old?.note || '');
  const [due, setDue] = useState(dateValue(old?.due || 0));
  const [priority, rank] = useState(old?.priority || 20);
  const saveID = useRef('');
  const setDay = (n: number) => {
    const t = new Date();
    t.setDate(t.getDate() + n);
    t.setHours(18, 0, 0, 0);
    setDue(dateValue(+t));
  };
  return (
    <Sheet
      title={task ? '编辑待办' : message ? '从消息创建待办' : '新建待办'}
      verb={task ? '保存修改' : '创建待办'}
      disabled={!title.trim()}
      submit={async () => {
        saveID.current = await Service.saveTask(
          s.profile,
          task?.id || '',
          message?.id || task?.source || '',
          task?.revision || 0,
          { title: title.trim(), due: due ? new Date(due).getTime() : 0, priority, note },
        );
      }}
      after={() => open('tasks', saveID.current, 'all')}
      success={task ? '已更新待办' : '已创建本地待办'}
    >
      <Field className="field">
        <FieldLabel htmlFor="task-title">待办标题</FieldLabel>
        <Input
          id="task-title"
          data-initial
          required
          maxLength={180}
          placeholder="要做什么？"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <div className="form-pair">
        <Field className="field">
          <FieldLabel htmlFor="task-due">截止时间</FieldLabel>
          <Input id="task-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <Field className="field">
          <FieldLabel htmlFor="task-priority">优先级</FieldLabel>
          <Select
            id="task-priority"
            value={String(priority)}
            options={priorities.map((v) => [String(v.value), v.label])}
            change={(v) => rank(Number(v))}
            label="优先级"
          />
        </Field>
      </div>
      <div className="-mt-2 flex flex-wrap gap-1">
        <Button compact variant="muted" onClick={() => setDay(0)}>
          今天下班前
        </Button>
        <Button compact variant="muted" onClick={() => setDay(1)}>
          明天
        </Button>
        <Button compact variant="plain" onClick={() => setDue('')}>
          清除时间
        </Button>
      </div>
      <Field className="field">
        <FieldLabel htmlFor="task-note">备注</FieldLabel>
        <Textarea
          id="task-note"
          placeholder="补充背景或处理进度（选填）"
          rows={3}
          maxLength={4000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      {message && (
        <div className="info-note">
          <AtSign />
          <p>
            关联到 {message.sender} 在{message.origin}的消息。
          </p>
        </div>
      )}
    </Sheet>
  );
}
function CollectSheet({ trial }: { trial: boolean }) {
  const { state: s, toast, open } = useDesk();
  const [name, setName] = useState(trial ? '示例联系人' : '');
  const [body, write] = useState(trial ? '请在明天下午三点前把测试报告发给我，重点确认登录流程。' : '');
  const count = useRef(0);
  return (
    <Sheet
      title={trial ? '本地自测' : '收集消息'}
      verb={trial ? '运行自测' : '收集并识别'}
      disabled={!body.trim()}
      submit={async () => {
        count.current = await Service.collect(s.profile, name, body, trial);
      }}
      after={() => {
        open('messages');
        toast(count.current ? '已收集消息，生成 ' + count.current + ' 条待办' : '已收集消息，未识别到明确任务');
      }}
    >
      <Field className="field">
        <FieldLabel htmlFor="message-sender">发送人</FieldLabel>
        <Input
          id="message-sender"
          value={name}
          placeholder="我（可选填联系人姓名）"
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field className="field">
        <FieldLabel htmlFor="message-body">消息内容</FieldLabel>
        <Textarea
          id="message-body"
          rows={5}
          data-initial
          value={body}
          maxLength={8000}
          required
          placeholder="粘贴一条消息，例如：明天 15:00 前请把报价单发给我。"
          onChange={(e) => write(e.target.value)}
        />
      </Field>
      <div className="info-note">
        <Info />
        <p>
          在本机识别请求、日期和优先级，结果会保存在收件箱。
          {trial ? '自测任务不能同步到钉钉。' : '手动收集不会触发自动同步。'}
        </p>
      </div>
    </Sheet>
  );
}
const emptyRule: Rule = {
  id: '',
  name: '',
  kind: 'group',
  target: '',
  label: '',
  keywords: '',
  mode: 'smart',
  enabled: true,
};
function RuleSheet({ initial }: { initial?: Rule }) {
  const { state: s } = useDesk();
  const [r, edit] = useState(initial || emptyRule);
  const update = (patch: Partial<Rule>) => edit((prev) => ({ ...prev, ...patch }));
  const target = r.kind === 'sender' || r.kind === 'group';
  const selected = ruleTargets(r);
  const fallback = ruleName(r);
  const subscriptions = subscriptionCount([...s.rules.filter((rule) => rule.id !== r.id), r]);
  const overLimit = selected.length > s.streamLimit || subscriptions > s.streamLimit;
  const changeTarget = (patch: Partial<Rule>) => {
    // A generated title should track a new selection. Keep custom titles.
    if (r.name === fallback) patch.name = ruleName({ ...r, ...patch });
    update(patch);
  };
  return (
    <Sheet
      title={initial ? '编辑监听规则' : '新建监听规则'}
      verb={initial ? '保存修改' : '创建规则'}
      disabled={overLimit || (target && !selected.length)}
      submit={() => Service.saveRule(s.profile, { ...r, name: r.name.trim() || fallback })}
      success="已保存监听规则"
    >
      <Field className="field">
        <FieldLabel htmlFor="rule-scope">监听范围</FieldLabel>
        <Select
          id="rule-scope"
          options={scopes}
          label="监听范围"
          value={r.kind}
          change={(kind) => changeTarget({ kind, target: '', label: '', groups: [] })}
        />
      </Field>
      {target && (
        <TargetPicker
          key={s.profile + ':' + r.kind}
          kind={r.kind}
          selected={selected}
          change={(items) =>
            changeTarget(
              r.kind === 'group'
                ? { groups: items, target: '', label: '' }
                : { target: items[0]?.id ?? '', label: items[0]?.name ?? '', groups: [] },
            )
          }
        />
      )}
      {(overLimit || subscriptions >= s.streamLimit - 3) && (
        <p
          role={overLimit ? 'alert' : 'status'}
          className={overLimit ? 'text-xs text-danger' : 'text-xs text-muted-foreground'}
        >
          {selected.length > s.streamLimit
            ? '每条规则最多选择 ' + s.streamLimit + ' 个群聊。'
            : '启用的规则共需 ' + subscriptions + ' 个订阅，最多同时监听 ' + s.streamLimit + ' 个来源。'}
        </p>
      )}
      {r.kind.startsWith('all-') && (
        <div className="info-note warning">
          <CircleAlert />
          <p>启动后会订阅{fallback}的新消息。可用关键词限制保存范围。</p>
        </div>
      )}
      <Field className="field">
        <FieldLabel htmlFor="rule-name">规则名称</FieldLabel>
        <Input
          id="rule-name"
          placeholder={fallback}
          maxLength={48}
          value={r.name}
          onChange={(e) => update({ name: e.target.value })}
        />
      </Field>
      <Field className="field">
        <FieldLabel htmlFor="rule-keywords">关键词</FieldLabel>
        <Input
          id="rule-keywords"
          placeholder="任一词命中即收集，用逗号分隔；留空收集全部"
          maxLength={180}
          value={r.keywords}
          onChange={(e) => update({ keywords: e.target.value })}
        />
      </Field>
      <div className="field">
        待办生成方式
        <div className="mode-picker">
          {modes.map(([key, label]) => (
            <Control
              type="button"
              variant="plain"
              key={key}
              aria-pressed={r.mode === key}
              onClick={() => update({ mode: key })}
            >
              {label}
            </Control>
          ))}
        </div>
        <p className="text-xs leading-5 font-normal text-muted-foreground">
          {r.mode === 'smart'
            ? '从任务请求、用户反馈和截止时间中识别待办。'
            : r.mode === 'all'
              ? '每条匹配消息都会生成待办，适合专门的反馈群。'
              : '只放入收件箱，可在阅读消息时手动转为待办。'}
        </p>
      </div>
      <div className="flex items-center justify-between text-[13px] font-medium">
        启用规则
        <Toggle label="启用规则" checked={r.enabled} change={() => update({ enabled: !r.enabled })} />
      </div>
    </Sheet>
  );
}
function LoginSheet() {
  const { state: s, show, run, toast } = useDesk();
  const [intl, select] = useState('com');
  const [waiting, setWaiting] = useState(false);
  const ref = useRef<AbortController | null>(null);
  const [error, fail] = useState('');
  const login = async () => {
    if (waiting) return;
    const c = new AbortController();
    ref.current = c;
    setWaiting(true);
    fail('');
    let success = false;
    await run(async () => {
      try {
        await Service.login(s.profile, intl === 'io', { signal: c.signal });
        success = true;
      } catch (e) {
        if (!c.signal.aborted) fail(errorText(e));
      }
    });
    setWaiting(false);
    if (success && !c.signal.aborted) {
      show(null);
      toast('已刷新登录信息，请确认所选账号');
    }
  };
  return (
    <Dialog
      title="登录钉钉"
      onSave={() => void login()}
      locked={waiting}
      error={error}
      footer={(confirm) => (
        <>
          <Button
            onClick={() => {
              ref.current?.abort();
              show(null);
            }}
          >
            {waiting ? '取消登录' : '取消'}
          </Button>
          <Button loading={waiting} variant="solid" onClick={confirm}>
            {waiting ? '等待授权' : '打开浏览器授权'}
          </Button>
        </>
      )}
    >
      <Field className="field">
        <FieldLabel htmlFor="login-region">登录区域</FieldLabel>
        <Select
          id="login-region"
          label="登录区域"
          value={intl}
          change={select}
          disabled={waiting}
          options={[
            ['com', '钉钉（中国版）'],
            ['io', '钉钉国际版'],
          ]}
        />
      </Field>
      <p className="text-sm leading-6 text-secondary-foreground">
        {waiting
          ? '请在 110 秒内完成浏览器授权，随后会自动刷新账号。'
          : '将调用本机 dws，在默认浏览器中打开钉钉授权页。登录信息由 dws 管理。'}
      </p>
      <p className="text-xs text-muted-foreground">授权后仍需手动启动监听。</p>
    </Dialog>
  );
}
export function Modals({ modal: m }: { modal: Modal }) {
  const { state: s, open, route, show } = useDesk();
  switch (m.kind) {
    case 'transfer': {
      const hint = {
        workbench: '在工作台新建对话，将内容粘贴到输入框。',
        orchestration: '打开「编排」并选择「新建编排」，将内容粘贴到目标框。',
        automation: '在工作台输入 /ding-task 和一个空格，再粘贴内容，提交后选择「保存为自动化」。',
      }[m.destination];
      const close = () => show(null);
      return (
        <Dialog
          title="复制任务草稿"
          onSave={close}
          locked={false}
          footer={() => (
            <Button variant="solid" onClick={close}>
              关闭
            </Button>
          )}
        >
          <p className="text-sm leading-6 text-secondary-foreground">
            当前工作区无法直接打开任务。请复制下方草稿，{hint}
          </p>
          <Field className="field">
            <FieldLabel htmlFor="draft">任务草稿</FieldLabel>
            <Textarea
              id="draft"
              data-initial
              readOnly
              rows={7}
              value={m.text}
              onFocus={(e) => e.currentTarget.select()}
            />
          </Field>
          <p className="text-xs text-muted-foreground">
            可用 {/Mac/.test(navigator.platform) ? '⌘C' : 'Ctrl+C'} 复制。
          </p>
        </Dialog>
      );
    }
    case 'login':
      return <LoginSheet />;
    case 'task':
      return <TaskSheet modal={m} />;
    case 'collect':
      return <CollectSheet trial={!!m.trial} />;
    case 'rule':
      return <RuleSheet initial={m.rule} />;
    case 'confirm':
      return (
        <Sheet {...m}>
          <p className="selectable text-sm leading-6 text-secondary-foreground">{m.body}</p>
        </Sheet>
      );
    case 'start':
      return (
        <Sheet
          title="启动消息监听"
          verb="确认启动"
          submit={() => Service.start(s.profile)}
          after={() => open(route.page === 'tasks' ? 'tasks' : 'messages')}
        >
          <div className="flex items-center gap-2 text-sm font-medium">
            <Play className="size-4" />
            {accountLabel(s)}
          </div>
          <div className="review-rules">
            {s.rules
              .filter((r) => r.enabled)
              .map((r) => (
                <div key={r.id}>
                  <div className="min-w-0">
                    <p className="font-medium wrap-anywhere">{scopeName(r)}</p>
                    <p className="text-xs text-muted-foreground">
                      {r.keywords ? '含关键词 ' + r.keywords : '不限关键词'}
                    </p>
                  </div>
                  <Badge variant="secondary">{modes.find((x) => x[0] === r.mode)?.[1]}</Badge>
                </div>
              ))}
          </div>
          <div className={'info-note ' + (s.prefs.autoSync ? 'warning' : '')}>
            <Info />
            <p>
              {s.prefs.autoSync ? '已开启自动同步。新任务会写入你的钉钉个人待办。' : '消息和新任务只保存在本机。'}
              不会自动回复。关闭面板后仍会监听，停止插件或退出 Work 会结束订阅。
            </p>
          </div>
        </Sheet>
      );
  }
}

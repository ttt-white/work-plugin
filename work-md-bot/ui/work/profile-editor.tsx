import { CollapsibleTrigger } from "@/components/ui/collapsible";
import { Collapsible } from "@/components/ui/collapsible";
import { FieldSet } from "@/components/ui/field";
import { FieldLabel } from "@/components/ui/field";
import { useService } from '../service';
import { workerAgents } from '@/work/lib/orchestration';
import { botError, refreshBots } from '@/work/lib/use-bot-feed';
import { useShellFields } from '@/work/runtime';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { type BotProfile } from '@/contracts';
import { useState } from 'react';
import { agentLabel } from './shared/option-copy';
import { PanelHeader, type PanelControls } from './panel';
import { AssistantAvatar } from './assistant-avatar';
import { ConversationMenu } from './conversation-menu';
import { AgentLaunchPicker } from './shared/automations/agent-picker';

export function ProfileEditor({
  original,
  profiles,
  close,
  saved,
  controls,
  remove,
}: {
  original: BotProfile;
  profiles: BotProfile[];
  close: () => void;
  saved: (profile: BotProfile) => void;
  controls: PanelControls;
  remove: () => void;
}) {
  const BotService = useService();
  const { shell } = useShellFields('catalog', 'available');
  const [draft, set] = useState(original);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const builtin = draft.id === 'work';
  const agent = workerAgents.find((a) => a === draft.agent);
  const models = agent ? (shell.catalog[agent] ?? []) : [];
  const model = models.find((m) => m.value === draft.model);
  const update = (patch: Partial<BotProfile>) => set((prev) => ({ ...prev, ...patch }));
  async function save(disabled: boolean) {
    if (busy) return;
    wait(true);
    fail('');
    try {
      const result = await BotService.saveBot({ ...draft, disabled });
      refreshBots();
      saved(result);
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
    }
  }
  return (
    <section aria-label={draft.id ? '编辑助手' : '新建助手'} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PanelHeader
        title={draft.id ? '编辑助手' : '新建助手'}
        controls={{
          ...controls,
          close: () => {
            if (!busy) close();
          },
        }}
        menu={draft.id ? <ConversationMenu remove={remove} /> : undefined}
      />
      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3 @max-[23rem]/panel:px-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center">
            <AssistantAvatar profile={draft} />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <strong className="truncate text-sm">{draft.name || '新助手'}</strong>
            <span className="text-muted-foreground truncate text-xs">
              {agent ? agentLabel(agent) : draft.agent} · {draft.model || '选择模型'}
              {draft.effort ? ' · ' + draft.effort : ''}
            </span>
          </div>
        </div>
        <p className="text-muted-foreground text-xs leading-5">默认只读。修改配置仅影响后续派单，已派发的任务保持原配置。</p>
        <FieldSet className="grid min-w-0 gap-3 text-xs" disabled={busy}>
          <div className="grid grid-cols-[4rem_1fr] gap-3">
            <FieldLabel className="grid gap-1">
              头像
              <Input aria-label="头像" value={draft.avatar} maxLength={12} onChange={(e) => update({ avatar: e.target.value })} />
            </FieldLabel>
            <FieldLabel className="grid min-w-0 gap-1">
              名称
              <Input
                aria-label="助手名称"
                value={draft.name}
                placeholder="例如 前端助手"
                disabled={builtin}
                maxLength={40}
                onChange={(e) => update({ name: e.target.value })}
              />
            </FieldLabel>
          </div>
          <FieldLabel className="grid gap-1">
            职责
            <Textarea
              rows={4}
              aria-label="助手职责"
              value={draft.role}
              placeholder="描述擅长的工作和交付标准"
              onChange={(e) => update({ role: e.target.value })}
            />
          </FieldLabel>
          <div className="grid min-w-0 gap-1">
            智能体
            <AgentLaunchPicker
              c={{ ...draft, fast: false, surface: 'chat', allowEdits: false, extraAgentArgs: '' }}
              chatOnly
              hidePermissions
              hideFastMode
              allowedAgents={workerAgents}
              disabled={busy}
              update={({ agent, model, effort }) => {
                update({
                  ...(agent !== undefined && { agent }),
                  ...(model !== undefined && { model }),
                  ...(effort !== undefined && { effort }),
                });
              }}
            />
          </div>
          <Collapsible className="rounded-lg bg-(--work-field) p-3">
            <CollapsibleTrigger className="cursor-pointer font-medium">
              可以调用的助手 · {builtin && !draft.limitCalls ? '全部已启用' : (draft.delegates?.length ?? 0) + ' 位'}
            </CollapsibleTrigger>
            <div className="mt-2.5 flex flex-col gap-2.5">
              <p className="text-muted-foreground leading-5">限制自动分工。可以自己执行，不能调用内置协调者或建立双向关系。</p>
              {builtin && (
                <FieldLabel className="flex items-center gap-2">
                  <Checkbox
                    checked={!draft.limitCalls}
                    onCheckedChange={(v) => update({ limitCalls: v !== true, delegates: [] })}
                  />
                  自动包含所有已启用助手
                </FieldLabel>
              )}
              {(!builtin || draft.limitCalls) &&
                profiles
                  .filter((p) => p.id !== 'work' && p.id !== draft.id)
                  .map((p) => {
                    const checked = !!draft.delegates?.includes(p.id);
                    const reverse = p.delegates?.includes(draft.id);
                    return (
                      <FieldLabel className="flex min-w-0 items-center gap-2" key={p.id}>
                        <Checkbox
                          disabled={!checked && (p.disabled || !!reverse)}
                          checked={checked}
                          onCheckedChange={(on) =>
                            update({
                              delegates:
                                on === true
                                  ? [...(draft.delegates ?? []), p.id]
                                  : (draft.delegates ?? []).filter((id) => id !== p.id),
                            })
                          }
                        />
                        <span className="truncate">
                          {p.avatar} {p.name}
                        </span>
                        {(p.disabled || reverse) && (
                          <span className="text-muted-foreground">{p.disabled ? '已停用' : '已反向调用'}</span>
                        )}
                      </FieldLabel>
                    );
                  })}
            </div>
          </Collapsible>
        </FieldSet>
        {!model && <p className="text-muted-foreground text-xs">请在设置中配置本机智能体和模型，再选择可用的模型。</p>}
        {error && (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        )}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-(--work-divider) px-4 py-3">
        {!builtin && draft.id && !draft.disabled && (
          <Button className="mr-auto" variant="ghost-muted" size="sm" disabled={busy} onClick={() => void save(true)}>
            停用助手
          </Button>
        )}
        <Button variant="outline" size="sm" disabled={busy} onClick={close}>
          取消
        </Button>
        <Button size="sm" disabled={busy || !draft.name.trim() || !draft.role.trim() || !model} onClick={() => void save(false)}>
          {draft.disabled ? '保存并启用' : '保存助手'}
        </Button>
      </footer>
    </section>
  );
}

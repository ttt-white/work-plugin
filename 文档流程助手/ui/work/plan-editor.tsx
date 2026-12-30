import { FieldLegend } from "@/components/ui/field";
import { FieldSet } from "@/components/ui/field";
import { FieldLabel } from "@/components/ui/field";
import { useService } from '../service';
import { botError, refreshBots } from '@/work/lib/use-bot-feed';
import { WorktreeCatalogContext } from '@/work/lib/use-worktree-catalog';
import { useShellFields } from '@/work/runtime';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Panel, PanelContent, PanelDescription, PanelFooter, PanelTitle, PanelHeader, PanelBody } from '../panel-layout';
import { SearchPicker, type PickerItem } from '@/components/ui/search-picker';
import { SelectField } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { type BotPlan, type BotProfile, type BotScope, type BotStep, type BotSubmission } from '@/contracts';
import { FolderGit2, Play, Plus, Trash2 } from 'lucide-react';
import { useContext, useState } from 'react';

import { permissions, stepFor } from './plan';

export function PlanEditor({
  plan,
  origin,
  scope: initialScope,
  profiles,
  close,
  saved,
}: {
  plan: BotPlan;
  origin: string;
  scope: BotScope;
  profiles: BotProfile[];
  close: () => void;
  saved: (submission: BotSubmission) => void;
}) {
  const BotService = useService();
  const { shell, actions } = useShellFields('workspace', 'workspaceBusy', 'gitBusy');
  const [draft, setDraft] = useState(plan);
  const [scope, setScope] = useState(initialScope);
  const [requestId] = useState(() => crypto.randomUUID());
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const owner = profiles.find((p) => p.id === plan.coordinator.id) ?? plan.coordinator;
  const choices = profiles.filter(
    (p) =>
      !p.disabled &&
      (p.id === owner.id || (p.id !== 'work' && ((owner.id === 'work' && !owner.limitCalls) || owner.delegates?.includes(p.id)))),
  );
  const catalog = useContext(WorktreeCatalogContext);
  const workspaces = new Map<string, PickerItem>();
  function add(id: string, name: string, branch: string) {
    if (!id) return;
    const label = (name || id.split(/[\\/]/).at(-1) || id) + (branch ? ' / ' + branch : '');
    workspaces.set(id, { id, label, detail: id });
  }
  for (const p of shell.workspace.recent) add(p.path, catalog?.projectMeta[p.path]?.displayName || p.name, p.branch);
  for (const [path, tree] of catalog?.byPath ?? []) {
    add(path, catalog?.projectMeta[tree.repository.path]?.displayName || tree.repository.name, tree.branch);
  }
  if (scope.workspacePath) add(scope.workspacePath, catalog?.projectMeta[scope.projectPath]?.displayName || '', scope.branch);
  const paths = new Map([[scope.workspacePath, scope.branch]]);
  for (const [path, tree] of catalog?.byPath ?? []) {
    if (tree.repository.path === scope.projectPath) paths.set(path, tree.branch);
  }
  if (!paths.has(scope.projectPath)) paths.set(scope.projectPath, '');
  const checkouts = [...paths].map(([value, branch]) => ({
    value,
    label:
      (value === scope.workspacePath ? '话题工作区' : '工作树') + ' · ' + (branch || value.split(/[\\/]/).at(-1)) + ' · ' + value,
  }));
  const patch = (changes: Partial<BotPlan>) => setDraft((prev) => ({ ...prev, ...changes }));
  async function selectWorkspace(workspacePath: string) {
    if (busy) return;
    wait(true);
    fail('');
    try {
      const projectPath = catalog?.byPath.get(workspacePath)?.repository.path || workspacePath;
      const next = await BotService.planWorkspace({ projectPath, workspacePath, branch: '', identity: '' });
      setScope(next);
      patch({
        steps: draft.steps.map((step) => {
          const copy = { ...step, permission: 'read' };
          delete copy.target;
          return copy;
        }),
      });
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
    }
  }
  const update = (index: number, change: Partial<BotStep>) =>
    patch({ steps: draft.steps.map((step, i) => (i === index ? { ...step, ...change } : step)) });
  const remove = (index: number) =>
    patch({
      steps: draft.steps
        .filter((_, i) => i !== index)
        .map((step) => ({ ...step, dependsOn: step.dependsOn.filter((n) => n !== index).map((n) => (n > index ? n - 1 : n)) })),
    });
  async function save() {
    if (busy) return;
    wait(true);
    fail('');
    try {
      const result = await BotService.submitPlan(scope, plan.coordinator.id, draft, requestId, origin);
      refreshBots();
      saved(result);
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Panel
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <PanelContent wide>
        <PanelHeader>
          <PanelTitle>{plan.topicId ? '调整任务' : '自定义任务'}</PanelTitle>
          <PanelDescription>
            提交后自动执行。同目录编辑会自动补充依赖，更换助手或执行工作区后恢复只读。
          </PanelDescription>
        </PanelHeader>
        <PanelBody>
          <div className="scrollbar-sleek flex min-h-0 flex-col gap-3 overflow-y-auto p-1 text-xs">
            <div className="grid gap-1">
              执行工作区
              <SearchPicker
                label="执行工作区"
                value={scope.workspacePath}
                placeholder="搜索项目和工作树…"
                empty="没有匹配的项目"
                items={[...workspaces.values()]}
                missing="选择本机项目"
                change={(id) => void selectWorkspace(id)}
                actions={[
                  {
                    id: 'add',
                    label: '添加本机项目',
                    icon: <FolderGit2 />,
                    disabled: busy || shell.gitBusy || shell.workspaceBusy,
                    action: () =>
                      void actions.chooseProject((id) => {
                        catalog?.refresh();
                        void selectWorkspace(id);
                      }),
                  },
                ]}
              />
            </div>
            <FieldLabel className="grid gap-1">
              任务目标
              <Textarea
                rows={2}
                value={draft.goal}
                onChange={(e) => patch({ goal: e.target.value })}
                aria-label="任务目标"
                placeholder="这次派单需要完成什么？"
              />
            </FieldLabel>
            {draft.steps.map((step, i) => {
              const profile = choices.find((p) => p.id === step.profileId);
              const requires = step.dependsOn;
              return (
                <FieldSet key={i} className="grid min-w-0 gap-2 rounded-xl border border-(--work-divider) p-3">
                  <FieldLegend className="px-1 font-medium">任务 {i + 1}</FieldLegend>
                  <div className="flex min-w-0 items-center gap-2">
                    <SelectField
                      size="sm"
                      label={'任务 ' + (i + 1) + ' 助手'}
                      value={step.profileId}
                      placeholder="重新选择助手"
                      options={choices.map((p) => ({ value: p.id, label: p.avatar + ' ' + p.name }))}
                      change={(id) => {
                        const next = choices.find((p) => p.id === id);
                        if (next) update(i, { profileId: id, profile: next, permission: 'read' });
                      }}
                    />
                    <SelectField
                      size="sm"
                      label={'任务 ' + (i + 1) + ' 权限'}
                      value={step.permission}
                      options={Object.entries(permissions).map(([value, label]) => ({
                        value,
                        label,
                        disabled: value === 'ask' && profile?.agent === 'pi',
                      }))}
                      change={(permission) => update(i, { permission })}
                    />
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label={'移除任务 ' + (i + 1)}
                      disabled={draft.steps.length === 1}
                      onClick={() => remove(i)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                  {(paths.size > 1 || step.target) && (
                    <SelectField
                      size="sm"
                      className="w-full"
                      label={'任务 ' + (i + 1) + ' 工作区'}
                      value={step.target?.workspacePath ?? scope.workspacePath}
                      options={checkouts}
                      placeholder="重新选择工作树"
                      change={(workspacePath) => {
                        const next = { ...step, permission: 'read' };
                        if (workspacePath === scope.workspacePath) delete next.target;
                        else
                          next.target = {
                            projectPath: scope.projectPath,
                            workspacePath,
                            branch: paths.get(workspacePath) ?? '',
                            identity: '',
                          };
                        patch({ steps: draft.steps.map((value, index) => (index === i ? next : value)) });
                      }}
                    />
                  )}
                  <Textarea
                    value={step.prompt}
                    rows={2}
                    aria-label={'任务 ' + (i + 1) + ' 要求'}
                    placeholder="说明这个助手的任务和验收标准"
                    onChange={(e) => update(i, { prompt: e.target.value })}
                  />
                  <div className="text-muted-foreground flex flex-wrap items-center gap-3">
                    <FieldLabel className="flex items-center gap-1.5">
                      <Checkbox checked={step.web} onCheckedChange={(v) => update(i, { web: v === true })} />
                      需要联网
                    </FieldLabel>
                    {draft.steps.length > 1 && <span>依赖</span>}
                    {draft.steps.map((_, j) =>
                      j === i ? null : (
                        <FieldLabel className="flex items-center gap-1" key={j}>
                          <Checkbox
                            checked={requires.includes(j)}
                            aria-label={'任务 ' + (i + 1) + ' 依赖 ' + (j + 1)}
                            onCheckedChange={(v) =>
                              update(i, { dependsOn: v ? [...requires, j] : requires.filter((dep) => dep !== j) })
                            }
                          />
                          {j + 1}
                        </FieldLabel>
                      ),
                    )}
                  </div>
                </FieldSet>
              );
            })}
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              disabled={draft.steps.length >= 16 || !choices.length}
              onClick={() =>
                patch({ steps: [...draft.steps, stepFor(choices.find((p) => p.id === plan.coordinator.id) ?? choices[0]!)] })
              }
            >
              <Plus />
              添加任务 ({draft.steps.length}/16)
            </Button>
            <FieldLabel className="flex items-center gap-2">
              <Checkbox checked={draft.scheduleRequested} onCheckedChange={(v) => patch({ scheduleRequested: v === true })} />
              完成后询问是否创建只读定时任务
            </FieldLabel>
          </div>
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
        </PanelBody>
        <PanelFooter>
          <Button variant="outline" size="sm" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button
            size="sm"
            onClick={() => void save()}
            disabled={
              busy ||
              !scope.workspacePath ||
              !draft.goal.trim() ||
              draft.steps.some((step) => !step.prompt.trim() || !choices.some((p) => p.id === step.profileId))
            }
          >
            <Play />
            开始执行
          </Button>
        </PanelFooter>
      </PanelContent>
    </Panel>
  );
}

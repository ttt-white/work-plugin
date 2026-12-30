import { useState } from 'react';
import { Check, Copy, Download, FileCode2, FilePlus2, Play, Plus, RefreshCw, Save, SquareCheckBig } from 'lucide-react';
import { scriptVerdict } from './core/project.ts';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field, FieldLabel } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Empty, EmptyTitle, EmptyHeader, EmptyDescription, EmptyMedia } from '@/components/ui/empty';
import { cn } from '@/lib/class-names';
import { AlertText, Stop, type Open, type ScreenProps } from './common.tsx';
import { nextComponent } from './core/client.ts';
import {
  addVisibleCheck,
  asAsset,
  checkScript,
  editScript,
  exportFile,
  missingAssertion,
  nameOf,
  plan,
  type Format,
} from './core/trial.ts';

export function ScriptEditor({ session, state, open }: ScreenProps & { open: Open }) {
  const { draft, ticket } = state.project;
  const { script, form, format } = draft;
  const { input, issue } = plan(form);
  const [text, setText] = useState('');
  const yaml = format === 'yaml',
    busy = !!ticket || !!state.busy;
  const source = script.source;
  const fileReady = !issue && (yaml || !!script.text.trim());
  const body = yaml ? (issue ? '' : asAsset(draft).yaml) : script.text;
  const issueScript = checkScript(script.text);
  const change = (value: string) => session.edit({ ...draft, script: editScript(script, value) });
  const add = () => {
    change(addVisibleCheck(script.text, text));
    setText('');
  };
  async function copy() {
    try {
      await navigator.clipboard.writeText(exportFile(asAsset(draft)).text);
      session.note('已复制完整测试文件。');
    } catch {
      open('export');
    }
  }
  return (
    <section className="flex min-h-0 flex-col gap-4 pointer-fine:gap-3" aria-label="脚本编辑器">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={format} onValueChange={(v) => session.edit({ ...draft, format: v as Format })}>
          <TabsList aria-label="脚本格式" className="gap-1 bg-transparent p-0">
            <TabsTrigger
              value="script"
              disabled={busy}
              className="h-7 data-[state=active]:bg-secondary data-[state=active]:shadow-none"
            >
              Playwright
            </TabsTrigger>
            <TabsTrigger
              value="yaml"
              disabled={busy}
              className="h-7 data-[state=active]:bg-secondary data-[state=active]:shadow-none"
            >
              Midscene YAML
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {yaml ? (
          <Badge variant="secondary" className="rounded-md">
            未复跑
          </Badge>
        ) : source ? (
          <Badge
            variant="secondary"
            className={cn('rounded-md', script.verifiedBy && 'bg-status-success/10 text-status-success')}
          >
            {script.verifiedBy ? (
              <>
                <Check data-icon="inline-start" />V{script.version} 复跑通过
              </>
            ) : (
              <>
                V{script.version} {scriptVerdict(state.project)}
              </>
            )}
          </Badge>
        ) : null}
      </div>
      {state.busy === 'generate' && (
        <p className="flex items-center gap-2 text-sm">
          <Spinner />
          正在读取脚本草稿…
        </p>
      )}
      {yaml && <p className="trial-help">根据操作描述和通过条件生成。运行 YAML 仍会调用测试模型。</p>}
      {!yaml && !source && (
        <AlertText>
          {script.text
            ? '这份脚本未关联当前任务。通过新的 AI 试跑后，才能复跑。新试跑将生成新稿，请先另存已有修改。'
            : 'AI 试跑通过后，会根据实际操作生成 Playwright 脚本。你也可以手写脚本，或先保存 Midscene YAML。'}
        </AlertText>
      )}
      {!yaml && source && state.generationError && (
        <AlertText>
          草稿读取失败 · {state.generationError} 可重读、手写脚本或保留 YAML。
          {!script.text && (
            <div className="mt-1 flex flex-wrap gap-1">
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void session.generate()}>
                <RefreshCw data-icon="inline-start" />
                重新读取
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => change("throw new Error('请补充操作步骤')\n\n" + missingAssertion)}
              >
                <FilePlus2 data-icon="inline-start" />
                手动补写
              </Button>
            </div>
          )}
        </AlertText>
      )}
      {yaml && issue ? (
        <Empty className="border py-10">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileCode2 />
            </EmptyMedia>
            <EmptyTitle>待补充试跑任务</EmptyTitle>
            <EmptyDescription>{issue}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <Field className="trial-field">
            <FieldLabel htmlFor="caseName">用例名称</FieldLabel>
            <Input
              id="caseName"
              maxLength={88}
              disabled={busy}
              value={draft.name}
              placeholder={nameOf(input.steps)}
              onChange={(e) => session.edit({ ...draft, name: e.target.value, savedYaml: undefined })}
            />
          </Field>
          <Field className="min-w-0 gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="scriptBody">
                {yaml ? 'YAML 预览' : '脚本正文'}
              </FieldLabel>
              <Button variant="ghost-muted" size="xs" disabled={!fileReady} onClick={() => void copy()}>
                <Copy data-icon="inline-start" />
                复制完整文件
              </Button>
            </div>
            <Textarea
              id="scriptBody"
              value={body}
              readOnly={yaml}
              disabled={busy}
              variant="code"
              rows={12}
              maxLength={90000}
              autoComplete="off"
              spellCheck={false}
              className="h-[clamp(12rem,35dvh,26rem)] min-h-36 resize-y rounded-lg bg-muted/35 text-xs leading-5 shadow-none md:text-xs"
              placeholder="// 在此编写 Playwright 操作和断言。入口网址会自动打开。"
              onChange={(e) => {
                if (!yaml) change(e.target.value);
              }}
            />
            {!yaml && !!script.text && issueScript && (
              <p className="text-xs text-status-warning-text" role="status">
                {issueScript}
              </p>
            )}
            {!yaml && (
              <p className="trial-help">复跑时会自动打开入口网址。导出的 .spec.ts 文件包含测试入口和首次导航。</p>
            )}
          </Field>
          {!yaml && (
            <Field className="trial-field">
              <FieldLabel htmlFor="checkText">
                <SquareCheckBig className="size-3.5" aria-hidden />
                可见文本断言
              </FieldLabel>
              <div className="flex items-center gap-2">
                <Input
                  id="checkText"
                  className="h-8"
                  maxLength={500}
                  value={text}
                  placeholder="页面上应出现的文字"
                  disabled={busy}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      add();
                    }
                  }}
                />
                <Button size="sm" variant="outline" disabled={busy || !text.trim()} onClick={add}>
                  <Plus data-icon="inline-start" />
                  补入断言
                </Button>
              </div>
            </Field>
          )}
        </>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <Button size="sm" variant="outline" disabled={!fileReady || busy} onClick={() => open('save')}>
          <Save data-icon="inline-start" />
          另存用例
        </Button>
        <Button size="sm" variant="outline" disabled={!fileReady || busy} onClick={() => open('export')}>
          <Download data-icon="inline-start" />
          导出
        </Button>
        <div className="ml-auto">
          {ticket ? (
            <Stop session={session} state={state} />
          ) : (
            !yaml && (
              <Button
                size="sm"
                disabled={busy || !source || !!issue || !!issueScript || !session.api.supportsRuns()}
                onClick={() => {
                  if (
                    session.api.has('testing.runtime.status') &&
                    nextComponent(state.runtime, form.browser, state.library.video)
                  ) {
                    open('environment');
                    return;
                  }
                  void session.preview(true);
                }}
              >
                <Play data-icon="inline-start" />
                复跑脚本
              </Button>
            )
          )}
        </div>
      </div>
    </section>
  );
}

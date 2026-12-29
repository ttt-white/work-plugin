import { useEffect, useRef, useState } from 'react';
import { Check, Cpu, RefreshCw } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { WorkModelPicker } from '@/components/ui/work-model-picker';
import { Spinner } from '@/components/ui/spinner';
import { call, errorText, local, modelKey, type Preference } from '@/lib/kb';
import { supportsLinkedModel, supportsModelStream, unavailable, workModels } from '@/lib/work-model';
import type { KnowledgeModel } from '../src/sdk.ts';

const keyOf = (m: {agent:string;model:string}) => JSON.stringify([m.agent,m.model]);

export function ModelSettings({current, available, refresh}: {
  current: Preference; available: boolean; refresh: () => Promise<void>;
}) {
  const currentKey = modelKey(current);
  const [lastSaved, setLastSaved] = useState(currentKey);
  const [source, setSource] = useState(current.source);
  const [selected, setSelected] = useState(current.source === 'work' ? keyOf(current) : 'local');
  const [effort, setEffort] = useState(current.source === 'work' ? current.effort : undefined);
  const [models, setModels] = useState<KnowledgeModel[]>([]);
  const [loading, setLoading] = useState(false), [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0), [failure, setFailure] = useState('');
  const section = useRef<HTMLElement>(null);
  const refreshNext = useRef(false);
  const work = source === 'work';
  const model = models.find(m => keyOf(m) === selected);
  const next: Preference | undefined = !work ? local : model && {source:'work', agent:model.agent, model:model.model, ...(effort && {effort})};
  const changed = next && modelKey(next) !== currentKey;

  // Preserve the focused controls when either view saves a new selection.
  if (currentKey !== lastSaved) {
    setLastSaved(currentKey);
    setSource(current.source);
    setSelected(current.source === 'work' ? keyOf(current) : 'local');
    setEffort(current.source === 'work' ? current.effort : undefined);
    setFailure('');
  }

  useEffect(() => {
    if (!work || !available) return;
    let active = true;
    setLoading(true);
    setFailure('');
    const refreshCatalog = refreshNext.current;
    refreshNext.current = false;
    workModels(refreshCatalog).then(list => {
      if (!active) return;
      setModels(list);
      // Never silently replace a removed model with a different account or provider.
      const first = list.find(m => m.default) ?? list[0];
      if (first) setSelected(key => key === 'local' ? keyOf(first) : key);
    }).catch(() => {
      if (active) { setModels([]); setFailure('无法读取 Work 模型，请检查登录状态后刷新。'); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [work, available, reload]);

  async function apply() {
    if (!next) return;
    setSaving(true);setFailure('');
    try {
      await call('configure', next);
      await refresh();
      section.current?.scrollIntoView({block:'start'});
    }
    catch (e) { setFailure(errorText(e)); }
    finally { setSaving(false); }
  }

  return <section ref={section} className="min-w-0 scroll-mt-4 space-y-3" aria-label="检索模型设置">
    <h3 className="flex items-center gap-2 font-medium"><Cpu className="size-4"/>检索模型</h3>
    <FieldGroup className="gap-3">
      <Field className="gap-1.5">
        <FieldLabel htmlFor="kb-source" className="text-xs">模型来源</FieldLabel>
        <SelectField id="kb-source" label="模型来源" value={source} disabled={saving}
          options={{local:'本地模型',work:'Work 宿主模型'}}
          change={v=>{setSource(v==='work'?'work':'local');setFailure('');}}/>
      </Field>
      {work && available && <Field className="min-w-0 gap-1.5">
        <FieldLabel htmlFor="kb-model" className="text-xs">Work 模型</FieldLabel>
        <div className="flex min-w-0 items-center gap-1">
          <WorkModelPicker id="kb-model" label="Work 模型" value={selected} effort={effort} change={(key,level)=>{setSelected(key);setEffort(level);setFailure('');}}
            className="w-0 flex-1" disabled={loading||saving||!models.length}
            models={models.map(m=>({...m,value:keyOf(m),label:m.agent+' · '+(m.label||m.model)}))}
            placeholder={loading?'读取模型中…':models.length?'请选择可用模型':'暂无可用模型'}/>
          <Button size="icon-toolbar" variant="ghost-muted" disabled={loading||saving} aria-label="刷新模型列表" title="刷新模型列表" onClick={()=>{refreshNext.current=true;setReload(n=>n+1);}}>
            {loading?<Spinner data-icon="inline-start"/>:<RefreshCw data-icon="inline-start"/>}
          </Button>
        </div>
        {model && model.label!==model.model && <p className="text-xs break-all text-muted-foreground">{model.model}</p>}
        {!loading && !failure && !model && <p role="status" className="text-xs leading-5 text-status-warning">
          {models.length?'原模型已不可用，请重新选择。':'请先在 Work 配置并登录智能体，再刷新模型列表。'}
        </p>}
      </Field>}
    </FieldGroup>
    <p className="text-xs leading-5 text-muted-foreground">{work
      ? '智能问答和检索会将问题与候选原文发给所选模型，追问可能附上上一问的摘录。云端调用可能消耗额度。'
      : '在本机完成检索和问答。缺少本地模型时仍可检索原文。'}全文搜索始终在本机运行。</p>
    {work && available && <p className="text-xs leading-5 text-muted-foreground">{supportsModelStream()
      ? supportsLinkedModel() ? '已连接 Work 流式接口。应用后直接使用所选模型。' : '已连接 Work 流式接口。当前 Work 仍需逐次确认。'
      : '当前 Work 使用旧版检索接口，支持模型返回后显示答案。'}</p>}
    {work && !available && <Alert><AlertDescription>{unavailable}</AlertDescription></Alert>}
    {failure && <Alert variant="destructive"><AlertDescription>{failure}</AlertDescription></Alert>}
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs text-muted-foreground">整页与侧栏共用</span>
      <Button size="sm" variant={changed?'default':'outline'} disabled={saving||!changed||(work && (!available||loading))} onClick={()=>void apply()}>
        {saving?<Spinner data-icon="inline-start"/>:next && !changed && <Check data-icon="inline-start"/>}
        {saving?'切换中':next && !changed?'已应用':'应用设置'}
      </Button>
    </div>
  </section>;
}

import { useEffect, useId, useState } from 'react';
import { PlugZap } from 'lucide-react';
import { ActionPopover } from '@/components/ui/action-popover';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/select';
import type { ConnectionInfo } from '../shared/connection.ts';
import { api, message, request } from './bridge.ts';
import { Loading, Problem } from './common.tsx';

function Settings({ source, close, saved }: { source: string; close: () => void; saved: () => void }) {
  const id = useId();
  const [settings, setSettings] = useState<ConnectionInfo>();
  const [mode, setMode] = useState<'local' | 'plugin'>('plugin');
  const [url, setURL] = useState('');
  const [authorization, setAuthorization] = useState('');
  const [clearAuthorization, clear] = useState(false);
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fail('');
    void request('connection', {}, controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return;
        setSettings(value);
        setMode(value.mode);
        setURL(value.url);
      },
      (e) => { if (!controller.signal.aborted) fail(message(e)); },
    );
    return () => controller.abort();
  }, [version]);
  async function save() {
    setBusy(true);
    fail('');
    try {
      await request('configure', mode === 'local' ? { mode } : { mode, url, authorization, clearAuthorization });
      setAuthorization('');
      saved();
      close();
    } catch (e) { fail(message(e)); }
    finally { setBusy(false); }
  }
  return <ActionPopover title="Jenkins 连接设置" close={close} locked={busy}
    description={source === '示例' ? '当前为模拟数据。' : source ? '当前连接来自 ' + source + '。' : '配置 MCP 后连接 Jenkins。'}>
    {!settings && !error && <Loading text="正在读取连接设置" />}
    {error && <Problem text={error} retry={!settings ? () => retry((v) => v + 1) : undefined} />}
    {settings && <FieldGroup>
      <Field>
        <FieldLabel htmlFor={id + '-mode'}>配置来源</FieldLabel>
        <SelectField id={id + '-mode'} label="配置来源" value={mode} disabled={busy}
          options={{ plugin: '插件内配置', local: '读取本机配置' }}
          change={(value) => { setMode(value as typeof mode); fail(''); }} />
      </Field>
      {mode === 'plugin' ? <>
        <Field>
          <FieldLabel htmlFor={id + '-url'}>MCP 地址</FieldLabel>
          <Input id={id + '-url'} value={url} onChange={(e) => setURL(e.target.value)}
            placeholder="https://example.com/mcp" maxLength={2048} disabled={busy} autoComplete="off" spellCheck={false} />
          <FieldDescription className="text-xs">使用 Streamable HTTP；远程地址需 HTTPS，本机回环地址可用 HTTP。</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={id + '-auth'}>Authorization（可选）</FieldLabel>
          <Input id={id + '-auth'} type="password" value={authorization} onChange={(e) => setAuthorization(e.target.value)}
            placeholder={settings.hasAuthorization ? '已保存；留空保留同一地址的授权' : '例如 Bearer …'}
            maxLength={8192} disabled={busy || clearAuthorization} autoComplete="off" spellCheck={false} />
          <FieldDescription className="text-xs">填写完整授权值。凭据保存在本插件私有存储中，不会回填到面板。</FieldDescription>
        </Field>
        {settings.hasAuthorization && <Field orientation="horizontal">
          <Checkbox id={id + '-clear'} checked={clearAuthorization} disabled={busy}
            onCheckedChange={(value) => clear(value === true)} />
          <FieldLabel htmlFor={id + '-clear'}>清除已保存的授权</FieldLabel>
        </Field>}
      </> : <p className="text-muted-foreground text-xs leading-5">依次读取 Codex 和 Pi 的用户级 Jenkins MCP 配置。选择插件内配置可独立填写地址和授权。</p>}
      <p className="text-muted-foreground text-xs leading-5">连接需在插件详情信任并启动 Worker（Node.js 24+）。更改后会重新加载流水线，已有自动化需重新核对连接授权。</p>
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={close}>取消</Button>
        <Button size="sm" disabled={busy || !api.host.has('plugin.request') || (mode === 'plugin' && !url.trim())} onClick={() => void save()}>
          {busy ? '正在保存' : '保存并重新连接'}
        </Button>
      </div>
    </FieldGroup>}
  </ActionPopover>;
}
export function ConnectionSettings({ source, saved }: { source: string; saved: () => void }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button onClick={() => setOpen(true)} variant="ghost-muted" size="toolbar" aria-label="Jenkins 连接设置" className="gap-1.5 px-1.5 font-normal">
      {source ? <span className="bg-status-success size-1.5 rounded-full" /> : <PlugZap data-icon="inline-start" />}
      <span>{source === '示例' ? '模拟数据' : 'Jenkins'}</span>
    </Button>
    {open && <Settings source={source} close={() => setOpen(false)} saved={saved} />}
  </>;
}

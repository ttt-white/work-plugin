import { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { PluginService, type Manifest, type PluginRef } from '../../mygo';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { SelectField } from '../ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { activePlugins, hasGrant } from './model';
import { usePlugins } from './client';

// Only this trusted Work component can receive a one-use ticket, private media
// URL, username, password or model key. None are placed into the iframe port.
type Review = { webTicket: string; review: { title: string; detail: string; form: '' | 'login' | 'model' } };
type Media = { webMedia: string; offsetMs: number };
type Values = Record<string, string>;
type Pending = { data: Review | Media; finish: (fields?: Values) => void };
const families = /* model families */ ['gpt-5', 'gpt-6', 'qwen3-vl', 'gemini'];
function WebDialog({ pending: { data, finish }, scope, manifest }: { pending: Pending; scope: PluginRef; manifest: Manifest }) {
  const [fields, set] = useState<Values>({ protocol: 'openai-chat', family: families[0]! });
  const [mediaProblem, problem] = useState('');
  const review = 'webTicket' in data ? data.review : null;
  const login = review?.form === 'login',
    model = review?.form === 'model';
  const valid = login
    ? !!fields['username']?.trim() && !!fields['password']
    : model
      ? !!fields['baseURL']?.trim() && !!fields['name']?.trim() && !!fields['key']?.trim()
      : true;
  function field(key: string, label: string, secret = false) {
    return (
      <div className="grid gap-1.5">
        <span className="text-xs font-medium">{label}</span>
        <Input
          aria-label={label}
          type={secret ? 'password' : 'text'}
          value={fields[key] ?? ''}
          spellCheck={false}
          autoComplete={secret ? 'new-password' : 'off'}
          onChange={(e) => set({ ...fields, [key]: e.target.value })}
        />
      </div>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) finish();
      }}
    >
      <DialogContent
        data-plugin-review="web"
        className="plugin-security-chrome scrollbar-sleek max-h-[90dvh] max-w-2xl gap-4 overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-6 text-base font-semibold">
            <ShieldCheck className="size-4" />
            {review?.title ?? '查看网页测试录屏'}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground text-xs leading-5 wrap-anywhere">
            {manifest.name} · {manifest.key} · {manifest.version}
            <br />
            {scope.project}
          </DialogDescription>
        </DialogHeader>
        {review && (
          <pre
            className="scrollbar-sleek bg-muted max-h-[48dvh] overflow-auto rounded-lg p-3 font-mono text-xs leading-5 whitespace-pre-wrap wrap-anywhere"
            dir="ltr"
          >
            {review.detail}
          </pre>
        )}
        {login && (
          <>
            {field('username', '测试账号')}
            {field('password', '密码', true)}
          </>
        )}
        {model && (
          <>
            {field('baseURL', '模型服务地址')}
            {field('name', '模型 ID')}
            <div className="grid gap-2 sm:grid-cols-2">
              <SelectField
                label="服务协议"
                value={fields['protocol']!}
                options={{ 'openai-chat': 'OpenAI 兼容', 'openai-responses': 'Responses' }}
                change={(protocol) =>
                  set({ ...fields, protocol, ...(protocol === 'openai-responses' ? { family: 'gpt-5' } : {}) })
                }
              />
              <SelectField
                label="模型类型"
                value={fields['family']!}
                options={families
                  .filter((name) => fields['protocol'] !== 'openai-responses' || ['gpt-5', 'gpt-6'].includes(name))
                  .map((value) => ({ value, label: value }))}
                change={(family) => set({ ...fields, family })}
              />
            </div>
            {field('key', 'API 密钥', true)}
          </>
        )}
        {(model || login) && <p className="text-muted-foreground text-xs">密钥或密码仅交给本机安全存储，插件无法读取。</p>}
        {'webMedia' in data && (
          <>
            <video
              controls
              preload="metadata"
              className="max-h-[58dvh] w-full rounded-lg"
              src={data.webMedia}
              onLoadedMetadata={(e) => {
                const video = e.currentTarget;
                if (data.offsetMs > 0 && video.duration > data.offsetMs / 1000) video.currentTime = data.offsetMs / 1000;
                else if (data.offsetMs > 0) problem('无法定位所选步骤，录屏将从头开始。');
              }}
              onError={() => problem('当前系统无法播放这份录屏，仍可查看步骤与截图。')}
            />
            {mediaProblem && <p className="text-muted-foreground text-xs">{mediaProblem}</p>}
          </>
        )}
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={() => finish()}>
            {review ? '取消' : '关闭'}
          </Button>
          {review && (
            <Button
              size="sm"
              disabled={!valid}
              onClick={() =>
                finish(login ? { username: fields['username']!, password: fields['password']! } : model ? fields : {})
              }
            >
              确认{review.title.replace(/^确认/, '')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
export function useWebReview(visible: boolean, scope: PluginRef, manifest: Manifest) {
  const [pending, show] = useState<Pending>();
  const active = useRef<Pending | undefined>(undefined);
  const { snapshot } = usePlugins();
  const install = activePlugins(snapshot).find(
    (i) => i.current.manifest.key === scope.key && i.current.manifest.hash === scope.hash,
  );
  const granted =
    !!install &&
    snapshot?.epoch === scope.epoch &&
    snapshot.identity === scope.identity &&
    hasGrant(install, scope, 'testing:web');
  const dismiss = useCallback(() => active.current?.finish(), []);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) dismiss();
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      dismiss();
    };
  }, [dismiss]);
  useEffect(() => {
    if (!pending) return;
    if (!visible || !granted) dismiss();
  }, [pending, granted, dismiss, visible]);
  const review = useCallback(
    async (current: PluginRef, instance: string, method: string, response: unknown, live: () => boolean) => {
      if (!response || typeof response !== 'object' || !('webMedia' in response || 'webTicket' in response)) return response;
      const data = response as Review | Media;
      if (!live() || active.current || ('webMedia' in data && method !== 'testing.replay.openVideo'))
        throw Error('审阅已失效或已有待确认操作');
      const fields = await new Promise<Values | undefined>((resolve) => {
        const state: Pending = {
          data,
          finish: (value) => {
            if (active.current !== state) return;
            window.clearTimeout(timer);
            active.current = undefined;
            show(undefined);
            resolve(value);
          },
        };
        const timer = window.setTimeout(() => state.finish(), 'webMedia' in data ? 30 * 60 * 1000 : 175000);
        active.current = state;
        show(state);
      });
      if ('webMedia' in data) return { opened: true };
      const allow = fields !== undefined && live();
      const raw = JSON.stringify({ ticket: data.webTicket, allow, ...(allow && data.review.form ? { private: fields } : {}) });
      const result = await PluginService.frameCall(current, 'leftSidebar', instance, 'work.reviewWebTest', raw);
      if (!allow || !live()) throw Error('网页测试审阅已取消');
      return JSON.parse(result) as unknown;
    },
    [],
  );
  return {
    granted,
    review,
    dismiss,
    dialog: pending && (
      <WebDialog
        key={'webMedia' in pending.data ? 'media' : pending.data.webTicket}
        pending={pending}
        scope={scope}
        manifest={manifest}
      />
    ),
  };
}

// Only the trusted Work renderer receives tickets, entered secrets and native review details.
import { useCallback, useEffect, useRef, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { PluginService, type Manifest, type PluginRef } from '../../mygo'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { activePlugins, hasGrant } from './model'
import { usePlugins } from './client'
type Review = { apiReview: true; ticket: string; title: string; detail: string; form: '' | 'model' | 'file' | 'login' | 'secret' }
type Pending = { review: Review; finish: (answer?: string) => void }
function APIReview({ data: { review: r, finish }, manifest, scope }: { data: Pending; manifest: Manifest; scope: PluginRef }) {
  const [secret, enter] = useState(''),
    [name, edit] = useState(''),
    [url, setURL] = useState('')
  const login = r.form === 'login',
    model = r.form === 'model',
    needValue = login || model || r.form === 'secret'
  const ready =
    (!needValue || !!secret.trim()) && (!(login || model) || !!name.trim()) && (!model || /^https?:\/\//.test(url.trim()))
  function accept() {
    if (!ready) return
    if (login) finish(JSON.stringify({ username: name.trim(), password: secret }))
    else if (model)
      finish(JSON.stringify({ baseURL: url.trim(), name: name.trim(), protocol: 'openai', key: secret, family: '' }))
    else finish(r.form === 'secret' ? secret : '')
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) finish()
      }}
    >
      <DialogContent
        className="plugin-security-chrome scrollbar-sleek max-h-[90dvh] max-w-2xl gap-4 overflow-y-auto"
        data-plugin-review="testing.api"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-6 text-base font-semibold">
            <ShieldCheck className="size-4" />
            {r.title}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground text-xs leading-5 wrap-anywhere">
            {manifest.name} · {manifest.key} · {manifest.version}
            <br />
            {scope.project}
          </DialogDescription>
        </DialogHeader>
        <pre
          tabIndex={0}
          className="scrollbar-sleek bg-muted max-h-[52dvh] min-w-0 overflow-auto rounded-lg p-3 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap"
        >
          <bdi>{r.detail}</bdi>
        </pre>
        {model && (
          <Input
            aria-label="模型服务地址"
            placeholder="模型服务地址"
            value={url}
            onChange={(e) => setURL(e.target.value)}
            autoComplete="off"
          />
        )}
        {(login || model) && (
          <Input
            aria-label={login ? '测试账号' : '模型名称'}
            placeholder={login ? '测试账号' : '模型名称'}
            value={name}
            onChange={(e) => edit(e.target.value)}
            autoComplete="off"
          />
        )}
        {needValue && (
          <Input
            aria-label={login ? '测试密码' : '密钥'}
            type="password"
            autoComplete="new-password"
            placeholder={login ? '测试密码' : '密钥'}
            value={secret}
            onChange={(e) => enter(e.target.value)}
          />
        )}
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={() => finish()}>
            取消
          </Button>
          <Button size="sm" disabled={!ready} onClick={accept}>
            {r.form === 'file' ? '选择文件' : '仅确认本次'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
export function useAPIReview(visible: boolean, scope: PluginRef, manifest: Manifest) {
  const [pending, set] = useState<Pending>(),
    ref = useRef<Pending | undefined>(undefined)
  const { snapshot } = usePlugins()
  const install = activePlugins(snapshot).find(
    (i) => i.current.manifest.key === scope.key && i.current.manifest.hash === scope.hash,
  )
  const granted =
    !!install &&
    snapshot?.epoch === scope.epoch &&
    snapshot.identity === scope.identity &&
    hasGrant(install, scope, 'testing:api')
  const dismiss = useCallback(() => ref.current?.finish(), [])
  useEffect(() => () => dismiss(), [dismiss])
  useEffect(() => {
    if (!pending) return
    if (!visible || !granted) dismiss()
    const timer = window.setTimeout(dismiss, 155000)
    return () => window.clearTimeout(timer)
  }, [pending, visible, granted, dismiss])
  const review = useCallback(async (nonce: string, response: unknown, current: () => boolean) => {
    const r = response as Review
    if (!r?.apiReview) return response
    if (!r.ticket || ref.current || !current()) throw Error('接口测试审阅已失效')
    const choice = await new Promise<string | undefined>((resolve) => {
      const item: Pending = {
        review: r,
        finish: (answer) => {
          if (ref.current !== item) return
          ref.current = undefined
          set(undefined)
          resolve(answer)
        },
      }
      ref.current = item
      set(item)
    })
    const ok = choice !== undefined && current() && !document.hidden
    const result = await PluginService.resolveAPIReview(nonce, r.ticket, ok ? choice : '', ok)
    if (!ok || !current()) throw Error('接口测试审阅已取消')
    return JSON.parse(result) as unknown
  }, [])
  return {
    dismiss,
    review,
    granted,
    dialog: pending && <APIReview key={pending.review.ticket} data={pending} manifest={manifest} scope={scope} />,
  }
}

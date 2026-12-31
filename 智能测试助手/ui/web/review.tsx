import { useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { Panel, PanelContent, PanelHeader, PanelTitle, PanelDescription, PanelBody, PanelFooter } from '../panel-layout';

import { Reviews, type Review, type Values } from './reviews.ts';

const families = ['gpt-5', 'gpt-6', 'qwen3-vl', 'gemini'];
function ReviewForm({ review, reviews }: { review: Review; reviews: Reviews }) {
  const [fields, set] = useState<Values>({ protocol: 'openai-chat', family: 'gpt-5' });
  const login = review.form === 'login', model = review.form === 'model';
  const valid = login ? !!fields.username?.trim() && !!fields.password
    : model ? !!fields.baseURL?.trim() && !!fields.name?.trim() && !!fields.key?.trim() : true;
  function field(key: string, label: string, secret = false) {
    return <Field><FieldLabel htmlFor={'review-' + key}>{label}</FieldLabel><Input id={'review-' + key}
      type={secret ? 'password' : 'text'} value={fields[key] ?? ''} spellCheck={false}
      autoComplete={secret ? 'new-password' : 'off'} onChange={(event) => set({ ...fields, [key]: event.target.value })} /></Field>;
  }
  return <Panel open onOpenChange={(open) => { if (!open) reviews.answer(); }}>
    <PanelContent data-plugin-review="web">
      <PanelHeader><PanelTitle>{review.title}</PanelTitle><PanelDescription>请核对本次操作及目标范围</PanelDescription></PanelHeader>
      <PanelBody>
        <pre className="rounded-lg bg-muted p-3 text-xs leading-5 whitespace-pre-wrap wrap-anywhere">{review.detail}</pre>
        {login && <>{field('username', '测试账号')}{field('password', '密码', true)}</>}
        {model && <>{field('baseURL', '模型服务地址')}{field('name', '模型 ID')}
          <SelectField label="服务协议" value={fields.protocol!} options={{ 'openai-chat': 'OpenAI 兼容', 'openai-responses': 'Responses' }}
            change={(protocol) => set({ ...fields, protocol, ...(protocol === 'openai-responses' ? { family: 'gpt-5' } : {}) })} />
          <SelectField label="模型类型" value={fields.family!} options={families.filter((name) => fields.protocol !== 'openai-responses' || ['gpt-5', 'gpt-6'].includes(name)).map((value) => ({ value, label: value }))}
            change={(family) => set({ ...fields, family })} />
          {field('key', 'API 密钥', true)}</>}
        {(model || login) && <p className="text-xs leading-5 text-muted-foreground">凭据保存在当前项目的插件私有目录中。插件执行器可以读取这些凭据，请使用专用测试账号与密钥。</p>}
      </PanelBody>
      <PanelFooter><Button variant="outline" onClick={() => reviews.answer()}>取消</Button><Button disabled={!valid} onClick={() => reviews.answer(login ? { username: fields.username!, password: fields.password! } : model ? fields : {})}>确认</Button></PanelFooter>
    </PanelContent>
  </Panel>;
}
export function ReviewHost({ reviews }: { reviews: Reviews }) {
  const review = useSyncExternalStore(reviews.subscribe, reviews.snapshot);
  return review ? <ReviewForm key={review.ticket} review={review} reviews={reviews} /> : null;
}

import { Button as Control } from '@/components/ui/button';
import { Check, LoaderCircle, RotateCw, X } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Target } from '@/service';
import { useTargetDirectory } from './target-directory';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { cn } from '@/lib/class-names';

// Mount a full directory page. For larger lists only rendering is incremental,
// indexing and filtering always include every loaded group.
const batchSize = 200;
const shortId = (id: string) => (id.length > 10 ? '…' + id.slice(-6) : id);

export function TargetPicker({
  kind,
  selected,
  change,
}: {
  kind: string;
  selected: Target[];
  change: (list: Target[]) => void;
}) {
  const group = kind === 'group',
    noun = group ? '群聊' : '联系人';
  const [term, setTerm] = useState('');
  const [composing, compose] = useState(false);
  const [open, setOpen] = useState(true);
  const [visible, setVisible] = useState(batchSize);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { canRead, demo, q, filtered, count, more, listing, refreshing, loading, error, retry, refresh } =
    useTargetDirectory(kind, term, composing);
  const empty = !filtered.length;
  const search = (text: string) => {
    setTerm(text);
    setVisible(batchSize);
    if (list.current) list.current.scrollTop = 0;
  };
  const toggle = (t: Target) => {
    const exists = selected.some((row) => row.id === t.id);
    if (group) change(exists ? selected.filter((x) => x.id !== t.id) : [...selected, t]);
    else {
      change([t]);
      search('');
      setOpen(false);
    }
  };
  const reset = () => {
    search('');
    setOpen(true);
    input.current?.focus();
  };
  return (
    <div className="field min-w-0" data-target-kind={kind}>
      <div className="flex items-center justify-between gap-2">
        <span>
          {noun}
          {group ? '（可多选）' : ''}
        </span>
        {group && !!selected.length && (
          <div className="flex items-center gap-2 text-xs font-normal text-muted-foreground" aria-live="polite">
            已选 {selected.length} 个群
            <Control type="button" variant="plain" className="hover:underline" onClick={() => change([])}>
              清空
            </Control>
          </div>
        )}
      </div>
      {!!selected.length && (
        <div className="flex max-h-20 flex-wrap gap-1.5 overflow-auto" aria-label={'已选' + noun}>
          {selected.map((t) => (
            <Control
              type="button"
              variant="plain"
              key={t.id}
              title={t.name + ' · ' + t.id}
              aria-label={'移除 ' + t.name}
              className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md bg-accent py-1 pr-1.5 pl-2 text-xs font-normal text-accent-foreground hover:bg-border"
              onClick={() => {
                change(selected.filter((x) => x.id !== t.id));
                if (!group) reset();
              }}
            >
              <span className="truncate">{t.name}</span>
              <X aria-hidden className="size-3.5 text-muted-foreground" />
            </Control>
          ))}
        </div>
      )}
      {canRead ? (
        <Command
          label={'选择' + noun}
          className="target-picker h-auto border border-input font-normal focus-within:border-ring"
          shouldFilter={false}
          loop
          vimBindings={false}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape' && (open || term)) {
              e.preventDefault();
              e.stopPropagation();
              if (term) reset();
              else setOpen(false);
            }
            if (!open && ['ArrowDown', 'Enter'].includes(e.key)) {
              e.preventDefault();
              setOpen(true);
            }
          }}
        >
          <CommandInput
            ref={input}
            aria-label={'搜索' + noun}
            aria-expanded={open}
            variant="picker"
            maxLength={80}
            placeholder={group ? '搜索群名或群 ID' : '搜索姓名或联系人 ID'}
            value={term}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onCompositionStart={() => compose(true)}
            onCompositionEnd={() => compose(false)}
            onValueChange={(v) => {
              search(v);
              setOpen(true);
            }}
            trailing={
              loading && !term && !group ? (
                <LoaderCircle aria-label="正在加载" className="size-3.5 animate-spin text-muted-foreground" />
              ) : term ? (
                <Control
                  type="button"
                  variant="plain"
                  aria-label={'清空' + noun + '搜索'}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={reset}
                >
                  <X className="size-4 text-muted-foreground" />
                </Control>
              ) : null
            }
          />
          {open && (
            <CommandList
              ref={list}
              aria-label={noun + '候选'}
              aria-busy={loading}
              onScroll={(event) => {
                const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
                if (visible < filtered.length && scrollHeight - scrollTop - clientHeight < 180) {
                  setVisible((v) => Math.min(filtered.length, v + batchSize));
                }
              }}
              className="max-h-[min(156px,24dvh)] overscroll-contain"
              onMouseDown={(e) => e.preventDefault()}
            >
              {empty ? (
                <div className="px-3 py-3 text-center text-xs text-muted-foreground" role="status">
                  {loading
                    ? listing
                      ? '正在加载' + noun + '…'
                      : '正在搜索' + noun + '…'
                    : error && !count
                      ? '未能加载' + noun
                      : '没有匹配的' + noun}
                </div>
              ) : (
                <CommandGroup>
                  {filtered.slice(0, visible).map((t, position) => {
                    const checked = selected.some((x) => x.id === t.id);
                    return (
                      <CommandItem
                        key={t.id}
                        value={t.id}
                        title={t.name + ' · ' + t.id}
                        aria-checked={checked}
                        aria-setsize={filtered.length}
                        aria-posinset={position + 1}
                        onSelect={() => toggle(t)}
                        className="min-w-0 cursor-pointer gap-2 py-1.5 text-[12.5px]"
                      >
                        <span
                          aria-hidden
                          className={cn(
                            'flex size-3.5 shrink-0 items-center justify-center',
                            group && 'rounded-[4px] border border-input',
                            group && checked && 'border-foreground bg-foreground text-background',
                          )}
                        >
                          {checked && <Check className="size-3" strokeWidth={2.5} />}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{t.name}</span>
                        <span className="max-w-[44%] truncate text-[11px] text-muted-foreground">
                          {[t.detail, t.name === t.id ? '' : shortId(t.id)].filter(Boolean).join(' · ')}
                        </span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              )}
            </CommandList>
          )}
        </Command>
      ) : (
        <p className="text-xs font-normal text-muted-foreground">请先在设置中连接钉钉账号。</p>
      )}
      {group && canRead && !demo && (count > 0 || (!listing && !error)) && (open || listing || !!error) && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs font-normal text-muted-foreground">
          <span role="status" aria-live="polite" className="min-w-0 wrap-anywhere tabular-nums">
            {refreshing
              ? '刷新中，当前 ' + count + ' 个群'
              : listing
                ? '已加载 ' + count + ' 个群，继续加载中…'
                : (q ? '匹配 ' + filtered.length + ' 个 · ' : '') +
                  (more || error ? '已加载 ' : '共 ') +
                  count +
                  ' 个群'}
          </span>
          <Control
            type="button"
            variant="plain"
            aria-label="刷新群列表"
            title="重新获取已加入的群聊"
            disabled={listing}
            className="inline-flex shrink-0 items-center gap-1 rounded-sm hover:text-foreground disabled:opacity-50"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              refresh();
              setOpen(true);
              input.current?.focus();
            }}
          >
            <RotateCw aria-hidden className={cn('size-3', listing && 'animate-spin')} />
            刷新
          </Control>
        </div>
      )}
      {error && (
        <div role="alert" className="flex items-center gap-2 text-xs font-normal text-danger">
          <span className="min-w-0 flex-1 wrap-anywhere">{error}</span>
          <Control
            type="button"
            variant="plain"
            className="inline-flex shrink-0 items-center gap-1"
            onClick={() => {
              retry();
              setOpen(true);
            }}
          >
            <RotateCw className="size-3" />
            重试
          </Control>
        </div>
      )}
      {!group && open && more && !q && (
        <p className="text-xs font-normal text-muted-foreground">已加载部分{noun}，输入名称可继续搜索。</p>
      )}
    </div>
  );
}

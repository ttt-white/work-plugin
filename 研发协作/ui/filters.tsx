import { Button } from '@/components/ui/button';
import { Check, ChevronDown, ListFilter, RotateCcw, Users, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Checkbox } from '@/components/ui/checkbox';
import { FieldSet, FieldLegend, FieldLabel } from '@/components/ui/field';
import { defaults, type Kind } from '../shared/protocol.ts';
import { Status } from './status.tsx';
export function Filters({
  kind,
  map,
  chosen,
  related,
  disabledReason,
  change,
  setRelated,
}: {
  kind: Kind;
  map: Record<string, string>;
  chosen: string[];
  related: boolean;
  disabledReason: string;
  change: (v: string[]) => void;
  setRelated: (v: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(chosen);
  const all = Object.keys(map);
  const selected = chosen.length ? chosen.map((code) => map[code] || code).join('、') : '全部状态';
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Button
        variant={related ? 'secondary' : 'outline'}
        size="toolbar"
        aria-pressed={related}
        disabled={!!disabledReason}
        title={disabledReason || (related ? '切换到全部人员' : '切换到与我相关的工单')}
        onClick={() => setRelated(!related)}
      >
        {related ? (
          <UserRound data-icon="inline-start" className="size-3.5" />
        ) : (
          <Users data-icon="inline-start" className="size-3.5" />
        )}
        {related ? '与我相关' : '全部人员'}
      </Button>
      <div className="min-w-0 flex-1">
        <Popover
          open={open}
          onOpenChange={(v) => {
            if (v) setDraft(chosen.length ? chosen : all);
            setOpen(v);
          }}
        >
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="toolbar"
              className="w-full justify-start"
              aria-label="状态筛选"
              title={selected}
            >
              <ListFilter data-icon="inline-start" className="size-3.5 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-left">{selected}</span>
              <ChevronDown data-icon="inline-end" className="size-3.5 text-muted-foreground" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            aria-label="选择状态"
            className="flex max-h-[min(380px,65vh,var(--radix-popover-content-available-height))] w-[min(240px,86vw)] flex-col gap-1 p-2 text-xs"
          >
            <div className="mb-1 flex items-center justify-between px-1 py-1">
              <Button variant="link" size="xs" onClick={() => setDraft(draft.length === all.length ? [] : all)}>
                {draft.length === all.length ? '清空' : '全选'}
              </Button>
              <Button variant="ghost-muted" size="xs" onClick={() => setDraft(defaults[kind])}>
                <RotateCcw data-icon="inline-start" className="size-3" />
                恢复默认
              </Button>
            </div>
            <FieldSet className="min-h-0 gap-0.5 overflow-auto">
              <FieldLegend className="sr-only">可选状态</FieldLegend>
              {Object.entries(map).map(([code, name]) => (
                <FieldLabel
                  key={code}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md p-2 hover:bg-accent"
                >
                  <Checkbox
                    aria-label={name}
                    checked={draft.includes(code)}
                    onCheckedChange={(checked) =>
                      setDraft(checked ? [...draft, code] : draft.filter((c) => c !== code))
                    }
                  />
                  <Status label={name} wide />
                </FieldLabel>
              ))}
            </FieldSet>
            <div className="mt-1 flex items-center justify-between border-t border-border pt-2">
              <span className="pl-1 text-muted-foreground">已选 {draft.length} 项</span>
              <Button
                size="sm"
                disabled={!draft.length}
                onClick={() => {
                  change(draft.length === all.length ? [] : draft);
                  setOpen(false);
                }}
              >
                <Check data-icon="inline-start" className="size-3.5" />
                应用筛选
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

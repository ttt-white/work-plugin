import { ArrowLeft, ArrowRight, Maximize, MoveHorizontal, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';

export function Tool({ label, icon: Icon, action, disabled, pressed }: {
  label: string; icon: LucideIcon; action: () => void; disabled?: boolean; pressed?: boolean;
}) {
  return <Button variant="muted-field-icon" size="icon-toolbar" disabled={disabled} title={label}
    aria-label={label} aria-pressed={pressed} onClick={action}><Icon aria-hidden /></Button>;
}
export function Pager({ page, count, jump, unit = '页', pending }: {
  page: number; count: number; jump: (i: number) => void; unit?: string; pending?: boolean;
}) {
  return <div className="flex shrink-0 items-center gap-0.5">
    <Tool icon={ArrowLeft} label={'上一' + unit} disabled={page <= 0} action={() => jump(page - 1)} />
    <span className="min-w-11 text-center tabular-nums" role="status">{page + 1} / {count}{pending && '+'}</span>
    <Tool icon={ArrowRight} label={'下一' + unit} disabled={page + 1 >= count} action={() => jump(page + 1)} />
  </div>;
}
export function Zoom({ scale, zoom, fit, width, children }: {
  scale: number; zoom: (dir: -1 | 0 | 1) => void; fit: () => void; width?: () => void; children?: ReactNode;
}) {
  return <div className="flex shrink-0 items-center gap-0.5">
    <Tool icon={ZoomOut} label="缩小" action={() => zoom(-1)} />
    <Button variant="ghost" size="xs" className="min-w-12 px-1 tabular-nums" title="还原到 100%" aria-label="还原到 100%" onClick={() => zoom(0)}>{Math.round(scale * 100)}%</Button>
    <Tool icon={ZoomIn} label="放大" action={() => zoom(1)} />
    {width && <Tool icon={MoveHorizontal} label="适应宽度" action={width} />}
    <Tool icon={Maximize} label="适应窗口" action={fit} />
    {children}
  </div>;
}

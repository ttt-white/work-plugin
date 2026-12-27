import type { SheetSource } from '@/service';

export function SheetValues({ source }: { source: SheetSource }) {
  const { current, proposed } = source;
  if (!current && !proposed) return null;
  return (
    <dl
      className="mt-2 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-x-5 gap-y-2 text-xs leading-5"
      data-sheet-values=""
    >
      {current && (
        <div className="min-w-0">
          <dt className="text-muted-foreground">当前值</dt>
          <dd className="selectable wrap-anywhere whitespace-pre-wrap text-secondary-foreground">{current}</dd>
        </div>
      )}
      {proposed && (
        <div className="min-w-0">
          <dt className="text-muted-foreground">建议值</dt>
          <dd className="selectable wrap-anywhere whitespace-pre-wrap font-medium">{proposed}</dd>
        </div>
      )}
    </dl>
  );
}

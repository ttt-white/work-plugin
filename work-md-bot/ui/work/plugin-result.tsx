import type { BotPluginResult } from '@/contracts';
import { Blocks } from 'lucide-react';

export function PluginResult({ result }: { result: BotPluginResult }) {
  return (
    <section aria-label="插件查询结果" className="mt-2 min-w-0 space-y-2 text-xs wrap-anywhere">
      <div className="text-muted-foreground flex items-center gap-1.5">
        <Blocks className="size-3.5 shrink-0" aria-hidden />
        {result.source}
      </div>
      <p>{result.scope}</p>
      {result.partial && <p className="text-status-warning">仅展示已读取的部分结果，请在插件中核对完整列表。</p>}
      {result.items.length === 0 ? (
        !result.partial && <p className="text-muted-foreground">该范围内没有匹配的记录。</p>
      ) : (
        <ol className="max-h-80 divide-y overflow-y-auto rounded-lg border bg-(--work-field) px-3">
          {result.items.map((row, index) => (
            <li key={index} className="space-y-1.5 py-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="min-w-0 text-sm font-medium">{row.title}</span>
                {row.status && <span className="bg-background rounded-md border px-1.5 py-0.5">{row.status}</span>}
              </div>
              <p className="text-muted-foreground">
                {[row.id && '#' + row.id, row.priority, row.owner, row.iterationName].filter(Boolean).join(' · ')}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

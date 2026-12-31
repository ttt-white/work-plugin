import { useEffect, useState } from 'react';
import { FolderPlus } from 'lucide-react';
import type { PanelAPI, WorkDirectory } from '../src/sdk.ts';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/select';
import { message } from './core/client.ts';

// Only IDs issued by the native directory picker can reach the export service.
export function DirectoryField({ work, value, change }: {
  work: PanelAPI;
  value: string;
  change: (id: string) => void;
}) {
  const [rows, setRows] = useState<WorkDirectory[]>([]);
  const [busy, setBusy] = useState(true);
  const [hint, setHint] = useState('');
  useEffect(() => {
    let stale = false;
    void work.host.call('directory.list').then((list) => {
      if (!stale) setRows(list.filter((row) => row.available));
    }).catch((e) => { if (!stale) setHint(message(e)); }).finally(() => { if (!stale) setBusy(false); });
    return () => { stale = true; };
  }, [work]);
  async function select() {
    change('');
    setHint('');
    setBusy(true);
    try {
      const { changed } = await work.host.call('directory.select');
      const next = (await work.host.call('directory.list')).filter((row) => row.available);
      setRows(next);
      const added = next.filter((n) => !rows.some((r) => r.id === n.id));
      if (changed && added.length === 1) change(added[0]!.id);
      else if (next.length) setHint('请从已关联的目录中选择保存位置。');
    } catch (e) {
      setHint(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex min-w-0 gap-2">
        <SelectField label="导出目录" className="min-w-0 flex-1" size="sm" value={value}
          placeholder="选择导出目录" options={rows.map(({ id, path }) => ({ value: id, label: path }))}
          disabled={busy || !rows.length} change={(id) => { setHint(''); change(id); }} />
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void select()}>
          <FolderPlus data-icon="inline-start" />关联目录
        </Button>
      </div>
      {hint && <p role="status" className="trial-help">{hint}</p>}
    </div>
  );
}

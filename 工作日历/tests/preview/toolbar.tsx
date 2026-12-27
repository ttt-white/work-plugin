import { CalendarDays, FlaskConical, Moon, PanelRight, RotateCcw, Sun } from 'lucide-react';
import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { FieldLabel } from '@/components/ui/field';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/preview/toggle-group';
import { message } from '@/journal.ts';
import type { WorklogEntry } from '../../src/sdk.ts';
import type { PreviewHost, Surface } from './host.ts';
import { sources, statuses } from './worklog.ts';

export function SourceDialog({ entry, close }: { entry: WorklogEntry | null; close: () => void }) {
  return (
    <Dialog
      open={!!entry}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {entry && (
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="pr-5 font-semibold">{entry.title}</DialogTitle>
            <DialogDescription className="text-muted-foreground text-xs">
              示例来源 · {sources[entry.kind]} · {entry.project} · {statuses[entry.status]}
            </DialogDescription>
          </DialogHeader>
          <dl className="flex flex-col gap-1.5 leading-6">
            <dt className="font-medium">需求</dt>
            <dd>{entry.request}</dd>
            <dt className="mt-2 font-medium">结果</dt>
            <dd>{entry.result || '任务进行中，暂无最终结果。'}</dd>
          </dl>
          <p className="text-muted-foreground text-xs">浏览器只展示示例，在 Work 中点击记录可回到原任务。</p>
        </DialogContent>
      )}
    </Dialog>
  );
}

export function Toolbar({ host, navigate }: { host: PreviewHost; navigate: (surface: Surface) => Promise<void> }) {
  const surface = host.panel.surface;
  const [reset, setReset] = useState(false);
  const [error, setError] = useState('');
  const examples = useSyncExternalStore(host.subscribe, host.examples);
  const theme = useSyncExternalStore(host.subscribe, host.theme);
  const dark = theme === 'dark' || (!theme && matchMedia('(prefers-color-scheme: dark)').matches);
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);
  async function run(action: () => void | Promise<void>) {
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(message(cause));
    }
  }
  const themeLabel = dark ? '切换到浅色' : '切换到深色';
  return (
    <>
      <header
        aria-label="浏览器预览工具栏"
        className="bg-background flex min-h-12 flex-wrap items-center gap-2 border-b px-3 py-2 sm:gap-4 sm:px-5"
      >
        <div className="flex min-w-0 items-center gap-2">
          <FlaskConical className="text-muted-foreground size-4 max-[360px]:hidden" aria-hidden />
          <span className="text-xs font-medium">
            <span className="hidden min-[500px]:inline">浏览器</span>预览
          </span>
          <span className="text-muted-foreground hidden text-xs md:inline">仅本地保存 · AI 模拟</span>
        </div>
        <ToggleGroup
          type="single"
          size="xs"
          variant="segmented-card"
          value={surface}
          aria-label="切换插件入口"
          className="w-fit"
          onValueChange={(mode) => {
            if (mode === 'page' || mode === 'panel') void run(() => navigate(mode));
          }}
        >
          <ToggleGroupItem value="page">
            <CalendarDays aria-hidden className="max-[420px]:hidden" />
            日历
          </ToggleGroupItem>
          <ToggleGroupItem value="panel">
            <PanelRight aria-hidden className="max-[420px]:hidden" />
            面板
          </ToggleGroupItem>
        </ToggleGroup>
        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          <FieldLabel htmlFor="examples" className="cursor-pointer text-xs">
            <span>
              示例<span className="hidden min-[500px]:inline">记录</span>
            </span>
          </FieldLabel>
          <Switch
            id="examples"
            className="mr-1 sm:mr-2"
            checked={examples}
            aria-label="显示今天的示例记录"
            onCheckedChange={(checked) => void run(() => host.setExamples(checked))}
          />
          <Button
            size="icon-toolbar"
            variant="ghost-muted"
            aria-label={themeLabel}
            title={themeLabel}
            onClick={() => void run(() => host.setTheme(!dark))}
          >
            {dark ? <Sun data-icon="inline-start" /> : <Moon data-icon="inline-start" />}
          </Button>
          <Dialog open={reset} onOpenChange={setReset}>
            <DialogTrigger asChild>
              <Button size="icon-toolbar" variant="ghost-muted" aria-label="重置预览数据" title="重置预览数据">
                <RotateCcw data-icon="inline-start" />
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-sm">
              <DialogHeader>
                <DialogTitle className="font-semibold">重置浏览器预览？</DialogTitle>
                <DialogDescription className="text-muted-foreground text-sm leading-6">
                  将清空此地址下所有日期的预览日志并恢复示例记录。重置后无法撤销，Work 里的日志不受影响。
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="outline" size="sm">
                    取消
                  </Button>
                </DialogClose>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() =>
                    void run(async () => {
                      setReset(false);
                      await host.reset();
                      location.reload();
                    })
                  }
                >
                  清空预览日志
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </header>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </>
  );
}

import { useEffect, useSyncExternalStore, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { getPanelAPI, getWorklogAPI } from '../src/sdk.ts';
import { createJournal, message, type Journal } from './journal.ts';
import '@/plugin.css';

export type DiaryProps = { journal: Journal; state: ReturnType<Journal['snapshot']> };
export function mount(View: ComponentType<DiaryProps>, mode: 'page' | 'panel') {
  const root = createRoot(document.getElementById('root')!);
  try {
    const panel = getPanelAPI();
    const journal = createJournal(getWorklogAPI(panel), panel.storage, mode);
    function App() {
      const state = useSyncExternalStore(journal.subscribe, journal.snapshot);
      useEffect(journal.connect, []);
      if (!state.day)
        return state.error && !state.loadingDate ? (
          <main className="mx-auto max-w-lg p-4">
            <Alert variant="destructive">
              <AlertTitle>无法读取工作日志</AlertTitle>
              <AlertDescription>
                {state.status}
                <Button variant="outline" size="sm" onClick={() => void journal.refresh()}>
                  重新读取
                </Button>
              </AlertDescription>
            </Alert>
          </main>
        ) : (
          <div className="text-muted-foreground flex items-center justify-center gap-2 p-8 text-sm" role="status">
            <Spinner />
            正在读取日志…
          </div>
        );
      return <View state={state} journal={journal} />;
    }
    root.render(<App />);
    // The browser toolbar waits for pending edits before switching between the two entries.
    if (import.meta.env.DEV) return journal;
  } catch (error) {
    root.render(
      <main className="mx-auto max-w-lg p-4">
        <Alert variant="destructive">
          <AlertTitle>工作日历暂不可用</AlertTitle>
          <AlertDescription>{message(error)}</AlertDescription>
        </Alert>
      </main>,
    );
  }
}

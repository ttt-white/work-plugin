import { createRoot } from 'react-dom/client';
import { useEffect, useState, type ComponentType } from 'react';
import { FlaskConical, Sparkles } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { PanelAPI } from '../src/sdk.ts';
import { panelAPI, TrialRoot, type ScreenProps } from './common.tsx';
import { createModes, type Mode } from './core/modes.ts';

export function mountWorkbench(
  Trial: ComponentType<ScreenProps>,
  Web: ComponentType<{ work: PanelAPI }>,
  surface: 'panel' | 'page',
) {
  const modes = createModes(panelAPI(surface));
  function Workbench() {
    const [mode, setMode] = useState(modes.initial);
    const [opened, setOpened] = useState(() => new Set<Mode>([modes.initial]));
    useEffect(() => modes.mount(), []);
    return (
      <TooltipProvider delayDuration={350}>
        <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground" lang="zh-CN">
          <Tabs value={mode} onValueChange={(value) => {
            const next = value as Mode;
            modes.select(next);
            setOpened((previous) => new Set([...previous, next]));
            setMode(next);
          }} className="shrink-0 border-b bg-muted/25 px-3 py-2 sm:px-5">
            <TabsList aria-label="测试工作区" className="w-full sm:w-auto">
              <TabsTrigger value="trial" className="flex-1 gap-1.5 text-xs sm:flex-none">
                <Sparkles className="size-3.5" aria-hidden />快速试跑
              </TabsTrigger>
              <TabsTrigger value="web" className="flex-1 gap-1.5 text-xs sm:flex-none">
                <FlaskConical className="size-3.5" aria-hidden />用例与回归
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="min-h-0 flex-1 overflow-hidden" hidden={mode !== 'trial'}>
            {opened.has('trial') && <TrialRoot Screen={Trial} work={modes.trial} />}
          </div>
          <div className="min-h-0 flex-1 overflow-hidden" hidden={mode !== 'web'}>
            {opened.has('web') && <Web work={modes.web} />}
          </div>
        </div>
      </TooltipProvider>
    );
  }
  createRoot(document.getElementById('root')!).render(<Workbench />);
}

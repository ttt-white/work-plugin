import { TrialPanel } from './trial-panel.tsx';
import { SidePanel } from './web/panel.tsx';
import { mountWorkbench } from './workbench.tsx';

mountWorkbench(TrialPanel, SidePanel, 'panel');

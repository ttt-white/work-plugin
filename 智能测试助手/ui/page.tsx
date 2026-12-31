import { TrialPage } from './trial-page.tsx';
import { WorkPage } from './web/page.tsx';
import { mountWorkbench } from './workbench.tsx';

mountWorkbench(TrialPage, WorkPage, 'page');

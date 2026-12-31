import { createRoot } from 'react-dom/client';
import { InboxSidebar } from './sidebar';
import { Workbench } from './workbench';
import './panel.css';

createRoot(document.getElementById('root')!).render(<Workbench Layout={InboxSidebar} initialPage="messages" />);

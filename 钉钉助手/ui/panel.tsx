import { createRoot } from 'react-dom/client';
import { Sidebar } from './sidebar';
import { Workbench } from './workbench';
import './panel.css';

createRoot(document.getElementById('root')!).render(<Workbench Layout={Sidebar} />);

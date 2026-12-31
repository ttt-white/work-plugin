import type { PropsWithChildren } from 'react';
import { createRoot } from 'react-dom/client';
import { Navigation, AccountStatus } from './navigation';
import { Workbench } from './workbench';
import './page.css';

function TasksPage({ children }: PropsWithChildren) {
  return (
    <div className="page-shell">
      <header className="page-toolbar">
        <Navigation entry="page" />
        <AccountStatus />
      </header>
      {children}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Workbench Layout={TasksPage} />);

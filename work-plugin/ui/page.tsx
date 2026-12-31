import { createRoot } from 'react-dom/client';
import { getPanelAPI } from '../src/sdk.ts';
import Notebook from './notebook.react.tsx';

createRoot(document.getElementById('root')!).render(<Notebook work={getPanelAPI()} visible />);

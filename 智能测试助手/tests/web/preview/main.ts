// Editor-only preview. No live Work bridge, network runner or fabricated history.
const params = new URLSearchParams(location.search);
const scheme = matchMedia('(prefers-color-scheme: dark)');
function theme() {
  const dark = params.has('dark') ? params.get('dark') !== '0' : scheme.matches;
  document.documentElement.classList.toggle('dark', dark);
}
scheme.addEventListener('change', theme);
theme();
import React from 'react';
import { createRoot } from 'react-dom/client';
import Page from '../../../ui/web/page.tsx';
import Panel from '../../../ui/web/panel.tsx';
createRoot(document.getElementById('root')!).render(React.createElement(params.has('panel') ? Panel : Page));

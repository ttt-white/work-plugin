import { type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { getPreviewProviderAPI } from '../../src/sdk.ts';
import { FileSource } from './source.ts';
import '../theme.css';
import '../preview.css';

export type PreviewProps = { file: FileSource };
export function mount(View: ComponentType<PreviewProps>) {
  const file = new FileSource(getPreviewProviderAPI());
  const root = createRoot(document.getElementById('root')!, { onUncaughtError: e => file.fail(e) });
  window.addEventListener('pagehide', () => { file.close(); root.unmount(); }, { once: true });
  root.render(<View file={file} />);
}

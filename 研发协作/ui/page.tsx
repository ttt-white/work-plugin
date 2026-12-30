import { useSyncExternalStore } from 'react';
import { mountTapd, Workbench } from './workbench.tsx';
import './theme.css';
import './style.css';

// Only the full page expands into two or three columns. A wide right panel
// stays compact, and a narrow page still belongs to the left sidebar.
function atLeast(width: number) {
  const media = window.matchMedia('(min-width: ' + width + 'px)');
  const subscribe = (handle: () => void) => {
    media.addEventListener('change', handle);
    return () => media.removeEventListener('change', handle);
  };
  const read = () => media.matches;
  return function useWideView() {
    return useSyncExternalStore(subscribe, read);
  };
}
const useNavigation = atLeast(800);
const useSplitView = atLeast(990);

function FullPage() {
  const wide = useNavigation();
  const split = useSplitView();
  return <Workbench surface="page" wide={wide} split={split} />;
}
mountTapd(<FullPage />);

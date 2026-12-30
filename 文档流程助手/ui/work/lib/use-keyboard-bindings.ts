import { useSyncExternalStore } from 'react';
import { getBindings, subscribeBindings } from './keyboard-bindings';
export const useKeyboardBindings = (_enabled = true) => useSyncExternalStore(subscribeBindings, getBindings);

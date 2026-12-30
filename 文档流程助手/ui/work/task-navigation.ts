import type { BotTaskBinding } from '@/contracts';
import { createContext } from 'react';

export const OpenMessageTask = createContext<((task: BotTaskBinding) => void) | undefined>(undefined);

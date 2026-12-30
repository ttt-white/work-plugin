import { createContext } from 'react';

export type BotFocus = { seq: number; reply?: boolean };
export const LocateBotMessage = createContext<((seq: number) => void) | null>(null);

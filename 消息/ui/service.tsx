import { createContext, useContext } from "react";
import { createMessagesClient } from "./client";
export type MessagesClient = ReturnType<typeof createMessagesClient>;
export const ServiceContext = createContext<MessagesClient | null>(null);
export const ChangedContext = createContext<() => void>(() => {});
export const botError = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const listeners = new Set<() => void>();
export function refreshBots() {
  for (const fn of listeners) fn();
}
export function onMessagesChanged(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function useService() {
  const service = useContext(ServiceContext);
  if (!service) throw Error("消息接口未连接");
  return service;
}

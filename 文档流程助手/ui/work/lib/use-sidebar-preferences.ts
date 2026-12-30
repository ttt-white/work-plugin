import { useState } from 'react';
import { useRuntime } from '../runtime';
import type { JSONValue } from '../../../src/sdk';
export function useSidebarPreferences<T>(key:string, read:(value:unknown)=>T):[T,(value:T)=>void]{
 const {work}=useRuntime();
 const [value,set] = useState(()=>read((work.pageState?.get() as Record<string,JSONValue>|null)?.[key]));
 return [value,(next:T)=>{set(next);work.pageState?.set({...work.pageState?.get() as Record<string,JSONValue>,[key]:next as JSONValue});}];
}

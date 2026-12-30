import { createContext } from 'react';
export const WorktreeCatalogContext=createContext<{byPath:Map<string,{repository:{path:string;name:string};branch:string}>;projectMeta:Record<string,{displayName?:string}>;refresh():void}|null>(null);

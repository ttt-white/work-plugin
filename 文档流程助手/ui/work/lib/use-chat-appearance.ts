import type { CSSProperties } from 'react';
import { useRuntime } from '../runtime';
export function useChatAppearance(){const {fontSize,width}=useRuntime().shell.chatAppearance;return{width,appearanceStyle:{'--chat-font-size':fontSize+'px','--chat-ui-font-size':fontSize+'px','--chat-line-height':Math.round(fontSize*1.46)+'px','--chat-prose-line-height':Math.round(fontSize*1.46)+'px','--chat-code-font-size':Math.max(10,fontSize-1)+'px','--chat-content-max-width':width==='full'?'100%':width==='wide'?'60rem':'46rem'}as CSSProperties};}

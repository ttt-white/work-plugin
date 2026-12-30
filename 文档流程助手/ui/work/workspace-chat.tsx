import { PanelHeader, type PanelControls } from './panel';
import type { BotProfile } from '../contracts';
import { useRuntime } from './runtime';
import { WorkspaceTopicDetails } from './workspace-topic-details';
export type WorkspaceChatTarget={groupId:string;tabId:string;topicId:string;title:string;path:string};
export function WorkspaceChat({target,controls,profiles}:{target:WorkspaceChatTarget;controls:PanelControls;profiles:BotProfile[]}){
 const {ui}=useRuntime();return <section aria-label="话题工作区" data-bot-workspace-topic={target.topicId} className="flex min-h-0 min-w-0 flex-1 flex-col"><PanelHeader title="话题" controls={controls}><span className="truncate text-xs">{target.title}</span></PanelHeader><p className="text-muted-foreground shrink-0 truncate border-b border-(--work-divider) px-4 py-2 text-xs" title={target.path}>{target.path||'工作区智能体聊天'}</p><WorkspaceTopicDetails id={target.topicId} profiles={profiles}/><ui.WorkspaceChat groupId={target.groupId} tabId={target.tabId}/></section>;
}

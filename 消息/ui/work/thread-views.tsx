import type { BotConversation, BotMessage, BotProfile } from '@/contracts';
import { Activity, memo, useCallback, useState } from 'react';
import { retryableLazy } from './shared/retryable-lazy';
import type { BotFocus } from './message-navigation';

const Thread = retryableLazy('消息记录', () => import('./thread'));
type Props = {
  selected: string;
  profiles: BotProfile[];
  conversations: BotConversation[];
  reviewPlans: boolean;
  focus: (BotFocus & { id: string; summary?: string | undefined }) | undefined;
  open: (id: string) => void;
  back: () => void;
  configure: (profile: BotProfile) => void;
  remove: (profile: BotProfile) => void;
  workspaceReply: (conversation: BotConversation, seq: number) => void;
  close: () => void;
};

const CachedThread = memo(function CachedThread({
  conversation,
  profile,
  configure,
  remove,
  workspaceReply,
  close,
  ...props
}: Omit<Props, 'selected'> & { conversation: BotConversation; profile: BotProfile }) {
  const edit = useCallback(() => configure(profile), [configure, profile]);
  const destroy = useCallback(() => remove(profile), [remove, profile]);
  const reply = useCallback((message: BotMessage) => workspaceReply(conversation, message.seq), [workspaceReply, conversation]);
  return (
    <Thread
      {...props}
      conversation={conversation}
      profile={profile}
      configure={edit}
      remove={destroy}
      workspaceReply={reply}
      summary={props.focus?.summary}
      onLoadErrorClose={close}
    />
  );
});

// Keep only three recent transcripts. Activity preserves their DOM, draft and
// reading position while stopping subscriptions and reads in hidden views.
export const ThreadViews = memo(function ThreadViews({ selected, ...props }: Props) {
  const [recent, setRecent] = useState([selected]);
  const ids = [
    selected,
    ...recent.filter((id) => id !== selected && props.conversations.some((row) => row.id === id && row.kind === 'dm')),
  ].slice(0, 3);
  if (ids.length !== recent.length || ids.some((id, index) => id !== recent[index])) setRecent(ids);
  return ids.map((id) => {
    const conversation = props.conversations.find((row) => row.id === id);
    const profile = props.profiles.find((row) => row.id === conversation?.profileId);
    if (!conversation || !profile) return null;
    return (
      <Activity key={id} mode={id === selected ? 'visible' : 'hidden'}>
        <div className="contents" data-bot-conversation={id}>
          <CachedThread
            {...props}
            conversation={conversation}
            profile={profile}
            focus={props.focus?.id === id ? props.focus : undefined}
          />
        </div>
      </Activity>
    );
  });
});

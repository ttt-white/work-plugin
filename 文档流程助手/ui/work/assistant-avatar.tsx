import type { BotProfile } from '@/contracts';

// Keep user-picked avatars. Only the built-in/default glyph needs a stable
// appearance across platforms and emoji fonts.
export function AssistantAvatar({ profile }: { profile: Pick<BotProfile, 'id' | 'avatar'> | undefined }) {
  if (profile?.avatar && profile.avatar !== '🤖')
    return (
      <span aria-hidden className="truncate">
        {profile.avatar}
      </span>
    );
  return (
    <svg aria-hidden viewBox="0 0 32 32" className="text-primary size-full">
      <path
        fill="currentColor"
        d="M14.8 6a1.2 1.2 0 1 1 2.4 0v2H20a9 9 0 0 1 9 9v1c0 5.5-3.5 8-9 8h-8c-5.5 0-9-2.5-9-8v-1a9 9 0 0 1 9-9h2.8z"
      />
      <path stroke="var(--primary-foreground)" strokeWidth="3.2" strokeLinecap="round" d="M12.3 15.4v2.9m7.4-2.9v2.9" />
    </svg>
  );
}

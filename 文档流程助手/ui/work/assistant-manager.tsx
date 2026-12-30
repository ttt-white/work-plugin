import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { BotProfile } from '@/contracts';
import { Settings2, UserRoundCog } from 'lucide-react';
import { useState } from 'react';
import { AssistantAvatar } from './assistant-avatar';

// Opening a menu must not render the message history or its workspace pane.
export function AssistantManager({ profiles, edit }: { profiles: BotProfile[]; edit: (profile: BotProfile) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button aria-label="管理助手" variant="plain" className="app-sidebar-icon-btn" tooltip disabled={!profiles.length}>
          <UserRoundCog />
        </Button>
      </PopoverTrigger>
      <PopoverContent tone="menu" align="start" className="max-h-96 w-56 overflow-y-auto p-1">
        {profiles.map((profile) => (
          <Button
            size="toolbar"
            variant="ghost"
            className="w-full justify-start"
            key={profile.id}
            onClick={() => {
              setOpen(false);
              edit(profile);
            }}
          >
            <span className="flex size-5 shrink-0 items-center justify-center">
              <AssistantAvatar profile={profile} />
            </span>
            <span className="min-w-0 truncate">{profile.name}</span>
            {profile.disabled && <Badge>已停用</Badge>}
            <Settings2 className="ml-auto" />
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

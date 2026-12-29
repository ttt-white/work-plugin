import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Ellipsis, Pencil, Trash2 } from 'lucide-react';
import { ChatAppearanceMenu } from './shared/chat-appearance-menu';

export function ConversationMenu({ edit, remove }: { edit?: (() => void) | undefined; remove: () => void }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="plain" className="workbench-strip-btn" aria-label="更多" tooltip="更多" tooltipSide="bottom">
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={4}
        aria-label="对话菜单"
        aria-labelledby={undefined}
        className="w-[206px] p-1 [&_[role=menuitem]]:min-h-7.5 [&_[role=menuitem]]:gap-2.5"
      >
        <DropdownMenuGroup>
          {edit && (
            <DropdownMenuItem onSelect={edit}>
              <Pencil />
              编辑助手
            </DropdownMenuItem>
          )}
          <ChatAppearanceMenu />
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem variant="destructive" onSelect={remove}>
            <Trash2 />
            删除助手
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

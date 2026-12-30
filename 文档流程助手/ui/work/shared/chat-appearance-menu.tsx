import { Minus, Plus, RotateCcw, Settings } from 'lucide-react';
import { DEFAULT_CHAT_FONT_SIZE, MAX_CHAT_FONT_SIZE, MIN_CHAT_FONT_SIZE, useShellFields } from '@/work/runtime';
type ChatAppearanceWidth = 'comfortable' | 'wide' | 'full';
import { useKeyboardBindings } from '@/work/lib/use-keyboard-bindings';
import {
  DropdownMenuGroup,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@/components/ui/dropdown-menu';

const WIDTH_OPTIONS: ReadonlyArray<{ value: ChatAppearanceWidth; label: string }> = [
  { value: 'comfortable', label: '舒适' },
  { value: 'wide', label: '宽' },
  { value: 'full', label: '全宽' },
];

export function ChatAppearanceMenu() {
  const { labels } = useKeyboardBindings();
  const { shell, actions: shellActions } = useShellFields('chatAppearance');
  const { fontSize, width } = shell.chatAppearance;
  const keepOpenAndStep = (action: 'increase' | 'decrease' | 'reset') => (event: Event) => {
    event.preventDefault();
    shellActions.setChatFontSize(action);
  };
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-chat-header-action="settings">
        <Settings /> 聊天设置
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        className="w-56 max-w-(--radix-dropdown-menu-content-available-width) min-w-0"
        data-native-chat-settings-menu=""
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            <span className="flex items-center justify-between gap-4">
              <span>文字大小</span>
              <span data-chat-font-size-value="" className="text-muted-foreground font-normal tabular-nums">
                {fontSize} px
              </span>
            </span>
          </DropdownMenuLabel>
          <DropdownMenuItem disabled={fontSize >= MAX_CHAT_FONT_SIZE} onSelect={keepOpenAndStep('increase')}>
            <Plus className="size-3.5" />
            <span>增大字体大小</span>
            <DropdownMenuShortcut>{labels['zoom-in']}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={fontSize <= MIN_CHAT_FONT_SIZE} onSelect={keepOpenAndStep('decrease')}>
            <Minus className="size-3.5" />
            <span>减小字体大小</span>
            <DropdownMenuShortcut>{labels['zoom-out']}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={fontSize === DEFAULT_CHAT_FONT_SIZE} onSelect={keepOpenAndStep('reset')}>
            <RotateCcw className="size-3.5" />
            <span>重置</span>
            <DropdownMenuShortcut>{labels['zoom-reset']}</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>宽度</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={width}
          onValueChange={(next) => {
            if (next === 'comfortable' || next === 'wide' || next === 'full') {
              shellActions.setChatWidth(next);
            }
          }}
        >
          {WIDTH_OPTIONS.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

import { useRef, useState, useEffect } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function CopyAnswer({ text, label = '复制回答' }: { text: string; label?: string }) {
  const [state, setState] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      // Sandboxed Work frames may expose only the user-initiated copy event.
      const put = (event: ClipboardEvent) => {
        if (!event.clipboardData) return;
        event.preventDefault();
        event.clipboardData.setData('text/plain', text);
        copied = true;
      };
      document.addEventListener('copy', put, { once: true });
      try {
        document.execCommand('copy');
      } catch {
        /* Show the manual alternative below. */
      } finally {
        document.removeEventListener('copy', put);
      }
    }
    setState(copied ? '已复制' : '请选中回答后复制');
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState(''), 2000);
  }
  return (
    <>
      <Button size="icon-toolbar" variant="chat-tool" title={label} aria-label={label} onClick={() => void copy()}>
        {state === '已复制' ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
      </Button>
      {state && (
        <span role="status" className="text-xs text-muted-foreground">
          {state}
        </span>
      )}
    </>
  );
}

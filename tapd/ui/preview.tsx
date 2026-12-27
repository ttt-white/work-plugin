import { Separator } from '@/components/ui/separator';
import { Table } from '@/components/ui/table';
import { LockKeyhole } from 'lucide-react';
import { createElement, type ReactNode } from 'react';
import { previewTags, type DescriptionPreview, type PreviewNode, type Target } from '../shared/protocol.ts';
import { Photo } from './images.tsx';

export function StoryPreview({ data, target }: { data?: DescriptionPreview; target: Target }) {
  function render(node: PreviewNode, key: number): ReactNode {
    if (typeof node === 'string') return node;
    if (node.type === 'image') return <Photo key={node.key || key} image={node} target={target} />;
    const { tag, children, rowSpan, colSpan, start } = node;
    if (!previewTags.includes(tag)) return null;
    if (tag === 'hr') return <Separator key={key} className="my-3" />;
    if (tag === 'br') return <br key={key} />;
    if (tag === 'table')
      return (
        <div key={key} className="my-3 max-w-full">
          <Table>{children.map(render)}</Table>
        </div>
      );
    return createElement(tag, { key, rowSpan, colSpan, start }, children.map(render));
  }
  return (
    <section aria-label="需求描述预览" className="min-w-0">
      <header className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">需求描述</h3>
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <LockKeyhole className="size-3" />
          只读预览
        </span>
      </header>
      <div className="story-preview min-w-0 rounded-lg border border-border bg-muted/20 px-3.5 py-3 text-[13px] leading-6 wrap-anywhere select-text">
        {data?.nodes.length ? data.nodes.map(render) : <p className="text-xs text-muted-foreground">暂无描述</p>}
        {data?.truncated && <p className="text-xs text-muted-foreground">预览已截断，请在 TAPD 查看完整描述。</p>}
      </div>
    </section>
  );
}

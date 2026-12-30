import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/class-names';

const tones = {
  planned: 'bg-status-planned/10 text-status-planned',
  active: 'bg-status-active/10 text-status-active',
  testing: 'bg-status-testing/10 text-status-testing',
  completed: 'bg-status-completed/10 text-status-completed',
  suspended: 'bg-status-suspended/10 text-status-suspended',
  ended: 'bg-status-ended/10 text-status-ended',
  neutral: 'bg-muted text-muted-foreground',
};

function statusTone(label: string): keyof typeof tones {
  if (/终止|取消|废弃|拒绝|作废|workflow_end|cancelled|canceled|terminated/i.test(label)) return 'ended';
  if (/挂起|暂停|搁置|阻塞|suspend|on_hold|blocked/i.test(label)) return 'suspended';
  if (/提交测试|待测试|待验证|测试|验证中|testing|resolved|verifying/i.test(label)) return 'testing';
  if (/完成|已解决|已验证|已实现|已发布|已上线|已交付|关闭|closed|done|completed/i.test(label)) return 'completed';
  if (/开发|实现中|进行中|处理中|接受.?处理|in_progress|develop/i.test(label)) return 'active';
  if (/需求|待|新|未开始|未规划|重新打开|new|open|reopened|planning/i.test(label)) return 'planned';
  return 'neutral';
}

export function Status({ label, wide }: { label: string; wide?: boolean }) {
  if (!label) return null;
  const tone = statusTone(label);
  return (
    <Badge
      variant="outline"
      data-status={tone}
      className={cn('min-w-0 shrink', wide ? 'max-w-full' : 'max-w-28', tones[tone])}
      title={label}
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
      <span className="truncate">{label}</span>
    </Badge>
  );
}

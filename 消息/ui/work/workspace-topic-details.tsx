import { CollapsibleTrigger } from "@/components/ui/collapsible";
import { Collapsible } from "@/components/ui/collapsible";
import { useService } from '../service';
import { useBotVersion } from '@/work/lib/use-bot-feed';
import { useScopedRead } from '@/work/lib/use-scoped-read';
import { type BotProfile } from '@/contracts';
import { useCallback, useState } from 'react';
import { PlanCard, TaskHistory } from './plan-card';
import { PlanEditor } from './plan-editor';
import { ScheduleCard } from './schedule';

export function WorkspaceTopicDetails({ id, profiles }: { id: string; profiles: BotProfile[] }) {
  const BotService = useService();
  const version = useBotVersion();
  const read = useCallback((signal: AbortSignal) => BotService.readTopic.with({ signal })(id, 0), [id]);
  const { value: topic, error } = useScopedRead(true, read, version, id);
  const [editing, edit] = useState(false);
  const [problem, fail] = useState('');
  if (!topic?.plan && !error) return null;
  return (
    <section
      aria-label="话题任务记录"
      className="scrollbar-sleek flex max-h-[45%] shrink-0 flex-col gap-2 overflow-y-auto border-b border-(--work-divider) px-3 py-2"
    >
      {(error || problem) && (
        <p role="alert" className="text-destructive text-xs">
          {error || problem}
        </p>
      )}
      {topic?.plan && (
        <>
          <Collapsible open={topic.conversation.status === 'draft'}>
            <CollapsibleTrigger className="text-muted-foreground cursor-pointer text-xs">
              执行计划 · {topic.plan.steps.length} 项任务
            </CollapsibleTrigger>
            <div className="mt-2">
              <PlanCard topic={topic} plan={topic.plan} edit={() => edit(true)} />
            </div>
          </Collapsible>
          {!!topic.tasks.length && <TaskHistory tasks={topic.tasks} more={!!topic.moreTasks} />}
          {topic.schedule && <ScheduleCard topic={topic} key={topic.schedule.revision} />}
          {editing && (
            <PlanEditor
              plan={topic.plan}
              origin={id}
              scope={topic.conversation.scope}
              profiles={profiles}
              close={() => edit(false)}
              saved={(result) => {
                edit(false);
                fail(result.problem ?? '');
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

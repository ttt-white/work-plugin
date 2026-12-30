import type { BotPlan, BotProfile, BotStep } from '@/contracts';

export const permissions: Record<string, string> = { read: '只读', ask: '逐项审批', edit: '允许编辑' };
export function stepFor(profile: BotProfile, prompt = ''): BotStep {
  return { profileId: profile.id, profile, prompt, permission: 'read', dependsOn: [], web: false };
}
export function newBotPlan(coordinator: BotProfile, goal: string): BotPlan {
  return { topicId: '', revision: 0, goal, steps: [stepFor(coordinator, goal)], coordinator, scheduleRequested: false };
}

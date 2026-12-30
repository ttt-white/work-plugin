import type { KnowledgeCandidate, KnowledgeProgress } from '../sdk.ts';
export type Preview = { matches: KnowledgeProgress; fragment?: string };
export function workPrompt(question: string, candidates: KnowledgeCandidate[], searchOnly: boolean, procedure?: boolean, synthesis?: boolean): string;
export function readPreview(raw: string): Preview | undefined;
export function visibleAnswer(verified: string, fragment?: string): string | undefined;

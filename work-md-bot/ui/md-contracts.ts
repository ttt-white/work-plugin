import type { BotPlan, BotScope } from './contracts';
import type { TaskVerification } from '../src/sdk';
export type MDBinding = { agent: string; model: string; effort: string };
export type MDInput = { scope: BotScope; workflow: string; taskType: string; goal: string; bindings: Record<string, MDBinding> };
export type MDDocument = { schema: 1; kind: 'policy' | 'role' | 'workflow'; id: string; name: string; file: string; content: string; body: string; taskType?: string; permission?: string };
export type MDRules = { localBindings?: Record<string,MDBinding>; compiler: string; digest: string; documents: MDDocument[] };
export type MDPreview = { nodes: {id:string;logicalStep:string;kind:string;attempt:number}[]; id: string; input: MDInput; snapshot: MDRules; plan: BotPlan; runId: string; request: { concurrency: number; tasks: { title: string; agent: string; model: string; effort: string; prompt: string; dependsOn: number[]; allowEdits: boolean; nativeApproval?: boolean; when?: string; verification?: TaskVerification; recoveryOf?: number[] }[] } };

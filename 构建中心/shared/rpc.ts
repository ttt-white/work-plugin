import type {
  Build,
  Catalog,
  Definition,
  Draft,
  Kind,
  Library,
  LogTarget,
  Preset,
  Status,
  Target,
  Ticket,
  Workload,
} from './builds.ts';

export type Requests = {
  catalog: { kind: Kind; keyword: string; offset: number };
  describe: Target;
  latest: Target;
  log: LogTarget;
  workloads: { id: string };
  review: Draft;
  start: { id: string; confirmed: true; previousChecked?: true };
  follow: { id: string };
  library: Record<string, never>;
  save: Draft & { name: string; id?: string };
  remove: { id: string };
};
export type Responses = {
  catalog: Catalog;
  describe: Definition;
  latest: Status;
  log: string;
  workloads: Workload[];
  review: Ticket;
  start: Build;
  follow: Build;
  library: Library;
  save: Preset;
  remove: boolean;
};
export type Request = <K extends keyof Requests>(
  action: K,
  input: Requests[K],
  signal?: AbortSignal,
) => Promise<Responses[K]>;

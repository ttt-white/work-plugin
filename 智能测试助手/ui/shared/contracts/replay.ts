/** Structured evidence only. No HTML, filesystem URLs, credentials or execution methods. */
export const replayContract = 'work.testing/replay/1';
export type RowRef = { runId: string; rowId: string };
export type Frame = {
  seq: number;
  source: string;
  title: string;
  status: string;
  at?: number;
  duration?: number;
  tokens?: number;
  detail?: string;
  category?: string;
  x?: number;
  y?: number;
  image?: boolean;
  imageRef?: string;
  group?: string;
};
export type ReplayPage = {
  items: Frame[];
  total?: number;
  nextCursor?: number | string | null;
  error?: string;
  failedStep?: number;
  videoStarted?: number;
  screenshot?: boolean;
};
export type Replay = ReplayPage & RowRef & { hasVideo?: boolean; warning?: string };
export type ImageRequest = RowRef & { seq: number; kind?: 'screenshot'; imageRef?: string };
export type ReplayClient = {
  list: (query: RowRef & { cursor: number | string; size: number }) => Promise<ReplayPage>;
  image?: (query: ImageRequest) => Promise<string>;
  video?: (query: RowRef & { seq: number; offsetMs: number }) => Promise<void>;
};
export type IndexedFrame = Partial<Omit<Frame, 'image'>> & {
  index: number;
  image?: string;
  instruction?: string;
  executionId?: string;
  taskId?: string;
};
export type RecordedStep = { text: string; status: string; error?: string; duration?: number; at?: number };

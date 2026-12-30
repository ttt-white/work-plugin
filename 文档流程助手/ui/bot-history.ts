import type { BotMessage, BotTaskPage, BotMessageState } from "./contracts.ts";

export type MessagePage = { messages: BotMessage[]; more: boolean };

// SQLite sequence: seq is shared by every conversation. A gap between two
// numbers in the same conversation does not imply a missing message. Keep the
// overlap instead of dropping the oldest row on each live page refresh.
export function refreshHistory(
  current: MessagePage,
  latest: MessagePage,
): MessagePage {
  const last = current.messages.at(-1)?.seq;
  if (last === undefined) return latest.messages.length ? latest : current;
  if (
    (latest.messages.at(-1)?.seq ?? 0) < last ||
    current.messages === latest.messages
  )
    return current;
  const overlap = latest.messages.findIndex((row) => row.seq === last);
  // A large burst during disconnection can replace the entire latest page.
  // Start a new contiguous window so the older button still fills the gap.
  if (overlap < 0) return latest;
  const updated = updateBotStates(current, latest.messages);
  if (latest.messages.length === overlap + 1) return updated;
  return {
    messages: [...updated.messages, ...latest.messages.slice(overlap + 1)],
    more: current.more,
  };
}

export function updateBotStates(
  current: MessagePage,
  states: BotMessageState[],
): MessagePage {
  const positions = new Map(states.map((m) => [m.seq, m]));
  const messages = current.messages.map((row) => {
    const next = positions.get(row.seq);
    if (!next) return row;
    if (next.card && next.card.revision > (row.card?.revision ?? 0)) {
      return { ...row, card: next.card };
    }
    if (
      next.context &&
      ((next.context.answered && !row.context?.answered) ||
        (next.context.retry?.used && !row.context?.retry?.used) ||
        (row.context?.status === "waiting" &&
          next.context.status === "expired"))
    ) {
      return { ...row, context: next.context };
    }
    return row;
  });
  return messages.some((row, index) => row !== current.messages[index])
    ? { messages, more: current.more }
    : current;
}

export function prependHistory(
  current: MessagePage,
  before: number,
  previous: MessagePage,
): MessagePage {
  if (current.messages[0]?.seq !== before) return current;
  return {
    messages: [
      ...previous.messages.filter((row) => row.seq < before),
      ...current.messages,
    ],
    more: previous.more,
  };
}

// Each run has one row per step. Replace the entire latest batch, including
// retries, and keep older runs only when the two batches still overlap.
export function refreshTaskHistory(
  current: BotTaskPage,
  latest: BotTaskPage,
): BotTaskPage {
  const boundary = latest.tasks.at(-1)?.ref.runId;
  if (!boundary || !latest.more) return latest;
  const start = current.tasks.findIndex((task) => task.ref.runId === boundary);
  if (start < 0) return latest;
  const older = current.tasks.slice(start + current.tasks[start]!.total);
  return { tasks: [...latest.tasks, ...older], more: current.more };
}

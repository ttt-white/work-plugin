import type { BotConversation, BotInboxEntry } from "./contracts.ts";
import { botTaskState } from "./bot-states.ts";

export const inboxKinds: Record<string, string> = {
  report: "交付",
  attention: "处理请求",
  error: "未完成",
  collect: "收集",
  form: "表单",
  follow: "建议",
  question: "提问",
  item: "事项",
  notice: "提醒",
  proposal: "派单建议",
};
export const inboxStates: Record<string, string> = {
  ...botTaskState,
  open: "待处理",
  closed: "已关闭",
  answered: "已处理",
  expired: "已失效",
  past_due: "已截止",
  retried: "已重试",
  skipped: "已跳过",
  declined: "已拒绝",
};
export const inboxGroups = {
  pending: "待处理",
  running: "进行中",
  snoozed: "已延后",
  current: "待看",
  archived: "已归档",
};
export type InboxGroup = keyof typeof inboxGroups;
export type InboxRow = {
  topicId: string;
  title: string;
  profileId: string;
  status: string;
  preview: string;
  createdAt: number;
  entry?: BotInboxEntry;
};

// The index is ordered by sequence. One conversation may have several
// outstanding exchanges, but a draft has one current version per topic.
export function groupBotInbox(
  entries: BotInboxEntry[],
  conversations: BotConversation[],
) {
  const groups: Record<InboxGroup, InboxRow[]> = {
    pending: [],
    running: [],
    snoozed: [],
    current: [],
    archived: [],
  };
  let deadline = Infinity;
  const covered = new Set<string>();
  const drafts = new Set<string>();
  for (const entry of entries) {
    const { kind, link, topicId, status, profileId, createdAt } = entry;
    const target = link || topicId;
    const preview = (entry.summary || entry.body)
      .replaceAll("**", "")
      .replace(/\s+/g, " ")
      .trim();
    const title =
      entry.wants ||
      (kind === "attention"
        ? entry.body
        : kind === "notice"
          ? entry.body.split("\n", 1)[0]
          : "") ||
      entry.title;
    const row = {
      topicId: target,
      profileId,
      title,
      status,
      preview,
      createdAt,
      entry,
    };
    groups[entry.archived ? "archived" : "current"].push(row);
    if (entry.status === "open" && entry.deadline)
      deadline = Math.min(deadline, entry.deadline);
    if (!entry.pending) continue;
    if (kind === "proposal") {
      if (drafts.has(target)) continue;
      drafts.add(target);
    }
    // Hide the fallback for the same status only. An older failed report
    // must not hide a new approval or an unrelated draft in this topic.
    if (kind === "proposal" || kind === "attention" || kind === "report")
      covered.add(status + ":" + target);
    if (entry.archived) continue;
    if (entry.snoozedUntil) deadline = Math.min(deadline, entry.snoozedUntil);
    groups[entry.snoozedUntil ? "snoozed" : "pending"].push(row);
  }
  for (const topic of conversations) {
    if (topic.kind !== "topic") continue;
    const {
      id: topicId,
      title,
      profileId,
      status,
      preview,
      updatedAt: createdAt,
    } = topic;
    const row = { topicId, title, profileId, status, preview, createdAt };
    if (["waiting", "asking", "draft", "unconfirmed"].includes(status)) {
      if (!covered.has(status + ":" + topicId)) groups.pending.push(row);
    } else if (
      [
        "active",
        "starting",
        "running",
        "queued",
        "pausing",
        "paused",
        "stopping",
        "ready",
        "blocked",
        "pending",
      ].includes(status)
    ) {
      groups.running.push(row);
    }
  }
  groups.snoozed.sort(
    (a, b) => (a.entry?.snoozedUntil ?? 0) - (b.entry?.snoozedUntil ?? 0),
  );
  return {
    groups,
    deadline,
    total:
      groups.pending.length + groups.running.length + groups.snoozed.length,
  };
}

export function inboxMatches(row: InboxRow, term: string, name: string) {
  if (!term) return true;
  const entry = row.entry;
  return [
    row.title,
    row.preview,
    name,
    inboxStates[row.status],
    entry?.title,
    entry?.body,
    entry && inboxKinds[entry.kind],
  ].some((s) => s?.toLowerCase().includes(term));
}

export function inboxTime(at: number, now = new Date()) {
  const date = new Date(at);
  if (date.toDateString() === now.toDateString())
    return date.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "昨天";
  return date.toLocaleDateString("zh-CN", {
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    month: "numeric",
    day: "numeric",
  });
}

export function nextInboxMorning(now = new Date()) {
  const morning = new Date(now);
  morning.setDate(morning.getDate() + 1);
  morning.setHours(9, 0, 0, 0);
  return morning.getTime();
}

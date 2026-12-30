import type {
  BotConversation,
  BotMention,
  BotProfile,
  BotSessionExcerpt,
  SessionRecord,
} from "./contracts.ts";
import type { SessionIdentities } from "./session-archive.ts";
import {
  VAULT_AGENTS,
  vaultMessages,
  vaultPreviewText,
  type VaultAgent,
} from "./vault-view.ts";

export type BotDraft = { body: string; mentions: BotMention[] };
export type MentionTarget = { start: number; end: number; query: string };
export type MentionChoice = {
  kind: "profile" | "item" | "conversation";
  id: string;
  name: string;
  avatar: string;
  detail: string;
  searchText?: string;
  agent?: VaultAgent;
};

const insideWord = /[\w.+/@＠-]/;

export function needsMentionSpace(body: string, pos: number) {
  return pos > 0 && insideWord.test(body[pos - 1]!);
}

// Match the token at the caret, including in unspaced CJK prose. Email
// addresses, scoped paths and package versions are ordinary message text.
export function mentionAt(
  draft: BotDraft,
  caret: number,
): MentionTarget | undefined {
  const before = draft.body.slice(0, caret);
  const start = Math.max(before.lastIndexOf("@"), before.lastIndexOf("＠"));
  if (start < 0 || needsMentionSpace(before, start)) return;
  if (
    draft.mentions.some(
      (m) => start >= m.start && start <= m.start + m.label.length,
    )
  )
    return;
  const query = before.slice(start + 1);
  if (query.length > 140 || /[\s，。！？、；：,;!?]/.test(query)) return;
  return { start, end: caret, query };
}

// Also recognise complete names pasted or typed without choosing a row.
// Conversation data always requires an explicit selection, even if a user
// happens to type the title of an existing conversation.
export function withNamedProfiles(
  draft: BotDraft,
  profiles: BotProfile[],
): BotDraft {
  const { body } = draft;
  if (!body.includes("@")) return draft;
  const mentions = [...draft.mentions];
  const names = profiles
    .filter((p) => !p.disabled && p.name)
    .sort((a, b) => b.name.length - a.name.length);
  for (
    let start = body.indexOf("@");
    start !== -1;
    start = body.indexOf("@", start + 1)
  ) {
    if (
      needsMentionSpace(body, start) ||
      mentions.some(
        (m) => start >= m.start && start <= m.start + m.label.length,
      )
    )
      continue;
    const profile = names.find(
      (p) =>
        body.startsWith(p.name, start + 1) &&
        !/[\w@]/.test(body[start + p.name.length + 1] ?? ""),
    );
    if (
      profile &&
      !mentions.some(
        (m) => m.start > start && m.start <= start + profile.name.length,
      )
    ) {
      mentions.push({
        kind: "profile",
        id: profile.id,
        label: profile.name,
        start,
      });
    }
  }
  if (mentions.length === draft.mentions.length) return draft;
  return { body, mentions: mentions.sort((a, b) => a.start - b.start) };
}

// A textual edit invalidates any reference that it intersects. Never recover
// a removed reference by guessing from a matching label elsewhere in a draft.
export function editBotDraft(
  draft: BotDraft,
  body: string,
  caret = body.length,
  selection?: { start: number; end: number },
): BotDraft {
  if (!draft.mentions.length) return { body, mentions: [] };
  const old = draft.body;
  const shift = body.length - old.length;
  let start = 0;
  while (
    start < Math.min(caret, selection?.start ?? old.length) &&
    body[start] === old[start]
  )
    start++;
  let end = body.length;
  while (
    end > caret &&
    end - shift > (selection?.end ?? start) &&
    body[end - 1] === old[end - shift - 1]
  )
    end--;
  const mentions: BotMention[] = [];
  for (const m of draft.mentions) {
    if (m.start + m.label.length + 1 <= start) mentions.push(m);
    else if (m.start >= end - shift)
      mentions.push({ ...m, start: m.start + shift });
  }
  return { body, mentions };
}

export function trimBotDraft({ body, mentions }: BotDraft): BotDraft {
  const offset = body.length - body.trimStart().length;
  return {
    body: body.trim(),
    mentions: mentions.map((m) => ({ ...m, start: m.start - offset })),
  };
}

export function insertMention(
  draft: BotDraft,
  target: MentionTarget,
  choice: MentionChoice,
) {
  const { kind, id, name } = choice;
  const label =
    kind === "profile"
      ? name
      : (kind === "item" ? "事项" : "对话") + "「" + name + "」";
  const { start, end } = target;
  const head = draft.body.slice(0, start) + "@" + label + " ";
  const next = editBotDraft(
    draft,
    head + draft.body.slice(end).replace(/^ /, ""),
    head.length,
    { start, end },
  );
  next.mentions.push({ kind, id, label, start });
  next.mentions.sort((a, b) => a.start - b.start);
  return { draft: next, caret: head.length };
}

type BotSession = { record: SessionRecord; name: string; agent: VaultAgent };
export type BotSessions = ReadonlyMap<string, BotSession>;

// Imported conversations sometimes use a whole prompt and a forwarding
// signature as their title. Keep that metadata out of both the chip and the
// selected excerpt. The underlying record is unchanged for navigation.
function withoutSignature(text: string) {
  return text
    .replace(/(?:\s*(?:—{1,}|-{2,})\s*|\n\s*)From\s+DM\b[\s\S]*$/i, "")
    .trim();
}
function sessionTitle(record: SessionRecord) {
  return (
    vaultPreviewText(
      withoutSignature(
        record.title || record.firstPrompt || record.preview || "",
      ),
    ) || "未命名会话"
  );
}
export function conversationLabel(raw: string) {
  const title = withoutSignature(raw) || "未命名会话";
  if (Array.from(title).length <= 26) return title;
  // Prefer a named subject and deliverable when the title is a request.
  const subject =
    /(?:关于|围绕)\s*([^，。！？,;；]{2,22}?)(?:的|最)?(热门|最热|最新|相关|近期)(?:的)?(?:内容|新闻|动态|信息|数据|项目|资讯)/.exec(
      title,
    );
  const format = /(简报|周报|月报|日报|报告|总结|清单|摘要)/.exec(title);
  if (subject && format) {
    const qualifier =
      subject[2] === "最热" ? "热门" : subject[2] === "相关" ? "" : subject[2];
    return subject[1]!.trim() + qualifier + format[1];
  }
  const first = title
    .split(/[。！？；\n]|[，,]\s*(?:然后|再|并|需要|最后)/, 1)[0]
    ?.trim();
  if (first && first.length >= 4 && first.length <= 26) return first;
  const parts =
    typeof Intl.Segmenter === "function"
      ? Array.from(new Intl.Segmenter().segment(title), (part) => part.segment)
      : Array.from(title);
  return parts.length > 26
    ? parts.slice(0, 25).join("").trimEnd() + "…"
    : title;
}

// The same live tab may host a new conversation after /new. Use its first
// message identity until the provider assigns a permanent session ID.
export function mentionSessions(
  history: readonly SessionRecord[],
  identities: SessionIdentities,
  archived: ReadonlySet<string>,
  projects: readonly { path: string }[],
): BotSessions {
  const result = new Map<string, BotSession>();
  // The AI vault also indexes logs from folders never added to Work. Match
  // the same registered checkout paths as the project sidebar, before
  // deduplication, sorting, title extraction, search or mention resolution.
  const registered = new Set(
    projects.map((project) => project.path).filter(Boolean),
  );
  if (!registered.size) return result;
  const visible = history.filter(
    (record) => registered.has(record.projectPath) && !archived.has(record.id),
  );
  for (const record of visible.sort((a, b) => b.updatedAt - a.updatedAt)) {
    const agent = VAULT_AGENTS.find((value) => value === record.agent);
    if (
      !agent ||
      !vaultMessages(record).some(
        (m) => (m.role === "user" || m.role === "assistant") && m.text?.trim(),
      )
    )
      continue;
    const live = identities.get(record.id);
    const id = live?.source || (live ? "live:" + live.local : record.id);
    if (
      archived.has(id) ||
      result.has(id) ||
      (record.id.startsWith("live:") && !live)
    )
      continue;
    const name = conversationLabel(sessionTitle(record));
    result.set(id, { record, name, agent });
  }
  return result;
}

// Resolve the latest, non-archived preview at send time. Neither the draft
// nor the persisted mention carries a conversation body or a log path.
export function sessionExcerpts(
  mentions: BotMention[],
  sessions: BotSessions,
): BotSessionExcerpt[] {
  const selected = new Map<string, BotSessionExcerpt>();
  for (const { kind, id, label } of mentions) {
    if (kind !== "conversation") continue;
    const session = sessions.get(id);
    if (!session || label !== "对话「" + session.name + "」")
      throw new Error(
        "提及的对话已归档、已变更或项目已移除，请删除后重新选择。",
      );
    const messages = vaultMessages(session.record)
      .filter(
        ({ role, text }) =>
          (role === "user" || role === "assistant") && text?.trim(),
      )
      .map(({ role, text }) => ({
        role,
        text: Array.from(withoutSignature(text)).slice(0, 200).join(""),
      }))
      .filter(({ text }) => text)
      .slice(-4);
    if (!messages.length)
      throw new Error("提及的对话暂无可引用的文字，请删除后重新选择。");
    selected.set(id, {
      id,
      agent: session.agent,
      projectPath: session.record.projectPath,
      title: session.name,
      messages,
    });
  }
  if (selected.size > 3)
    throw new Error("一条消息最多引用 3 个不同的对话，请减少引用后重试。");
  return [...selected.values()];
}

export function mentionChoices(
  profiles: BotProfile[],
  rows: BotConversation[],
  sessions: BotSessions,
): MentionChoice[] {
  const enabled = new Map(
    profiles.filter((p) => !p.disabled).map((p) => [p.id, p]),
  );
  const choices: MentionChoice[] = [];
  for (const p of enabled.values()) {
    choices.push({
      kind: "profile",
      id: p.id,
      name: p.name,
      avatar: p.avatar || "🤖",
      detail: p.role,
    });
  }
  for (const c of rows) {
    if (c.kind === "topic")
      choices.push({
        kind: "item",
        id: c.id,
        name: c.title,
        avatar: "",
        detail: c.status,
      });
  }
  for (const [id, { record, agent, name }] of sessions) {
    choices.push({
      kind: "conversation",
      id,
      name,
      agent,
      avatar: "",
      detail: record.projectName,
      searchText: sessionTitle(record),
    });
  }
  return choices;
}

// Pasted labels have no verified session ID. Offer a bounded picker before
// sending an ambiguous title. The plain-text path never attaches an excerpt.
export function ambiguousConversation(draft: BotDraft, sessions: BotSessions) {
  for (const match of draft.body.matchAll(/[@＠]对话「([^「」\r\n]+)」/gu)) {
    const start = match.index;
    if (
      needsMentionSpace(draft.body, start) ||
      draft.mentions.some(
        (m) => start >= m.start && start <= m.start + m.label.length,
      )
    )
      continue;
    const options = [];
    for (const [id, s] of sessions) {
      if (s.name !== match[1]) continue;
      options.push({
        id,
        agent: s.agent,
        project: s.record.projectName,
        updatedAt: s.record.updatedAt,
      });
      if (options.length === 6) break;
    }
    if (options.length > 1) return { start, name: match[1]!, options };
  }
  return undefined;
}
export function bindConversation(
  draft: BotDraft,
  sessions: BotSessions,
  start: number,
  id: string,
): BotDraft {
  const candidate = ambiguousConversation(draft, sessions);
  if (
    !candidate ||
    candidate.start !== start ||
    !candidate.options.some((v) => v.id === id)
  )
    throw new Error("所选对话已经变化，请重新选择。");
  const label = "对话「" + candidate.name + "」";
  const body = draft.body.slice(0, start) + "@" + draft.body.slice(start + 1);
  const selected: BotMention = { kind: "conversation", start, label, id };
  return {
    body,
    mentions: [...draft.mentions, selected].sort((a, b) => a.start - b.start),
  };
}

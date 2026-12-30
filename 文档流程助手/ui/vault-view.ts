export const VAULT_AGENTS = ["claude", "codex", "pi", "antigravity"] as const;
export const VAULT_DEPTHS = [250, 500, 750, 1000] as const;
export const VAULT_SCOPES = {
  workspace: "当前工作区",
  project: "当前项目",
  all: "全部工作区",
} as const;
export type VaultScope = keyof typeof VAULT_SCOPES;
export type VaultAgent = (typeof VAULT_AGENTS)[number];
export type VaultDepth = (typeof VAULT_DEPTHS)[number];
export type VaultGroup = "project" | "folder" | "agent";
export type VaultView = {
  agents: readonly VaultAgent[];
  group: VaultGroup;
  hideEmpty: boolean;
  depth: VaultDepth;
};

export const DEFAULT_VAULT_VIEW: VaultView = {
  agents: VAULT_AGENTS,
  group: "project",
  hideEmpty: false,
  depth: 250,
};
export const VAULT_VIEW_KEY = "work:ai-vault-view:v1";

// Empty Go slices can arrive as null even when the generated client declares an array.
export function vaultMessages<T>({ messages }: { messages: T[] | null }): T[] {
  return messages ?? [];
}

// Shorten the displayed title after decoding it, so the tab never ends in a partial entity or emoji.
export function vaultTabTitle(raw: string) {
  const title = vaultPreviewText(raw) || raw;
  if (title.length <= 36) return title;
  const characters =
    typeof Intl.Segmenter === "function"
      ? Array.from(new Intl.Segmenter().segment(title), (part) => part.segment)
      : Array.from(title);
  return characters.length > 36
    ? characters.slice(0, 36).join("") + "…"
    : title;
}

export function vaultCodexResume(
  record: { id: string; agent: string; filePath: string; projectPath: string },
  workspace: string,
) {
  if (
    !workspace ||
    record.projectPath !== workspace ||
    record.agent !== "codex" ||
    !record.filePath
  )
    return null;
  const threadId =
    /^codex:([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.exec(
      record.id,
    )?.[1];
  return threadId ? { threadId, filePath: record.filePath } : null;
}

export function normalizeVaultView(value: unknown): VaultView {
  if (typeof value !== "object" || value === null) return DEFAULT_VAULT_VIEW;
  const entry = value as Record<string, unknown>;
  const agents = Array.isArray(entry["agents"]) ? entry["agents"] : undefined;
  const group = entry["group"];
  // Older preferences persisted the three supported agents even for "all".
  const allLegacy =
    entry["agentVersion"] === undefined &&
    agents?.length === 3 &&
    ["claude", "codex", "pi"].every((id) => agents.includes(id));
  return {
    agents:
      agents && !allLegacy
        ? VAULT_AGENTS.filter((agent) => agents.includes(agent))
        : VAULT_AGENTS,
    group: group === "agent" || group === "folder" ? group : "project",
    hideEmpty: entry["hideEmpty"] === true,
    depth: VAULT_DEPTHS.find((depth) => depth === entry["depth"]) ?? 250,
  };
}

export function nextVaultDepth(depth: VaultDepth, indexed: number) {
  return indexed >= depth
    ? VAULT_DEPTHS.find((candidate) => candidate > depth)
    : undefined;
}

export function vaultAdjustmentCount(view: VaultView): number {
  return (
    Number(!VAULT_AGENTS.every((agent) => view.agents.includes(agent))) +
    Number(view.group !== "project") +
    Number(view.hideEmpty) +
    Number(view.depth !== 250)
  );
}

export function filterVaultRows<
  T extends { agent: string; messageCount: number },
>(rows: readonly T[], view: VaultView): T[] {
  const enabled = new Set<string>(view.agents);
  return rows.filter(
    (row) =>
      enabled.has(row.agent) && (!view.hideEmpty || row.messageCount > 0),
  );
}

export function vaultDetailTurns<T extends { role: string; text: string }>(
  title: string,
  messages: readonly T[],
  firstPrompt = "",
) {
  const normalize = (value: string) => vaultPreviewText(value).toLowerCase();
  const heading = normalize(title);
  const prompt = normalize(firstPrompt);
  const turns: T[] = [];
  let previousText = "";
  for (const item of messages) {
    if (item.role !== "user" && item.role !== "assistant") continue;
    const text = normalize(item.text);
    if (!text) continue;
    if (
      item.role === "user" &&
      (matchesPrompt(text, heading) || matchesPrompt(text, prompt))
    )
      continue;
    if (turns.at(-1)?.role === item.role && previousText === text) continue;
    turns.push(item);
    previousText = text;
  }
  return turns.slice(-3);
}

// The index truncates titles, prompts and recent messages at different lengths.
function matchesPrompt(text: string, prompt: string) {
  if (text === prompt) return true;
  const shorter = text.length < prompt.length ? text : prompt;
  const longer = text.length < prompt.length ? prompt : text;
  return shorter.length >= 24 && longer.startsWith(shorter.replace(/…$/, ""));
}

export function cleanVaultDisplayText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const skillMatch = /<skill\s+[^>]*name=["']([^"']+)["'][^>]*>/i.exec(trimmed);
  if (skillMatch) {
    const endIdx = trimmed.toLowerCase().indexOf("</skill>");
    if (endIdx >= 0) {
      const after = trimmed
        .slice(endIdx + "</skill>".length)
        .replace(/\s+/g, " ")
        .trim();
      if (after) return after;
    }
    if (skillMatch[1]) return `/skill:${skillMatch[1].trim()}`;
  }
  return trimmed
    .replace(
      /<\/?(?:skill|command-name|command-message|command-args|system-reminder)[^>]*>/gi,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}

const previewEntities: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
};

function decodePreviewEntity(source: string, name: string) {
  if (!name.startsWith("#")) return previewEntities[name] ?? source;
  const code =
    name[1]?.toLowerCase() === "x"
      ? Number.parseInt(name.slice(2), 16)
      : Number(name.slice(1));
  if (code === 9 || code === 10 || code === 13) return " ";
  if (code < 32 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff))
    return source;
  return String.fromCodePoint(code);
}

// The index returns flattened, often incomplete Markdown fragments. Keep them as text
// and leave the source used by copy, handoff and resume untouched.
export function vaultPreviewText(raw: string): string {
  const clean = cleanVaultDisplayText(raw);
  if (!/[&*_\x60#~|[]/.test(clean)) return clean;
  let text = clean
    .replace(
      /&(amp|apos|gt|lt|nbsp|quot|#\d{1,7}|#[xX][\da-fA-F]{1,6});/g,
      decodePreviewEntity,
    )
    .replace(/(^|\s)#{1,6}\s+/g, "$1")
    .replace(/!?\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\x60{1,3})([^\x60]+)\1/g, "$2")
    .replace(/(\*\*|~~)(?![*/\\])(\S(?:.*?\S)?)\1(?![*/\\])/g, "$2")
    .replace(/(^|\s)__(\S.*?)__(?=\s|$)/g, "$1$2");
  if (text.endsWith("…"))
    text = text.replace(/(^|[\s：，。；])(?:\*\*(?![/\\])|\x60)(?=\S)/g, "$1");
  // A divider identifies a table even after line breaks have been collapsed.
  // Ordinary pipes in shell commands and union types are meaningful.
  const divider = /\|(?:\s*:?-{2,}:?\s*\|){2,}/;
  if (divider.test(text)) {
    const start = text.indexOf("|");
    const cells = text
      .slice(start)
      .replace(divider, " ")
      .replace(/^\||\|$/g, "");
    text =
      text.slice(0, start) +
      cells.replace(/\s*\|\s*\|\s*/g, "；").replace(/\s*\|\s*/g, " · ");
  }
  return text.replace(/\s+/g, " ").trim() || clean;
}

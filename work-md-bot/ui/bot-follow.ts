import type { BotFollowRun, BotInboxEntry } from "./contracts.ts";

export const followPresets = {
  "0 9 * * 1-5": "工作日 09:00",
  "0 9 * * *": "每天 09:00",
  "0 9 * * 1": "每周一 09:00",
  "0 * * * *": "每小时",
  "*/30 * * * *": "每 30 分钟",
  once: "只执行一次",
  custom: "自定义 cron",
};

export function clipFollowName(text: string, limit = 40) {
  return text
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, limit)
    .replace(/[\ud800-\udbff]$/, "");
}

const numerals = "零一二三四五六七八九";
function digit(value: string) {
  if (/^\d+$/.test(value)) return Number(value);
  if (value === "两") return 2;
  if (/^[零一二三四五六七八九]$/.test(value)) return numerals.indexOf(value);
  if (!/^[一二三四五]?十[一二三四五六七八九]?$/.test(value)) return NaN;
  const [left, right] = value.split("十");
  return (
    (left ? numerals.indexOf(left) : 1) * 10 +
    (right ? numerals.indexOf(right) : 0)
  );
}
export function localMinute(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export type FollowFields = {
  name: string;
  prompt: string;
  rule: string;
  once: string;
};

// Local deterministic input assistance. Unrecognised time expressions stay
// in the field for explicit correction, never quietly turn into a schedule.
export function parseFollowLine(
  value: string,
  now = new Date(),
): Partial<FollowFields> | undefined {
  const text = value.trim().replace(/^(?:请帮我|帮我|请)\s*/, "");
  const interval =
    /^每\s*(?:隔\s*)?(半小时|小时|\d+\s*分钟)\s*[,，、]?\s*(.*)$/u.exec(text);
  const result = (rule: string, body: string, once = "") => {
    const prompt = body.replace(/^\s*(?:请帮我|帮我|请)?\s*/, "").trim();
    return {
      rule,
      once,
      ...(prompt ? { name: clipFollowName(prompt), prompt } : {}),
    };
  };
  if (interval) {
    const time = interval[1]!;
    const minutes =
      time === "半小时" ? 30 : time === "小时" ? 60 : Number.parseInt(time, 10);
    if (minutes < 10 || minutes > 60 || 60 % minutes !== 0) return;
    return result(
      minutes === 60 ? "0 * * * *" : "*/" + minutes + " * * * *",
      interval[2]!,
    );
  }
  const match =
    /^(?:每个?工作日|工作日|每天|每日|每周[一二三四五六日天]|今天|明天|后天)\s*(?:的\s*)?(凌晨|早上|上午|中午|下午|晚上)?\s*([\d一二两三四五六七八九十零]{1,3})\s*(?:[:：](\d{1,2})|[点时](半|[\d一二三四五六七八九十零]{1,3}分?)?)\s*[,，、]?\s*(.*)$/u.exec(
      text,
    );
  if (!match) return;
  const [, part, h, m1, m2, body] = match;
  let hour = digit(h!);
  const minute = m1
    ? Number(m1)
    : m2 === "半"
      ? 30
      : m2
        ? digit(m2.replace(/分$/, ""))
        : 0;
  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    hour < 0 ||
    hour >= 24 ||
    minute < 0 ||
    minute >= 60 ||
    (part && (hour > 12 || (hour === 0 && part !== "凌晨")))
  )
    return;
  if (m1 && /^\d/.test(body!)) return;
  if (
    (part && ["下午", "晚上"].includes(part) && hour < 12) ||
    (part === "中午" && hour <= 6)
  )
    hour += 12;
  if (part === "凌晨" && hour === 12) hour = 0;
  const relative = ["今天", "明天", "后天"].indexOf(text.slice(0, 2));
  if (relative !== -1) {
    const date = new Date(now);
    date.setDate(date.getDate() + relative);
    date.setHours(hour, minute, 0, 0);
    if (date.getHours() !== hour || date.getMinutes() !== minute || date <= now)
      return;
    return result("once", body!, localMinute(date));
  }
  const day = text.startsWith("每周")
    ? String("日一二三四五六天".indexOf(text[2]!) % 7)
    : text.slice(0, 5).includes("工作日")
      ? "1-5"
      : "*";
  return result([minute, hour, "*", "*", day].join(" "), body!);
}
export function applyFollowLine(
  fields: FollowFields,
  patch: Partial<FollowFields>,
  touched: ReadonlySet<keyof FollowFields>,
): FollowFields {
  return {
    ...fields,
    ...Object.fromEntries(
      (Object.keys(patch) as (keyof FollowFields)[])
        .filter((key) => !touched.has(key))
        .map((key) => [key, patch[key]]),
    ),
  };
}

export type RunGroup = {
  head: BotFollowRun;
  older: BotFollowRun[];
  retry: boolean;
};
// One list per plan. Only the true latest occurrence can be retried. A
// completed report already shown in the thread serves as its own divider.
export function groupFollowRuns(
  runs: readonly BotFollowRun[],
  messages: readonly number[],
): RunGroup[] {
  const groups: RunGroup[] = [];
  let separated = false;
  for (const row of runs.slice(0, 30)) {
    if (row.posted && row.status === "completed") {
      separated = true;
      continue;
    }
    const group = groups.at(-1);
    const prev = group?.older.at(-1) ?? group?.head;
    if (
      !separated &&
      group &&
      prev &&
      row.status === prev.status &&
      !["running", "asking", "waiting"].includes(row.status) &&
      !messages.some((at) => at > row.createdAt && at <= prev.createdAt)
    )
      group.older.push(row);
    else
      groups.push({
        head: row,
        older: [],
        retry: row.id === runs[0]?.id && row.status === "failed",
      });
    separated = false;
  }
  return groups;
}

export function groupBotNotices(notices: readonly BotInboxEntry[]) {
  const groups: { item: BotInboxEntry; count: number }[] = [];
  for (const item of notices) {
    const last = groups.at(-1);
    if (
      last &&
      last.item.topicId === item.topicId &&
      last.item.title === item.title &&
      last.item.kind === item.kind
    )
      last.count++;
    else groups.push({ item, count: 1 });
  }
  return groups;
}

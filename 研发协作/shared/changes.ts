import { diffChars, diffLines } from 'diff';

export type Edit = { start: number; end: number; text: string };
// Map a draft back to offsets in the original text. Bound the cost of a
// wholesale rewrite. Callers either re-render Markdown or request review.
export function edits(base: string, next: string, lines = false) {
  const limits = { maxEditLength: 1600, timeout: 150 };
  const parts = lines ? diffLines(base, next, limits) : diffChars(base, next, limits);
  if (!parts) return null;
  const result: Edit[] = [];
  let pos = 0;
  for (const part of parts) {
    if (part.added || part.removed) {
      let e = result.at(-1);
      if (!e || e.end !== pos) {
        e = { start: pos, end: pos, text: '' };
        result.push(e);
      }
      if (part.added) e.text += part.value;
      else e.end += part.value.length;
    }
    if (!part.added) pos += part.value.length;
  }
  return result;
}

export function applyEdits(base: string, changes: Edit[]) {
  let i = 0,
    result = '';
  for (const change of changes) {
    result += base.slice(i, change.start) + change.text;
    i = change.end;
  }
  return result + base.slice(i);
}

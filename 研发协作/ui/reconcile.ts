import { applyEdits, edits } from '../shared/changes.ts';
import type { Changes, Form } from '../shared/protocol.ts';

// Reconcile independent paragraphs, rows and insertions against the same
// baseline. Never transplant a relative image marker into a changed image set.
function mergeText(before: string, latest: string, draft: string) {
  if (before === latest) return draft;
  const ours = edits(before, draft, true),
    theirs = edits(before, latest, true);
  const conflict = () =>
    new Error('描述的同一位置也有改动，无法自动合并。草稿仍在，请先复制修改的文字，再打开最新工单。');
  if (!ours || !theirs) throw conflict();
  const combined = [...theirs];
  for (const oursEdit of ours) {
    if (theirs.some((e) => e.start === oursEdit.start && e.end === oursEdit.end && e.text === oursEdit.text)) continue;
    if (theirs.some((e) => e.start === oursEdit.start || (e.start < oursEdit.end && oursEdit.start < e.end)))
      throw conflict();
    combined.push(oursEdit);
  }
  return applyEdits(
    before,
    combined.sort((a, b) => a.start - b.start),
  );
}
export function reconcile(before: Form, latest: Form, draft: Changes) {
  const fields: Changes['fields'] = {};
  const overlaps: string[] = [];
  for (const [key, value] of Object.entries(draft.fields)) {
    const prev = before.fields.find((f) => f.key === key),
      current = latest.fields.find((f) => f.key === key);
    if (current?.value === value) continue;
    if (!current || !prev || current.reason || prev.type !== current.type)
      throw new Error((prev?.label || key) + '的配置已变化。草稿已保留，请先在 TAPD 核对。');
    if (current.value !== prev.value) overlaps.push(current.label);
    fields[key] = value;
  }
  const changes: Changes = { fields };
  if (draft.description !== undefined && draft.description !== before.markdown) {
    if (
      !latest.fields.some((f) => f.type === 'description' && !f.reason) ||
      before.mediaFingerprint !== latest.mediaFingerprint
    )
      throw new Error('描述中的图片、链接或编辑权限已变化。草稿仍在，请先复制修改的文字，再打开最新工单。');
    if (draft.description !== latest.markdown) {
      const text = mergeText(before.markdown, latest.markdown, draft.description);
      if (text !== latest.markdown) changes.description = text;
    }
  }
  return { changes, overlaps };
}

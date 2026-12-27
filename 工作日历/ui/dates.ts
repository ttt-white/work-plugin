const pad = (n: number) => String(n).padStart(2, '0');
export function localDate(d = new Date()) {
  return String(d.getFullYear()).padStart(4, '0') + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
export function localDay(key: string) {
  return new Date(key + 'T12:00:00');
}
export function offset(key: string, days: number) {
  const d = localDay(key);
  d.setDate(d.getDate() + days);
  return localDate(d);
}
export function moveMonth(key: string, n: number) {
  const d = localDay(key + '-01');
  d.setMonth(d.getMonth() + n);
  return localDate(d).slice(0, 7);
}
export function calendar(month: string) {
  const first = month + '-01';
  const lead = (localDay(first).getDay() + 6) % 7;
  const days = localDay(offset(moveMonth(month, 1) + '-01', -1)).getDate();
  return Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => offset(first, i - lead));
}
export const dayLabel = (key: string) =>
  localDay(key).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });

// Keep the selected day of month when possible, clamping the 29th–31st.
export function adjacentMonth(date: string, step: number) {
  const month = moveMonth(date.slice(0, 7), step);
  const last = offset(moveMonth(month, 1) + '-01', -1);
  const wanted = month + date.slice(7);
  return wanted > last ? last : wanted;
}

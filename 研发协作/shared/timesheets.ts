export const timesheetPageSize = 20;
export const timesheetMemoLimit = 1000;

export function validSpentDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + 'T12:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function validTimeSpent(duration: string) {
  return duration.length <= 20 && /^\d+(?:\.\d+)?$/.test(duration) && Number.isFinite(Number(duration)) && Number(duration) > 0;
}

export function timeSpentKey(duration: string) {
  const [whole = '', fraction = ''] = duration.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  return (whole.replace(/^0+(?=\d)/, '') || '0') + (trimmed ? '.' + trimmed : '');
}

export function todayDate(now = new Date()) {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}

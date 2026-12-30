const clock = (v: number) => String(v).padStart(2, '0');
export const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const days = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
export const repeats = { hourly: '每小时', daily: '每天', weekdays: '工作日', weekly: '每周', custom: '自定义 cron' };
export type SchedulePicker = { preset: keyof typeof repeats; time: string; day: number; custom: string };
export function pickerRule({ preset, time, day, custom }: SchedulePicker, cron = false) {
  if (preset === 'custom') return custom.trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !days[day]) return '';
  const h = Number(time.slice(0, 2)),
    m = Number(time.slice(3));
  if (cron)
    return [m, preset === 'hourly' ? '*' : h, '*', '*', preset === 'weekly' ? day : preset === 'weekdays' ? '1-5' : '*'].join(
      ' ',
    );
  if (preset === 'hourly') return `FREQ=HOURLY;BYMINUTE=${m}`;
  const freq = preset === 'daily' ? 'DAILY' : 'WEEKLY;BYDAY=' + (preset === 'weekly' ? days[day] : 'MO,TU,WE,TH,FR');
  return `FREQ=${freq};BYHOUR=${h};BYMINUTE=${m}`;
}

/** Only convert a lossless preset. A valid but unusual expression must survive an unrelated edit. */
export function rulePicker(rule: string): SchedulePicker {
  const custom: SchedulePicker = { preset: 'custom', custom: rule, time: '09:00', day: 1 };
  const match = /^FREQ=(HOURLY|DAILY|WEEKLY)(?:;BYDAY=([A-Z,]+))?(?:;BYHOUR=(\d+))?;BYMINUTE=(\d+)$/.exec(rule);
  if (!match) return custom;
  const day = days.indexOf(match[2] ?? '');
  const preset = match[1] === 'HOURLY' ? 'hourly' : match[1] === 'DAILY' ? 'daily' : day === -1 ? 'weekdays' : 'weekly';
  const candidate: SchedulePicker = {
    preset,
    time: clock(Number(match[3] ?? 0)) + ':' + clock(Number(match[4])),
    day: day < 0 ? 1 : day,
    custom: '',
  };
  return pickerRule(candidate) === rule ? candidate : custom;
}
export function scheduleLabel(rule: string) {
  const { preset, time, day } = rulePicker(rule);
  switch (preset) {
    case 'hourly':
      return '每小时 :' + time.slice(3);
    case 'weekly':
      return '每' + weekdays[day] + ' ' + time;
    case 'custom':
      return rule;
    default:
      return repeats[preset] + ' ' + time;
  }
}

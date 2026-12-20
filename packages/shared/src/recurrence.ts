export interface RecurrencePreset {
  id: string;
  label: string;
  rule: string;
}

export const RECURRENCE_PRESETS: RecurrencePreset[] = [
  { id: 'daily', label: 'Every day', rule: 'FREQ=DAILY' },
  { id: 'weekdays', label: 'Every weekday', rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' },
  { id: 'weekly', label: 'Every week', rule: 'FREQ=WEEKLY' },
  { id: 'biweekly', label: 'Every 2 weeks', rule: 'FREQ=WEEKLY;INTERVAL=2' },
  { id: 'monthly', label: 'Every month', rule: 'FREQ=MONTHLY' },
  { id: 'yearly', label: 'Every year', rule: 'FREQ=YEARLY' },
];

const WEEKDAYS: Record<string, string> = {
  MO: 'Mon',
  TU: 'Tue',
  WE: 'Wed',
  TH: 'Thu',
  FR: 'Fri',
  SA: 'Sat',
  SU: 'Sun',
};

export function describeRecurrence(rule: string | null | undefined): string | null {
  if (!rule) return null;
  const parts = Object.fromEntries(
    rule
      .split(';')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        const [k, v = ''] = p.split('=');
        return [k?.toUpperCase() ?? '', v.toUpperCase()];
      }),
  ) as Record<string, string>;

  const freq = parts.FREQ;
  if (!freq) return rule;
  const interval = Number(parts.INTERVAL ?? '1') || 1;
  const prefix = interval > 1 ? `every ${interval} ` : 'every ';

  if (freq === 'DAILY') return interval > 1 ? `${prefix}days` : 'every day';
  if (freq === 'WEEKLY') {
    const days = parts.BYDAY
      ? parts.BYDAY.split(',')
          .map((d) => WEEKDAYS[d] ?? d)
          .join(', ')
      : null;
    if (days) return `${interval > 1 ? prefix + 'weeks on ' : 'weekly on '}${days}`;
    return interval > 1 ? `${prefix}weeks` : 'every week';
  }
  if (freq === 'MONTHLY') {
    const day = parts.BYMONTHDAY;
    if (day) return `${interval > 1 ? prefix + 'months' : 'monthly'} on day ${day}`;
    return interval > 1 ? `${prefix}months` : 'every month';
  }
  if (freq === 'YEARLY') return interval > 1 ? `${prefix}years` : 'every year';
  return rule;
}

export function isRecurring(rule: string | null | undefined): boolean {
  return Boolean(rule && rule.trim().length > 0);
}

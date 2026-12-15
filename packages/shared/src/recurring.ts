export type Frequency = 'weekly' | 'monthly' | 'quarterly' | 'yearly';
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * The next date a recurring entry falls due after `date`. Monthly, quarterly and yearly keep to `anchorDay` of the month,
 * or the month's last day when it is shorter (rent on the 31st falls on 28 February). Weekly is seven days on.
 */
export function nextDue(date: string, frequency: Frequency, anchorDay: number): string {
  const [y, m, d] = date.split('-').map(Number);
  if (frequency === 'weekly') return new Date(Date.UTC(y, m - 1, d + 7)).toISOString().slice(0, 10);
  const step = frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : 12;
  const total = y * 12 + (m - 1) + step, ny = Math.floor(total / 12), nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${pad(nm)}-${pad(Math.min(anchorDay, last))}`;
}

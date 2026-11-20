const pad = (n: number) => String(n).padStart(2, '0');

export function fyOf(date: string, startMonth: number): { label: string; start: string; end: string } {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const sy = m >= startMonth ? y : y - 1;
  const start = `${sy}-${pad(startMonth)}-01`;
  const endY = startMonth === 1 ? sy : sy + 1;
  const endM = startMonth === 1 ? 12 : startMonth - 1;
  const end = `${endY}-${pad(endM)}-${pad(new Date(Date.UTC(endY, endM, 0)).getUTCDate())}`;
  const label = startMonth === 1 ? `${sy}` : `${sy}-${pad((sy + 1) % 100)}`;
  return { label, start, end };
}

export const todayIST = (): string =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

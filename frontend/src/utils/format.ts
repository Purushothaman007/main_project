export const formatWeekNum = (num: number): string => String(num).padStart(2, '0');

/** "Week 01" or "CAT 01". */
export const formatWeekName = (week: { kind: 'lab' | 'cat'; week_number: number }): string =>
  `${week.kind === 'cat' ? 'CAT' : 'Week'} ${formatWeekNum(week.week_number)}`;

/** "1:05:09" or "05:09". */
export const formatTimeLeft = (seconds: number): string => {
  const total = Math.max(0, Math.ceil(seconds));
  const pad = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const rest = `${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
};

/** "Dec 29, 2026". */
export const formatDate = (isoString: string): string => {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

export const formatDateTime = (isoString: string, withYear = false): string => {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString(undefined, {
    year: withYear ? 'numeric' : undefined,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

/** The marks added up. Items without a mark yet are left out, also from the maximum. */
export const addMarks = (
  items: { mark: number | null; max: number }[]
): { mark: number; max: number } => {
  const sum = { mark: 0, max: 0 };
  for (const { mark, max } of items) {
    if (mark === null) continue;
    sum.mark += mark;
    sum.max += max;
  }
  return sum;
};

/** "7.5 / 10 (75%)", or a dash when nothing can be scored yet. */
export const formatShare = (mark: number, max: number): string =>
  max > 0
    ? `${mark.toLocaleString(undefined, { maximumFractionDigits: 2 })} / ${max} (${Math.round((mark / max) * 100)}%)`
    : '—';

/** True when every word of the search text is in one of the values. */
export const matchesSearch = (search: string, values: (string | null)[]): boolean => {
  const text = values.filter(Boolean).join(' ').toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
};

const csvCell = (value: string | number | null): string => {
  let text = String(value ?? '');
  // A leading = + - @ in a name would run as a formula when the file is opened in Excel.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

export const downloadCsv = (fileName: string, rows: (string | number | null)[][]): void => {
  // The byte order mark makes Excel read the file as UTF-8.
  const text = '\ufeff' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
};

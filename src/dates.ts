// Logical dates are local calendar days written as "YYYY-MM-DD". They compare and sort
// correctly as strings. Never derive one from toISOString(): that is the UTC day.

export function dateKey(d: Date): string {
  const y = String(d.getFullYear()).padStart(4, "0");
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export const todayKey = (): string => dateKey(new Date());

export function parseKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export const isDateKey = (key: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(key) && dateKey(parseKey(key)) === key;

export function addDays(key: string, n: number): string {
  const d = parseKey(key);
  return dateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
}

/** Monday of the week containing `key`. */
export const weekStart = (key: string): string => addDays(key, -((parseKey(key).getDay() + 6) % 7));

export const yearOf = (key: string): string => key.slice(0, 4);
export const monthOf = (key: string): string => key.slice(0, 7);

const monthFormat = new Intl.DateTimeFormat(undefined, { month: "long" });
const shortMonthFormat = new Intl.DateTimeFormat(undefined, { month: "short" });
const shortWeekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long" });

const monthName = (key: string): string => monthFormat.format(parseKey(`${monthOf(key)}-01`));
export const monthTitle = (key: string): string => `${monthName(key)} ${yearOf(key)}`;

export const dayNumber = (key: string): string => String(Number(key.slice(8)));
const dayMonth = (key: string): string => `${dayNumber(key)} ${monthName(key)}`;
export const fullDate = (key: string): string => `${dayMonth(key)} ${yearOf(key)}`;

export const shortWeekday = (key: string): string => shortWeekdayFormat.format(parseKey(key));

/** "25 Dec", with the year when it isn't the current one. */
export const shortDate = (key: string, today: string): string =>
  `${dayNumber(key)} ${shortMonthFormat.format(parseKey(key))}` +
  (yearOf(key) === yearOf(today) ? "" : ` ${yearOf(key)}`);

/** "Today, 25 December" / "22 December, Tuesday" / "14 November 2025" (other years). */
export function dateLabel(key: string, today: string): string {
  if (key === today) return `Today, ${dayMonth(key)}`;
  if (key === addDays(today, -1)) return `Yesterday, ${dayMonth(key)}`;
  if (yearOf(key) !== yearOf(today)) return fullDate(key);
  return `${dayMonth(key)}, ${weekdayFormat.format(parseKey(key))}`;
}

/** "21–27 December", "30 November – 6 December"; years only when they are ambiguous. */
export function weekRange(start: string, today: string): string {
  const end = addDays(start, 6);
  if (yearOf(start) !== yearOf(end)) return `${fullDate(start)} – ${fullDate(end)}`;
  const year = yearOf(end) === yearOf(today) ? "" : ` ${yearOf(end)}`;
  if (monthOf(start) === monthOf(end)) return `${dayNumber(start)}–${dayMonth(end)}${year}`;
  return `${dayMonth(start)} – ${dayMonth(end)}${year}`;
}

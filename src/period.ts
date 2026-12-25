// The timeline's date filter. It is a short string, so it can live in the URL:
//   ""                          all time
//   week, month                 the current one
//   week:2026-12-14             the week starting that Monday
//   month:2026-11-01            the month starting that day
//   last-30
//   custom:2026-01-01:2026-02-01   either side can be left empty
import { addDays, dateKey, isDateKey, monthOf, monthTitle, parseKey, weekRange, weekStart } from "./dates";

type Unit = "week" | "month";

export interface Period {
  from: string;
  to: string;
  /** Set for whole weeks and months, which can be stepped through. */
  unit?: Unit;
  title?: string;
}

const monthStart = (key: string): string => `${monthOf(key)}-01`;
const addMonths = (key: string, n: number): string => {
  const d = parseKey(key);
  return dateKey(new Date(d.getFullYear(), d.getMonth() + n, 1));
};

const startOf = (unit: Unit, date: string) => (unit === "week" ? weekStart(date) : monthStart(date));
const shift = (unit: Unit, start: string, n: number) => (unit === "week" ? addDays(start, 7 * n) : addMonths(start, n));

/** null means all time, also for anything unreadable. */
export function readPeriod(filter: string, today: string): Period | null {
  const [kind, a = "", b = ""] = filter.split(":");
  if (kind === "week" || kind === "month") {
    const from = startOf(kind, isDateKey(a) ? a : today);
    return {
      from,
      to: addDays(shift(kind, from, 1), -1),
      unit: kind,
      title: kind === "week" ? weekRange(from, today) : monthTitle(from),
    };
  }
  if (kind === "last-30") return { from: addDays(today, -29), to: today };
  if (kind === "custom") return { from: isDateKey(a) ? a : "", to: isDateKey(b) ? b : "" };
  return null;
}

/** The filter `n` weeks or months away. The current one is written without a date. */
export function stepPeriod(period: Period, n: number, today: string): string {
  const unit = period.unit!;
  const start = shift(unit, period.from, n);
  return start === startOf(unit, today) ? unit : `${unit}:${start}`;
}

/** Choices for the filter menu, as [filter, label]. */
export const periodChoices = (today: string): [string, string][] => [
  ["", "All time"],
  ["week", "This week"],
  [`week:${addDays(weekStart(today), -7)}`, "Previous week"],
  ["month", "This month"],
  [`month:${addMonths(today, -1)}`, "Previous month"],
  ["last-30", "Last 30 days"],
  [`custom:${monthStart(today)}:${today}`, "Custom range"],
];

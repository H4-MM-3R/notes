import { monthOf, monthTitle } from "./dates";

export interface Month {
  key: string; // "YYYY-MM"
  title: string;
  dates: string[]; // in the order given
}

/** Split dates (sorted newest first) into months. */
export function groupByMonth(dates: string[]): Month[] {
  const months = new Map<string, Month>();
  for (const date of dates) {
    const key = monthOf(date);
    const month = months.get(key);
    if (month) month.dates.push(date);
    else months.set(key, { key, title: monthTitle(date), dates: [date] });
  }
  return [...months.values()];
}

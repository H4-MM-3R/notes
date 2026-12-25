import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, dateLabel, isDateKey, todayKey, weekRange, weekStart } from "../../src/dates";
import { groupByMonth } from "../../src/grouping";
import { periodChoices, readPeriod, stepPeriod } from "../../src/period";

afterEach(() => void vi.useRealTimers());

describe("logical dates", () => {
  it("uses the local day, not the UTC day", () => {
    vi.useFakeTimers({ now: new Date("2026-12-24T19:30:00Z") }); // 01:00 on the 25th in Kolkata
    expect(todayKey()).toBe("2026-12-25");
  });
  it("handles leap years and year boundaries", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(isDateKey("2028-02-29")).toBe(true);
    expect(isDateKey("2027-02-29")).toBe(false);
    expect(isDateKey("sync-token")).toBe(false);
  });
  it("starts weeks on Monday", () => {
    expect(weekStart("2026-12-25")).toBe("2026-12-21");
    expect(weekStart("2026-12-21")).toBe("2026-12-21");
    expect(weekStart("2026-12-27")).toBe("2026-12-21");
    expect(weekStart("2027-01-01")).toBe("2026-12-28");
  });
  it("labels days by context", () => {
    const t = "2026-12-25";
    expect(dateLabel(t, t)).toBe("Today, 25 December");
    expect(dateLabel("2026-12-24", t)).toBe("Yesterday, 24 December");
    expect(dateLabel("2026-12-22", t)).toBe("22 December, Tuesday");
    expect(dateLabel("2025-11-14", t)).toBe("14 November 2025");
    expect(dateLabel("2026-12-31", "2027-01-01")).toBe("Yesterday, 31 December");
  });
  it("labels weeks that cross months and years", () => {
    expect(weekRange("2026-12-21", "2026-12-25")).toBe("21–27 December");
    expect(weekRange("2026-11-30", "2026-12-25")).toBe("30 November – 6 December");
    expect(weekRange("2026-12-28", "2027-01-05")).toBe("28 December 2026 – 3 January 2027");
    expect(weekRange("2025-06-02", "2026-12-25")).toBe("2–8 June 2025");
  });
});

describe("grouping", () => {
  it("puts every day in exactly one month, in order", () => {
    const dates = Array.from({ length: 1200 }, (_, i) => addDays("2028-03-05", -i));
    const months = groupByMonth(dates);
    expect(months.flatMap((m) => m.dates)).toEqual(dates);
    expect(new Set(months.map((m) => m.key)).size).toBe(months.length);
  });
  it("names months with their year and skips empty ones", () => {
    expect(groupByMonth(["2026-12-22", "2026-12-01", "2026-10-02", "2025-12-31"]).map((m) => [m.title, m.dates.length])).toEqual([
      ["December 2026", 2], ["October 2026", 1], ["December 2025", 1],
    ]);
    expect(groupByMonth([])).toEqual([]);
  });
});

describe("periods", () => {
  const today = "2026-12-25";
  const range = (filter: string, t = today) => {
    const p = readPeriod(filter, t);
    return p && [p.from, p.to];
  };
  it("covers the menu", () => {
    expect(Object.fromEntries(periodChoices(today).map(([f, label]) => [label, range(f)]))).toEqual({
      "All time": null,
      "This week": ["2026-12-21", "2026-12-27"],
      "Previous week": ["2026-12-14", "2026-12-20"],
      "This month": ["2026-12-01", "2026-12-31"],
      "Previous month": ["2026-11-01", "2026-11-30"],
      "Last 30 days": ["2026-11-26", "2026-12-25"],
      "Custom range": ["2026-12-01", "2026-12-25"],
    });
  });
  it("handles leap months, years and dates inside a period", () => {
    expect(range("month", "2028-02-10")).toEqual(["2028-02-01", "2028-02-29"]);
    expect(range("month:2026-01-15")).toEqual(["2026-01-01", "2026-01-31"]);
    expect(range("week:2027-01-01")).toEqual(["2026-12-28", "2027-01-03"]);
  });
  it("steps back and forth, and returns to the relative form", () => {
    expect(stepPeriod(readPeriod("week", today)!, -1, today)).toBe("week:2026-12-14");
    expect(stepPeriod(readPeriod("week:2026-12-14", today)!, 1, today)).toBe("week");
    expect(stepPeriod(readPeriod("month", today)!, 1, today)).toBe("month:2027-01-01");
  });
  it("ignores what it can't read", () => {
    expect(range("nonsense")).toBeNull();
    expect(range("week:garbage")).toEqual(["2026-12-21", "2026-12-27"]);
    expect(range("custom:2026-01-01:")).toEqual(["2026-01-01", ""]);
  });
});

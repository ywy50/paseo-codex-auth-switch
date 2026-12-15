export type CycleBudget = {
  allowanceUsd: number | null;
  billingDay: number;
  billingTime?: string;
  timeZone: string;
};
const formatters = new Map<string, Intl.DateTimeFormat>();
// One entry per distinct schedule. Never retain a user's entire edit history.
const schedules = new Map<string, { start: number; end: number }>();
const cacheLimit = 64;
function localDate(at: number, zone: string) {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      hour: "2-digit",
      minute: "2-digit",
      year: "numeric",
      month: "numeric",
      day: "numeric",
    });
    if (formatters.size >= cacheLimit) formatters.clear();
    formatters.set(zone, formatter);
  }
  const parts = formatter.formatToParts(new Date(at));
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)!.value);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
}
export function localDateString(at: number, zone: string) {
  const { year, month, day } = localDate(at, zone);
  return [
    year,
    String(month).padStart(2, "0"),
    String(day).padStart(2, "0"),
  ].join("-");
}
function boundary(year: number, month: number, budget: CycleBudget) {
  const normalized = new Date(Date.UTC(year, month - 1, 1));
  year = normalized.getUTCFullYear();
  month = normalized.getUTCMonth() + 1;
  const day = Math.min(
    budget.billingDay,
    new Date(Date.UTC(year, month, 0)).getUTCDate()
  );
  const [hour, minute] = (budget.billingTime ?? "00:00").split(":").map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute);
  function wallTime(at: number) {
    const d = localDate(at, budget.timeZone);
    return Date.UTC(d.year, d.month - 1, d.day, d.hour, d.minute);
  }
  // Sample offsets on both sides of a possible clock change.
  const candidates = [-2, 2]
    .map((days) => {
      const sample = target + days * 86400000;
      return target - (wallTime(sample) - sample);
    })
    .sort((a, b) => a - b);
  for (const at of candidates) if (wallTime(at) === target) return at;
  // A skipped local time starts the cycle at the first valid minute after the gap.
  let [low, high] = candidates;
  while (high - low > 60000) {
    const mid = low + Math.floor((high - low) / 120000) * 60000;
    if (wallTime(mid) < target) low = mid;
    else high = mid;
  }
  return high;
}
export function cycleWindow(
  now: number,
  budget: CycleBudget,
  manualStart?: number
) {
  const key =
    budget.timeZone +
    "/" +
    budget.billingDay +
    "/" +
    (budget.billingTime ?? "00:00");
  let window = schedules.get(key);
  if (!window || now < window.start || now >= window.end) {
    window = scheduledWindow(now, budget);
    if (schedules.size >= cacheLimit) schedules.clear();
    schedules.set(key, window);
  }
  return {
    start:
      manualStart !== undefined && manualStart <= now
        ? Math.max(window.start, manualStart)
        : window.start,
    end: window.end,
  };
}

function scheduledWindow(now: number, budget: CycleBudget) {
  const date = localDate(now, budget.timeZone);
  const current = boundary(date.year, date.month, budget);
  const start =
    now >= current ? current : boundary(date.year, date.month - 1, budget);
  const end =
    now >= current ? boundary(date.year, date.month + 1, budget) : current;
  return { start, end };
}

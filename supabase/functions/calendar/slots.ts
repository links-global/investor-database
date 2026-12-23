// Working out free times. No network and no database here, so it can be tested on its own.
export type Page = { days: Record<string, [string, string]>; tz: string; minutes: number; notice_hours: number; gap_minutes: number; ahead_days: number; per_day: number };
export type Span = [number, number];
const MIN = 60000, pad = (n: number) => String(n).padStart(2, "0");
// What the clock says in a time zone at a given moment.
export function local(ms: number, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(ms).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, wall: Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) };
}
// The moment a clock in that time zone shows this date and time. Worked out twice so that days when the clocks change come out right.
export function moment(date: string, time: string, tz: string) {
  const want = Date.parse(`${date}T${time}:00Z`);
  let at = want; for (let i = 0; i < 2; i++) at = want - (local(at, tz).wall - at);
  return at;
}
export const nextDay = (d: string) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`; };
// busy: anything already in the calendar. booked: start times taken through the booking page, for the daily limit.
export function slots(p: Page, busy: Span[], booked: number[], now: number): number[] {
  const out: number[] = [], len = p.minutes * MIN, gap = p.gap_minutes * MIN, step = Math.min(30, p.minutes) * MIN, first = now + p.notice_hours * 60 * MIN;
  let d = local(now, p.tz).date;
  for (let i = 0; i <= p.ahead_days; i++, d = nextDay(d)) {
    const h = p.days[String(new Date(d + "T12:00:00Z").getUTCDay() || 7)];
    if (!h || booked.filter((b) => local(b, p.tz).date === d).length >= p.per_day) continue;
    const end = moment(d, h[1], p.tz);
    for (let s = moment(d, h[0], p.tz); s + len <= end; s += step) if (s >= first && !busy.some(([a, b]) => a < s + len + gap && b > s - gap)) out.push(s);
  }
  return out;
}
// Which calendar entries count as busy: not ones marked free, declined or cancelled. All-day entries cover the whole local day.
export function busyFrom(items: any[], tz: string): Span[] {
  return items.filter((e) => e.status !== "cancelled" && e.transparency !== "transparent" && !["workingLocation", "birthday"].includes(e.eventType) && !e.attendees?.some((a: any) => a.self && a.responseStatus === "declined"))
    .map((e) => (e.start?.dateTime ? [Date.parse(e.start.dateTime), Date.parse(e.end.dateTime)] : [moment(e.start.date, "00:00", tz), moment(e.end.date, "00:00", tz)]) as Span);
}

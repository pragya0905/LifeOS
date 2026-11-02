// JS Date#getTimezoneOffset convention (IST = -330), the same one common/localTime.ts uses.
export function offsetMinutesForZone(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wallClockAsUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  const instantTruncatedToSeconds = Math.floor(at.getTime() / 1000) * 1000;
  return 0 - Math.round((wallClockAsUtc - instantTruncatedToSeconds) / 60000);
}

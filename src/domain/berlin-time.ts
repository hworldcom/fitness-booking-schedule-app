export function berlinLocalInput(at: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(at));
  const get = (name: string) => parts.find((part) => part.type === name)?.value;
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** Both DST fold instances are rejected, matching the existing database contract. */
export function berlinLocalInstant(value: string): string | null {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return null;
  const raw = Date.parse(`${value}:00Z`);
  if (
    !Number.isFinite(raw) ||
    new Date(raw).toISOString().slice(0, 16) !== value
  )
    return null;
  const candidates = [1, 2]
    .map((offset) => new Date(raw - offset * 3600000).toISOString())
    .filter((at) => berlinLocalInput(at) === value);
  return candidates.length === 1 ? candidates[0] : null;
}

// Presentation only. Domain and written-chat values keep their original dates
// and 24-hour clocks; speech engines receive words instead of numeric clocks.
const small = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const number = (value: number): string =>
  value < 20
    ? small[value]
    : ["", "", "twenty", "thirty", "forty", "fifty"][Math.floor(value / 10)] +
      (value % 10 ? ` ${small[value % 10]}` : "");
const clock =
  "(?:(?:[01]?\\d|2[0-3]):[0-5]\\d|24:00)(?:[ \\t]*(?:a\\.?m\\.?|p\\.?m\\.?))?";
function spokenClock(text: string) {
  const match = /^(\d{1,2}):(\d{2})(?:\s*([ap])\.?m\.?)?$/i.exec(text);
  if (!match) return text;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (match[3]) {
    if (hour < 1 || hour > 12) return text;
    hour = (hour % 12) + (match[3].toLowerCase() === "p" ? 12 : 0);
  }
  if (minute === 0 && (hour === 0 || hour === 24)) return "midnight";
  if (minute === 0 && hour === 12) return "noon";
  return `${number(hour % 12 || 12)}${minute ? ` ${minute < 10 ? "oh " : ""}${number(minute)}` : ""} ${hour < 12 ? "a.m." : "p.m."}`;
}
const ordinals = [
  "",
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
  "eleventh",
  "twelfth",
  "thirteenth",
  "fourteenth",
  "fifteenth",
  "sixteenth",
  "seventeenth",
  "eighteenth",
  "nineteenth",
  "twentieth",
  "twenty first",
  "twenty second",
  "twenty third",
  "twenty fourth",
  "twenty fifth",
  "twenty sixth",
  "twenty seventh",
  "twenty eighth",
  "twenty ninth",
  "thirtieth",
  "thirty first",
];
export function spokenDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value + "T12:00:00Z");
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  )
    return value;
  // Dates are already resolved in the coach's timezone. Do not reinterpret the
  // day through the browser timezone or turn a date into a relative guess.
  const weekday = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    timeZone: "UTC",
  }).format(date);
  const month = new Intl.DateTimeFormat("en-GB", {
    month: "long",
    timeZone: "UTC",
  }).format(date);
  return `${weekday}, ${month} ${ordinals[date.getUTCDate()]}, ${date.getUTCFullYear()}`;
}
export function spokenEnglish(value: string) {
  return value
    .replace(
      new RegExp(
        `(?<![\\w:+@-])(${clock})\\s*(?:[–—-]|to|until)\\s*(${clock})(?![\\w:@])`,
        "gi",
      ),
      (_all, from: string, until: string) =>
        `${spokenClock(from)} to ${spokenClock(until)}${/^0?0:00$/.test(from) && until === "24:00" ? " at the end of the day" : ""}`,
    )
    .replace(
      new RegExp(`(?<![\\w:+@-])(${clock})(?![\\w:@])`, "gi"),
      (_all, time: string) => spokenClock(time),
    )
    .replace(/(?<![\w+@-])\d{4}-\d{2}-\d{2}(?![\w@-])/g, spokenDate)
    .replace(/\bEurope\/Berlin\b/g, "Berlin time")
    .replace(/([ap]\.m\.)\.+/gi, "$1");
}

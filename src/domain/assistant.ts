export type AssistantJson =
  | null
  | boolean
  | number
  | string
  | AssistantJson[]
  | { [key: string]: AssistantJson };
export type AssistantMessage = Readonly<{
  role: "user" | "assistant";
  text: string;
}>;
export type AssistantRequest = Readonly<{
  turnId: string;
  scope: string;
  channel: "chat" | "voice";
  view: "coach" | "athlete";
  context:
    | "general"
    | "availability"
    | "session-types"
    | "locations"
    | "external-athletes";
  messages: readonly AssistantMessage[];
}>;
export type AssistantFailure =
  | "denied"
  | "unavailable"
  | "invalid"
  | "limit"
  | "budget"
  | "cancelled"
  | "conflict"
  | "unknown";
export type AssistantToolResult = Readonly<{
  state:
    | "ready"
    | "needs-input"
    | "committed"
    | "rejected"
    | "conflict"
    | "unknown"
    | "unavailable"
    | "denied";
  operationId?: string;
  target?: string;
  // Domain revision or exact SQL timestamp. Never round a timestamp via Date.
  revision?: number | string;
  data?: AssistantJson;
}>;
export type AssistantEvent = Readonly<{
  type: "start" | "text" | "tool" | "done" | "error";
  scope: string;
  turnId: string;
  text?: string;
  result?: AssistantToolResult;
  code?: AssistantFailure;
}>;
export function assistantRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}
export function assistantJson(
  value: unknown,
  depth = 0,
): value is AssistantJson {
  if (depth > 8) return false;
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value))
    return (
      value.length <= 1000 &&
      value.every((item) => assistantJson(item, depth + 1))
    );
  return (
    assistantRecord(value) &&
    Object.keys(value).length <= 100 &&
    Object.entries(value).every(
      ([key, item]) =>
        !["__proto__", "constructor", "prototype"].includes(key) &&
        assistantJson(item, depth + 1),
    )
  );
}
export function assistantKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
) {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
export function assistantUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      value,
    )
  );
}
export function parseAssistantRequest(value: unknown): AssistantRequest | null {
  if (
    !assistantRecord(value) ||
    !assistantKeys(value, [
      "turnId",
      "scope",
      "channel",
      "view",
      "context",
      "messages",
    ]) ||
    !assistantUuid(value.turnId) ||
    typeof value.scope !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.scope) ||
    typeof value.channel !== "string" ||
    !["chat", "voice"].includes(value.channel) ||
    (value.view !== "coach" && value.view !== "athlete") ||
    typeof value.context !== "string" ||
    ![
      "general",
      "availability",
      "session-types",
      "locations",
      "external-athletes",
    ].includes(value.context) ||
    !Array.isArray(value.messages) ||
    value.messages.length < 1 ||
    value.messages.length > 20
  )
    return null;
  let size = 0;
  for (const item of value.messages) {
    if (
      !assistantRecord(item) ||
      !assistantKeys(item, ["role", "text"]) ||
      typeof item.role !== "string" ||
      !["user", "assistant"].includes(item.role) ||
      typeof item.text !== "string" ||
      !item.text.trim() ||
      item.text.length > 4000
    )
      return null;
    size += new TextEncoder().encode(item.text).length;
  }
  if (size > 12000 || value.messages.at(-1)?.role !== "user") return null;
  return value as AssistantRequest;
}
function assistantRevision(value: unknown): boolean {
  if (typeof value === "number")
    return Number.isSafeInteger(value) && value >= 0;
  if (typeof value !== "string") return false;
  const parts =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(
      value,
    );
  if (!parts || parts[0] !== value) return false;
  const [, year, month, day, hour, minute, second, offsetHour, offsetMinute] =
    parts.map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  // Check calendar fields without parsing/normalizing away SQL microseconds.
  return (
    year >= 1 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= days[month - 1] &&
    hour <= 23 &&
    minute <= 59 &&
    second <= 59 &&
    (parts[7] === undefined || (offsetHour <= 15 && offsetMinute <= 59))
  );
}
export function parseAssistantToolResult(
  value: unknown,
  operationId?: string,
): AssistantToolResult | null {
  if (value !== undefined && !assistantJson(value)) return null;
  if (
    !assistantRecord(value) ||
    Object.keys(value).some(
      (key) =>
        !["state", "operationId", "target", "revision", "data"].includes(key),
    ) ||
    typeof value.state !== "string" ||
    ![
      "ready",
      "needs-input",
      "committed",
      "rejected",
      "conflict",
      "unknown",
      "unavailable",
      "denied",
    ].includes(value.state)
  )
    return null;
  if (
    value.operationId !== undefined &&
    (!assistantUuid(value.operationId) || value.operationId !== operationId)
  )
    return null;
  if (
    ["committed", "unknown"].includes(value.state) &&
    value.operationId !== operationId
  )
    return null;
  if (
    value.target !== undefined &&
    (typeof value.target !== "string" ||
      !/^[a-zA-Z0-9:_-]{1,120}$/.test(value.target))
  )
    return null;
  if (value.revision !== undefined && !assistantRevision(value.revision))
    return null;
  if (
    value.state === "committed" &&
    (value.operationId === undefined ||
      value.target === undefined ||
      value.revision === undefined)
  )
    return null;
  try {
    if (new TextEncoder().encode(JSON.stringify(value)).length > 8192)
      return null;
  } catch {
    return null;
  }
  return value as AssistantToolResult;
}

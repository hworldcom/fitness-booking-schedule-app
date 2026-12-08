import { assistantRecord } from "@/domain/assistant";

export const ASSISTANT_HINT_KEY = "movx.assistant.eligibility.v1";
export const ASSISTANT_HINT_TTL = 5 * 60 * 1000;
export type AssistantCapabilities = Readonly<{
  voiceInput: boolean;
  cloudSpeech: boolean;
}>;
export type EligibilityHint = Readonly<{
  version: 1;
  binding: string;
  scope: string;
  capabilities: AssistantCapabilities;
  checkedAt: number;
}>;
export function assistantCapabilities(
  value: unknown,
): AssistantCapabilities | null {
  return assistantRecord(value) &&
    Object.keys(value).length === 2 &&
    typeof value.voiceInput === "boolean" &&
    typeof value.cloudSpeech === "boolean"
    ? { voiceInput: value.voiceInput, cloudSpeech: value.cloudSpeech }
    : null;
}
export async function eligibilityBinding(
  identity: string,
): Promise<string | null> {
  try {
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(identity),
    );
    return Array.from(new Uint8Array(bytes), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
  } catch {
    return null;
  }
}
export function freshEligibility(checkedAt: number, now = Date.now()) {
  return (
    Number.isSafeInteger(checkedAt) &&
    checkedAt > 0 &&
    checkedAt <= now &&
    now - checkedAt < ASSISTANT_HINT_TTL
  );
}
type HintStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function browserHintStorage(): HintStorage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}
// This stores presentation metadata only. Paid APIs never accept it as authority.
export function createEligibilityHints(storage?: HintStorage, now = Date.now) {
  let memory: EligibilityHint | null = null;
  const clear = () => {
    memory = null;
    try {
      storage?.removeItem(ASSISTANT_HINT_KEY);
    } catch {}
  };
  const valid = (value: unknown, binding: string): value is EligibilityHint =>
    assistantRecord(value) &&
    Object.keys(value).length === 5 &&
    value.version === 1 &&
    /^[a-f0-9]{64}$/.test(binding) &&
    value.binding === binding &&
    typeof value.scope === "string" &&
    /^[a-f0-9]{64}$/.test(value.scope) &&
    !!assistantCapabilities(value.capabilities) &&
    typeof value.checkedAt === "number" &&
    freshEligibility(value.checkedAt, now());
  return {
    clear,
    read(binding: string) {
      let value: unknown = memory;
      let text: string | null | undefined;
      try {
        text = storage?.getItem(ASSISTANT_HINT_KEY);
      } catch {
        /* Memory-only fallback when storage is unavailable. */
      }
      if (text === null) return null;
      if (typeof text === "string") {
        try {
          value = text.length <= 512 ? JSON.parse(text) : null;
        } catch {
          value = null;
        }
      }
      if (!valid(value, binding)) {
        clear();
        return null;
      }
      memory = value;
      return value;
    },
    write(
      binding: string,
      snapshot: {
        scope: string;
        capabilities: AssistantCapabilities;
        checkedAt: number;
      },
    ) {
      const value = {
        version: 1,
        binding,
        scope: snapshot.scope,
        capabilities: assistantCapabilities(snapshot.capabilities),
        checkedAt: snapshot.checkedAt,
      };
      if (!valid(value, binding)) {
        clear();
        return false;
      }
      memory = value;
      try {
        storage?.setItem(ASSISTANT_HINT_KEY, JSON.stringify(value));
      } catch {}
      return true;
    },
  };
}

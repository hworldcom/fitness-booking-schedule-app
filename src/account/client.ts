import {
  isAccountResult,
  type AccountInput,
  type AccountResult,
} from "./contracts";

export async function requestAccountDetails(
  input?: AccountInput,
  signal?: AbortSignal,
): Promise<AccountResult> {
  try {
    const response = await fetch("/api/account", {
      method: input ? "POST" : "GET",
      cache: "no-store",
      credentials: "same-origin",
      signal,
      headers: input
        ? { "content-type": "application/json", accept: "application/json" }
        : { accept: "application/json" },
      ...(input ? { body: JSON.stringify(input) } : {}),
    });
    const value: unknown = await response.json();
    return isAccountResult(value) && (response.ok || value.status !== "ready")
      ? value
      : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}

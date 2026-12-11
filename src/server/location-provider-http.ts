import "server-only";
export type LocationProviderFailure =
  "configuration" | "quota" | "provider" | "response" | "cancelled";
export type LocationProviderJson =
  | { status: "ready"; value: unknown }
  | { status: "unavailable"; reason: LocationProviderFailure };

export async function locationProviderJson(
  url: URL,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
  timeoutMs = 4000,
): Promise<LocationProviderJson> {
  const combined = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  try {
    const response = await transport(url, {
      headers: { Accept: "application/json, application/geo+json" },
      signal: combined,
      redirect: "error",
      cache: "no-store",
    });
    if (combined.aborted) throw new Error("Aborted");
    const reason =
      response.status === 401 || response.status === 403
        ? "configuration"
        : response.status === 429
          ? "quota"
          : !response.ok
            ? "provider"
            : null;
    if (reason) {
      await response.body?.cancel().catch(() => {});
      return { status: "unavailable", reason };
    }
    if (
      !response.headers.get("content-type")?.includes("json") ||
      Number(response.headers.get("content-length")) > 32768 ||
      !response.body
    ) {
      await response.body?.cancel().catch(() => {});
      return { status: "unavailable", reason: "response" };
    }
    const reader = response.body.getReader(),
      chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (combined.aborted) throw new Error("Aborted");
        if (done) break;
        size += value.byteLength;
        if (size > 32768) return { status: "unavailable", reason: "response" };
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    try {
      return {
        status: "ready",
        value: JSON.parse(Buffer.concat(chunks).toString("utf8")),
      };
    } catch {
      return { status: "unavailable", reason: "response" };
    }
  } catch {
    return {
      status: "unavailable",
      reason: signal.aborted ? "cancelled" : "provider",
    };
  }
}

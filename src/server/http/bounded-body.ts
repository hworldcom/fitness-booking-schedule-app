import "server-only";

// Enforce the actual streamed bytes, including requests without Content-Length.
export async function boundedRequestBody(
  request: Pick<Request, "headers" | "body">,
  maximum: number,
  signal?: AbortSignal,
) {
  if (signal?.aborted) return null;
  const declared = request.headers.get("content-length");
  if (
    declared !== null &&
    (!/^\d+$/.test(declared) || Number(declared) > maximum)
  )
    return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal?.addEventListener("abort", cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maximum) {
        cancel();
        return null;
      }
      chunks.push(value);
    }
    if (signal?.aborted) return null;
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  } catch {
    return null;
  } finally {
    signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

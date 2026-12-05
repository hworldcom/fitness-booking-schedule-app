import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { assistantRecord, assistantUuid } from "@/domain/assistant";
import { validLocationPin } from "@/location/providers/reverse-geocoding";
import type { AssistantPrincipal } from "./contracts";

export type AddressChoice = {
  id: string;
  scope: string;
  issued: number;
  expires: number;
  action: "create" | "update";
  target: string | null;
  revision: string | null;
  name: string;
  query: string;
  intentHash: string;
  label: string;
  latitude: number;
  longitude: number;
};
type AddressChoiceInput = Omit<
  AddressChoice,
  "id" | "scope" | "issued" | "expires"
>;
export function createAddressChoiceProof({
  key = () => process.env.MOVX_ASSISTANT_SCOPE_KEY,
  now = Date.now,
}: { key?: () => string | undefined; now?: () => number } = {}) {
  const secret = () => {
    const raw = key() ?? "";
    if (!/^[A-Za-z0-9+/]{43}=$/.test(raw))
      throw Error("Address selection unavailable");
    return Buffer.from(raw, "base64");
  };
  const mac = (encoded: string, p: AssistantPrincipal) =>
    createHmac("sha256", secret())
      .update(
        "mov338-location-choice\n" +
          JSON.stringify([
            p.actor.authUserId,
            p.actor.profileId,
            p.actor.runId,
            p.actor.runRole,
            p.scope,
          ]) +
          "\n" +
          encoded,
      )
      .digest();
  const issue = (input: AddressChoiceInput, p: AssistantPrincipal) => {
    const issued = now();
    const choice: AddressChoice = {
      ...input,
      id: randomUUID(),
      scope: p.scope,
      issued,
      expires: issued + 900000,
    };
    const encoded = Buffer.from(JSON.stringify(choice)).toString("base64url");
    const proof = encoded + "." + mac(encoded, p).toString("base64url");
    if (proof.length > 3584) throw Error("Address selection too large");
    return { choice, proof };
  };
  const verify = (
    proof: string,
    p: AssistantPrincipal,
  ): AddressChoice | null => {
    try {
      if (
        proof.length > 3584 ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(proof)
      )
        return null;
      const [encoded, signature] = proof.split("."),
        actual = Buffer.from(signature, "base64url"),
        expected = mac(encoded, p);
      if (
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
      )
        return null;
      const c: unknown = JSON.parse(
        Buffer.from(encoded, "base64url").toString("utf8"),
      );
      if (
        !assistantRecord(c) ||
        !assistantUuid(c.id) ||
        c.scope !== p.scope ||
        typeof c.intentHash !== "string" ||
        !/^[a-f0-9]{64}$/.test(c.intentHash) ||
        typeof c.issued !== "number" ||
        typeof c.expires !== "number" ||
        !Number.isSafeInteger(c.issued) ||
        !Number.isSafeInteger(c.expires) ||
        c.issued > now() + 30000 ||
        c.expires <= now() ||
        c.expires - c.issued !== 900000 ||
        !["create", "update"].includes(String(c.action)) ||
        typeof c.name !== "string" ||
        c.name.length < 2 ||
        c.name.length > 240 ||
        typeof c.query !== "string" ||
        c.query.length < 3 ||
        c.query.length > 160 ||
        typeof c.label !== "string" ||
        c.label.length < 2 ||
        c.label.length > 240 ||
        typeof c.latitude !== "number" ||
        typeof c.longitude !== "number" ||
        !validLocationPin({ latitude: c.latitude, longitude: c.longitude })
      )
        return null;
      if (
        c.action === "create"
          ? c.target !== null || c.revision !== null
          : !assistantUuid(c.target) ||
            typeof c.revision !== "string" ||
            c.revision.length > 80
      )
        return null;
      if (
        [c.name, c.query, c.label].some((value) =>
          /[\u0000-\u001f\u007f-\u009f<>]/.test(String(value)),
        )
      )
        return null;
      return c as AddressChoice;
    } catch {
      return null;
    }
  };
  return { issue, verify };
}
export const addressChoiceProof = createAddressChoiceProof();

import assert from "node:assert/strict";
import test from "node:test";
import { uatGymDemoMedia } from "../../src/server/communities/uat-gym-demo-media";

const uat = {
  MOVX_HOSTED_ENVIRONMENT: "dev",
  NEXT_PUBLIC_SITE_URL: "https://uat.movx.club",
  NEXT_PUBLIC_SUPABASE_URL: "https://mdzidiqosxbghmfyxphb.supabase.co",
};
const kreuzberg = "52ff7493-c753-43b8-96eb-71a645d7c5e0";
const boxing = "88685c67-e0c2-4995-b0cc-ab553592691b";
const jiujitsu = "40df61d4-ce32-48ac-9bf0-5d3cc8aac823";

test("UAT previews only resolve assets for the exact gym and its own classes", () => {
  const gym = uatGymDemoMedia(kreuzberg, uat);
  assert.match(gym?.avatar ?? "", /\/kreuzberg-avatar\.webp$/);
  assert.match(gym?.classes.get(boxing) ?? "", /\/boxing-class\.webp$/);
  assert.equal(gym?.classes.get(jiujitsu), undefined);
  assert.equal(uatGymDemoMedia("unknown", uat), null);
});

test("UAT fixture assets stay absent outside the verified site and project", () => {
  for (const env of [
    {},
    { ...uat, NEXT_PUBLIC_SITE_URL: "https://movx.club" },
    { ...uat, NEXT_PUBLIC_SITE_URL: "http://localhost:3100" },
    {
      ...uat,
      NEXT_PUBLIC_SUPABASE_URL: "https://yltijwebedkraypgkqmc.supabase.co",
    },
    { ...uat, MOVX_HOSTED_ENVIRONMENT: "prod" },
  ]) {
    assert.equal(uatGymDemoMedia(kreuzberg, env), null);
  }
});

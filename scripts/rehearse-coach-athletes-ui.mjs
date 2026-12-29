// MOV-288: actual routes/components/actions with fictional Auth/services, never a DB/provider.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { chromium, expect as playwrightExpect } from "@playwright/test";
import { returnToVisiblePage } from "./lib/browser-visibility.mjs";
const expect = playwrightExpect.configure({ timeout: 15000 });
const root = process.cwd(),
  scratch = await mkdtemp(path.join(tmpdir(), "mov288-ui-"));
const dataScratch = await mkdtemp(path.join(tmpdir(), "mov288-data-"));
const output = path.join(root, "test-results/coach-athletes-ui"),
  base = "http://127.0.0.1:3220",
  checks = [],
  errors = [];
let server,
  browser,
  log = "";
try {
  await mkdir(output, { recursive: true });
  for (const name of [
    "src",
    "public",
    "package.json",
    "tsconfig.json",
    "next.config.ts",
    "postcss.config.mjs",
  ])
    await cp(path.join(root, name), path.join(scratch, name), {
      recursive: true,
    });
  await symlink(
    path.join(root, "node_modules"),
    path.join(scratch, "node_modules"),
    "dir",
  );
  await rm(path.join(scratch, "src/proxy.ts"));
  const fixtureConfig = path.join(scratch, "next.config.ts");
  await writeFile(
    fixtureConfig,
    (await readFile(fixtureConfig, "utf8")).replace(
      "export default nextConfig;",
      `nextConfig.webpack = (config) => { config.cache = { type: "memory" }; return config; };
export default nextConfig;`,
    ),
  );
  await mkdir(path.join(scratch, "src/tests-fixtures"), { recursive: true });
  for (const name of ["coach-athletes-auth.ts", "coach-athletes-services.ts"])
    await cp(
      path.join(root, "tests/fixtures", name),
      path.join(scratch, "src/tests-fixtures", name),
    );
  await writeFile(
    path.join(scratch, "src/tests-fixtures/roster-controls.tsx"),
    `"use client";import{useEffect,useRef}from"react";import{useAuthSession}from"@/auth/client/session-provider";import{useActor}from"@/auth/client/actor-provider";export function RosterAccountCheck(){const{refreshSession}=useAuthSession(),{refreshActor}=useActor(),latest=useRef(refreshActor);latest.current=refreshActor;useEffect(()=>{(window as any).__mov288AccountCheck=async()=>{await refreshSession();await new Promise(resolve=>setTimeout(resolve,0));await latest.current();};return()=>{delete(window as any).__mov288AccountCheck;};},[refreshSession]);return null;}`,
  );
  for (const name of [
    "src/app/layout.tsx",
    "src/app/api/auth/actor/route.ts",
  ]) {
    const file = path.join(scratch, name);
    await writeFile(
      file,
      (await readFile(file, "utf8")).replaceAll(
        'from "@/server/authorization/service"',
        'from "@/tests-fixtures/coach-athletes-auth"',
      ),
    );
  }
  const layoutFile = path.join(scratch, "src/app/layout.tsx");
  const layout = await readFile(layoutFile, "utf8");
  assert.ok(
    layout.includes("</ActorProvider>"),
    "Missing actor provider for account checks",
  );
  await writeFile(
    layoutFile,
    'import{RosterAccountCheck}from"@/tests-fixtures/roster-controls";\n' +
      layout.replace(
        "</ActorProvider>",
        "<RosterAccountCheck/></ActorProvider>",
      ),
  );
  await writeFile(
    path.join(scratch, "src/app/api/auth/session/route.ts"),
    'import{initialAuthorizationState}from"@/tests-fixtures/coach-athletes-auth";export async function GET(){return Response.json((await initialAuthorizationState()).session,{headers:{"cache-control":"private, no-store"}})}',
  );
  for (const route of [
    "src/app/api/messages/route.ts",
    "src/app/api/notifications/route.ts",
  ]) {
    await writeFile(
      path.join(scratch, route),
      'export async function GET(){return Response.json({status:"unavailable"},{status:503,headers:{"cache-control":"private, no-store"}})}',
    );
  }
  await writeFile(
    path.join(scratch, "src/tests-fixtures/community-directories.ts"),
    `import { cookies } from "next/headers";
    import { fixtureScenario, initialAuthorizationState } from "./coach-athletes-auth";
    const memberId = "28800000-0000-4000-8000-000000000650";
    const operationId = "28800000-0000-4000-8000-000000000651";
    const scope = "a".repeat(64);
    export async function currentPendingCoachInvitation() {
      return { status: "pending" as const, coachName: "Inviting Coach" };
    }
    export async function ownedCommunityMembers() {
      const { fault } = await fixtureScenario();
      if (fault === "community-unavailable") return { status: "unavailable" as const };
      const approved = (await cookies()).get("mov440-approved")?.value === "yes";
      const items = [{ id: "fixture-member", name: "Fixture Community Member" }];
      if (approved) items.push({ id: memberId, name: "Fixture Join Request" });
      return { status: "ready" as const, page: { items, nextCursor: null },
        requests: { items: approved ? [] : [{ id: memberId, name: "Fixture Join Request", revision: 1, operationId }], nextCursor: null },
        decisionScope: scope };
    }
    export async function decideCommunityRequest(command: { memberId: string; scope: string; revision: number; intent: string }) {
      if (command.memberId !== memberId || command.scope !== scope || command.revision !== 1 || command.intent !== "approve") return "conflict" as const;
      (await cookies()).set("mov440-approved", "yes");
      return "saved" as const;
    }
    export async function coachCommunityMembership(_slug: string, command?: { intent: string; scope: string }) {
      const { session } = await initialAuthorizationState();
      if (session.status !== "signed-in") return { status: "signed-out" as const };
      const jar = await cookies();
      if (command && command.scope !== scope) return { status: "forbidden" as const };
      if (command?.intent === "request") jar.set("mov440-pending", "yes");
      if (command?.intent === "withdraw") jar.delete("mov440-pending");
      if (command?.intent === "follow") jar.set("mov440-following", "yes");
      if (command?.intent === "unfollow") jar.delete("mov440-following");
      const following = jar.get("mov440-following")?.value === "yes";
      const requestStatus = jar.get("mov440-pending")?.value === "yes" ? "pending" as const : null;
      return { status: "ready" as const, requestStatus, following, member: false,
        followRevision: following ? 1 : 0, followOperationId: operationId, revision: requestStatus ? 1 : 0, operationId, scope };
    }
    export async function joinedCommunities(_after: unknown, view = "joined") {
      const { session, actor } = await initialAuthorizationState();
      if (session.status !== "signed-in" || actor.status !== "authorized") return { status: "signed-out" as const };
      return { status: "ready" as const, subject: session.subject,
        actorIdentity: [actor.profile.slug, actor.demoRun.slug, actor.role].join(":"),
        page: { items: [{
        id: "fixture-community", slug: "fixture-coach", name: view === "following" ? "Followed Coach" : "Fixture Coach",
        membership: { status: "ready" as const, member: view === "joined", revision: 1, scope, operationId, requestStatus: null,
          following: view === "following", followRevision: 1, followOperationId: operationId }
      }], nextCursor: null } };
    }`,
  );
  const communityControls = path.join(scratch, "src/app/coach/qa-community");
  await mkdir(communityControls, { recursive: true });
  await writeFile(
    path.join(communityControls, "page.tsx"),
    `
    import { CoachCommunity } from "@/features/coaches/website/coach-community";
    import { coachCommunityMembership } from "@/tests-fixtures/community-directories";
    import "@/features/coaches/website/public-coach-website.css";
    export default async function Page() {
      return <CoachCommunity slug="fixture-coach" pathname="/coach/qa-community" initial={await coachCommunityMembership("fixture-coach")} />;
    }`,
  );
  const rosterFile = path.join(
    scratch,
    "src/features/coaches/athlete-roster.tsx",
  );
  await writeFile(
    rosterFile,
    (await readFile(rosterFile, "utf8")).replace(
      "const router = useRouter();",
      "const router = useRouter();useEffect(()=>{(window as any).__mov288RosterReady=true;return()=>{delete(window as any).__mov288RosterReady;};},[]);",
    ),
  );
  for (const name of [
    "src/app/coach/athletes/page.tsx",
    "src/app/my-communities/page.tsx",
    "src/app/_coaches/community-actions.ts",
    "src/app/coach/athletes/actions.ts",
  ]) {
    const file = path.join(scratch, name);
    await writeFile(
      file,
      (await readFile(file, "utf8"))
        .replaceAll(
          'from "@/server/coaches/community-service"',
          'from "@/tests-fixtures/community-directories"',
        )
        .replaceAll(
          'from "@/server/external-clients/pending-invitation"',
          'from "@/tests-fixtures/community-directories"',
        )
        .replaceAll(
          'from "@/server/coaches/service"',
          'from "@/tests-fixtures/coach-athletes-services"',
        )
        .replaceAll(
          'from "@/server/connections/coach-athletes-service"',
          'from "@/tests-fixtures/coach-athletes-services"',
        ),
    );
  }
  await writeFile(
    path.join(scratch, "src/app/api/coach/external-clients/route.ts"),
    'import{fixtureExternal}from"@/tests-fixtures/coach-athletes-services";export async function GET(r:Request){return Response.json(await fixtureExternal(r))}export async function POST(r:Request){return Response.json(await fixtureExternal(r))}',
  );
  await mkdir(path.join(scratch, "src/app/coach/qa-roster-bookings"), {
    recursive: true,
  });
  await writeFile(
    path.join(scratch, "src/app/coach/qa-roster-bookings/page.tsx"),
    `import{CoachClientCards}from"@/features/coaches/coach-client-cards";
 const base={title:"Fixture session",titleRevision:0,canEditTitle:false,id:"28800000-0000-4000-8000-000000000301",slotId:"28800000-0000-4000-8000-000000000401",coachProfileId:"28800000-0000-4000-8000-000000000500",coachDisplayName:"Fixture coach",coachSlug:"fixture-owner",coachPortraitUrl:null,clientProfileId:null,clientDisplayName:"Another test",clientAvatarUrl:null,athleteProfileHref:"/coach/athletes/external/28800000-0000-4000-8000-000000000003",status:"confirmed" as const,scheduledStartAt:"2035-01-01T10:00:00Z",scheduledEndAt:"2035-01-01T11:00:00Z",coachTimezone:"Europe/Berlin",location:{trainingLocationId:null,name:"Fixture studio",kind:"independent" as const,gymName:null,publicLabel:"Berlin"},cancelledBy:null,cancelledAt:null,completedAt:null,createdAt:"2026-11-27T10:00:00Z"};
 export default function Page(){return <CoachClientCards bookings={[base,{...base,id:"28800000-0000-4000-8000-000000000302",clientProfileId:"28800000-0000-4000-8000-000000000002",clientDisplayName:"Alex Morgan",athleteProfileHref:"/members/28800000-0000-4000-8000-000000000002"}]} referenceTime="2026-11-27T10:00:00Z"/>}`,
  );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !/SUPABASE|DATABASE|MOVX|AUTH|NEXT_PUBLIC|MUX|RESEND|SMTP|CRON|GEOAPIFY|OPENAI|SENTRY|VERCEL/.test(
          key,
        ),
    ),
  );
  env.NEXT_TELEMETRY_DISABLED = "1";
  env.MOV288_UI_STORE = path.join(dataScratch, "store.json");
  server = spawn(
    process.execPath,
    [
      path.join(root, "node_modules/next/dist/bin/next"),
      "dev",
      "--webpack",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3220",
    ],
    { cwd: scratch, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  for (const stream of [server.stdout, server.stderr])
    stream.on("data", (data) => (log = (log + data).slice(-24000)));
  for (let n = 0; n < 100; n++) {
    try {
      if ((await fetch(base + "/coach/athletes")).ok) break;
    } catch {}
    if (n === 99) throw Error(log);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const widths = process.argv.includes("--mobile-only")
    ? [375, 320]
    : [1440, 375, 320];
  const communityOnly = process.argv.includes("--community-only");
  for (const width of widths) {
    await rm(env.MOV288_UI_STORE, { force: true });
    const context = await browser.newContext({
        viewport: { width, height: 1000 },
      }),
      page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.setDefaultNavigationTimeout(90000);
    page.on("pageerror", (e) => errors.push(e.message));
    const cookie = (name, value) =>
      context.addCookies([{ name: `dev0239-${name}`, value, url: base }]);
    const open = async (href = "/coach/athletes") => {
      await page.goto(base + href);
      await expect(
        page.getByRole("heading", { name: "Customers", exact: true }),
      ).toBeVisible();
      await page.locator(".coach-athlete-roster-row").first().waitFor();
      await page.waitForFunction(() => window.__mov288RosterReady === true);
    };
    async function checkInvitation() {
      const decisions = [];
      await page.route("**/api/invitations", (route) => {
        const request = route.request();
        if (request.method() === "POST") decisions.push(request.postDataJSON());
        return route.fulfill({
          json: {
            status: "ready",
            state: decisions.length ? "accepted" : "pending",
            coachName: "Inviting Coach",
            context: "fixture-review",
          },
        });
      });
      const reminder = page.getByRole("complementary", {
        name: "Coach invitation",
      });
      await expect(reminder).toContainText(
        "Inviting Coach invited you to access your sessions",
      );
      await reminder
        .getByRole("link", { name: "Review invitation" })
        .press("Enter");
      await expect(page).toHaveURL(base + "/invitations");
      const accept = page.getByRole("button", { name: "Accept invitation" });
      await expect(accept).toBeVisible();
      assert.deepEqual(decisions, []);
      await accept.press("Enter");
      await expect(
        page.getByRole("link", { name: "View bookings" }),
      ).toHaveAttribute("href", "/sessions");
      assert.deepEqual(decisions, [
        { action: "accept", context: "fixture-review" },
      ]);
    }
    async function checkCommunity() {
      if (communityOnly)
        await page.goto(base + "/coach/athletes?section=members");
      else
        await page
          .getByRole("link", { name: "Community members", exact: true })
          .press("Enter");
      await expect(
        page.getByRole("region", { name: "Community members" }),
      ).toContainText("Fixture Community Member");
      const requests = page.getByRole("region", { name: "Join requests" });
      await expect(requests).toContainText("Fixture Join Request");
      await requests.getByRole("button", { name: "Approve" }).press("Enter");
      await expect(requests).toContainText("No pending join requests");
      await expect(
        page.getByRole("region", { name: "Community members" }),
      ).toContainText("Fixture Join Request");
      await expect(
        page.getByRole("link", { name: "Connection requests" }),
      ).toHaveCount(0);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await cookie("fault", "community-unavailable");
      await page.reload();
      await expect(
        page.getByRole("region", { name: "Community members" }),
      ).toContainText("We couldn’t verify your community members.");
      await cookie("fault", "none");
      await page.getByRole("link", { name: "Try again" }).press("Enter");
      await expect(
        page.getByRole("region", { name: "Community members" }),
      ).toContainText("Fixture Community Member");
      await page.goto(base + "/coach/athletes?section=requests");
      await expect(page).toHaveURL(base + "/coach/athletes?section=members");
      await page.goto(base + "/my-coaches");
      await expect(page).toHaveURL(base + "/my-communities");
      await expect(
        page.getByRole("heading", { name: "Communities", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Fixture Coach" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Leave community" }),
      ).toBeVisible();
      await page
        .getByRole("link", { name: "Following", exact: true })
        .press("Enter");
      await expect(
        page.getByRole("link", { name: "Followed Coach" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Unfollow" }),
      ).toBeVisible();
      await checkInvitation();
      await page.goto(base + "/coach/qa-community");
      await page
        .getByRole("button", { name: "Follow", exact: true })
        .press("Enter");
      await expect(
        page.getByRole("button", { name: "Unfollow" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Join community" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Join community" }).press("Enter");
      await expect(
        page
          .getByRole("region", { name: "Coach community" })
          .getByRole("status"),
      ).toContainText("Request pending");
      await page
        .getByRole("button", { name: "Withdraw request" })
        .press("Enter");
      await expect(
        page.getByRole("button", { name: "Join community" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Unfollow" }),
      ).toBeVisible();
      await page.goto(base + "/my-communities");
      await expect(
        page.getByRole("link", { name: "Fixture Coach" }),
      ).toBeVisible();

      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await cookie("actor", "other");
      await page.waitForFunction(
        () => typeof window.__mov288AccountCheck === "function",
      );
      await page.evaluate(() => window.__mov288AccountCheck());
      await expect(
        page.getByRole("link", { name: "Fixture Coach" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "Reload My communities" }),
      ).toBeVisible();
      await cookie("actor", "owner");
    }
    if (communityOnly) {
      await checkCommunity();
      checks.push(
        `${width}: community approval, follow/request controls, invitation consent and bookings link, account switch and legacy redirects`,
      );
      console.log("PASS " + checks.at(-1));
      await context.close();
      continue;
    }
    await open();
    await expect(page.locator(".coach-athlete-roster-row")).toHaveCount(20);
    const sections = page.getByRole("navigation", {
      name: "Customer sections",
    });
    await expect(sections.getByRole("link")).toHaveText([
      "All",
      "Attendees",
      "Community followers",
      "Membership holdersComing soon",
      "External customers",
    ]);
    const external = page.getByRole("article", {
      name: "Another test",
      exact: true,
    });
    await expect(
      external.getByRole("link", { name: "Invite", exact: true }),
    ).toBeVisible();
    assert.doesNotMatch(
      await external.innerText(),
      /Not connected|shared session/,
    );
    await page
      .getByRole("button", { name: "Load more customers", exact: true })
      .click();
    await expect(page.locator(".coach-athlete-roster-row")).toHaveCount(27);
    await sections
      .getByRole("link", { name: "Attendees", exact: true })
      .press("Enter");
    const groupCustomer = page.getByRole("article", {
      name: "Riley Group Customer",
    });
    await expect(groupCustomer).toContainText("Attendee");
    await expect(groupCustomer.getByRole("link")).toHaveCount(0);
    await expect(page.locator(".coach-athlete-roster-row")).toHaveCount(2);
    await sections
      .getByRole("link", { name: "Community followers", exact: true })
      .press("Enter");
    await expect(
      page.getByRole("article", { name: "Casey Community Follower" }),
    ).toBeVisible();
    await expect(page.locator(".coach-athlete-roster-row")).toHaveCount(1);
    await sections
      .getByRole("link", { name: /Membership holders/ })
      .press("Enter");
    await expect(
      page.getByRole("heading", { name: "Membership holders", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".coach-athlete-roster-row")).toHaveCount(0);
    await sections
      .getByRole("link", { name: "External customers", exact: true })
      .press("Enter");
    await page.waitForURL(/section=external/);
    await expect(page.locator(".coach-athlete-roster-row")).toHaveCount(20);
    assert.equal(
      await page.getByRole("button", { name: "Connect", exact: true }).count(),
      0,
    );
    await page
      .getByRole("searchbox", { name: "Search by name" })
      .fill("Another test");
    await page
      .getByRole("button", { name: "Search", exact: true })
      .press("Enter");
    await page.waitForURL(/q=Another\+test/);
    await expect(page.locator(".coach-athlete-roster-row")).toHaveCount(1);
    await expect(external).toBeVisible();
    await open();
    await expect(
      page.getByRole("button", { name: "Connect", exact: true }),
    ).toHaveCount(0);
    const before = JSON.parse(
      await readFile(env.MOV288_UI_STORE, "utf8"),
    ).reads;
    await returnToVisiblePage(page);
    await expect
      .poll(
        async () =>
          JSON.parse(await readFile(env.MOV288_UI_STORE, "utf8")).reads,
      )
      .toBeGreaterThan(before);
    await cookie("fault", "roster-unavailable");
    await returnToVisiblePage(page);
    await expect(
      page.getByRole("alert").filter({ hasText: "could not be refreshed" }),
    ).toBeVisible();
    await expect(
      page.getByRole("article", {
        name: "Alex Morgan",
        exact: true,
      }),
    ).toBeVisible();
    await cookie("fault", "none");
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "could not be refreshed" }),
    ).toHaveCount(0);
    await checkCommunity();
    await open();
    await page
      .getByRole("button", { name: "Add customer", exact: true })
      .focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", {
      name: "Add external customer",
      exact: true,
    });
    await expect(dialog).toBeVisible();
    await dialog
      .getByLabel("Name", { exact: true })
      .fill(`Roster new ${width}`);
    page.once("dialog", (prompt) => prompt.dismiss());
    await dialog
      .getByRole("button", { name: "Close new customer form", exact: true })
      .click();
    await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue(
      `Roster new ${width}`,
    );
    const draftReads = JSON.parse(
      await readFile(env.MOV288_UI_STORE, "utf8"),
    ).reads;
    await returnToVisiblePage(page);
    await page.waitForTimeout(250);
    assert.equal(
      JSON.parse(await readFile(env.MOV288_UI_STORE, "utf8")).reads,
      draftReads,
    );
    await cookie("fault", "contact-lost");
    await dialog
      .getByRole("button", { name: "Save customer", exact: true })
      .click();
    await expect(
      dialog.getByRole("button", { name: "Retry exact save", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await cookie("fault", "none");
    await dialog
      .getByRole("button", { name: "Retry exact save", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "View customer", exact: true }),
    ).toBeVisible();
    const creates = JSON.parse(
      await readFile(env.MOV288_UI_STORE, "utf8"),
    ).commands.filter((r) => r.action === "create");
    assert.deepEqual(creates.at(-1), creates.at(-2));
    await page.goto(base + "/coach/qa-roster-bookings");
    await expect(
      page.getByText("External athlete", { exact: true }),
    ).toBeVisible();
    assert.equal(
      await page
        .getByRole("button", { name: "Connection options", exact: true })
        .count(),
      0,
    );
    await expect(
      page.getByRole("link", {
        name: "View Another test’s athlete details",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("link", {
        name: "View Another test’s athlete details",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", { name: "External customer", exact: true }),
    ).toBeVisible();
    await expect(page.locator("#external-athlete-invitation")).toBeVisible();
    await open();
    const previousCustomer = page.getByRole("article", {
      name: "Maya Patel",
      exact: true,
    });
    await expect(previousCustomer).toBeVisible();
    await cookie("fault", "read-delay");
    const beforeLate = JSON.parse(
      await readFile(env.MOV288_UI_STORE, "utf8"),
    ).reads;
    const refresh = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/coach/athletes",
    );
    await returnToVisiblePage(page);
    await expect
      .poll(
        async () =>
          JSON.parse(await readFile(env.MOV288_UI_STORE, "utf8")).reads,
      )
      .toBeGreaterThan(beforeLate);
    await cookie("actor", "other");
    await page.evaluate(() => window.__mov288AccountCheck());
    await expect(
      page.getByText(/account or coach access changed/),
    ).toBeVisible();
    await expect(previousCustomer).toHaveCount(0);
    const lateRoster = await refresh;
    assert.ok(lateRoster.ok());
    await lateRoster.finished();
    await expect(previousCustomer).toHaveCount(0);
    await cookie("actor", "owner");
    await cookie("fault", "none");
    await open();
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth + 1,
      ),
      false,
    );
    if (width === 320) {
      const athleteLink = await page
        .getByRole("link", { name: "Maya Patel", exact: true })
        .boundingBox();
      assert.ok(
        athleteLink.height >= 44 && athleteLink.width >= 44,
        "Athlete details link has a mobile touch target",
      );
      const tabs = await page
        .getByRole("navigation", { name: "Customer sections" })
        .getByRole("link")
        .evaluateAll((nodes) =>
          nodes.map((node) => node.getBoundingClientRect().top),
        );
      assert.ok(
        Math.abs(tabs[0] - tabs[1]) <= 1,
        "Compact mobile tabs stay on one row",
      );
      const [heading, add] = await Promise.all([
        page
          .getByRole("heading", { name: "Customers", exact: true })
          .boundingBox(),
        page
          .getByRole("button", { name: "Add customer", exact: true })
          .boundingBox(),
      ]);
      assert.ok(
        add.y < heading.y + heading.height,
        "Add customer stays beside the heading",
      );
    }
    await page.screenshot({
      path: path.join(output, `roster-${width}.png`),
      fullPage: true,
    });
    if (width === 1440) {
      await cookie("actor", "dataset");
      await open();
      await expect(
        page.getByRole("link", {
          name: "Other account Maya Patel",
          exact: true,
        }),
      ).toBeVisible();
      await cookie("actor", "suspended");
      await open();
      assert.equal(
        await page
          .getByRole("button", { name: "Add customer", exact: true })
          .count(),
        0,
      );
      assert.equal(
        await page.getByRole("link", { name: "Invite", exact: true }).count(),
        0,
      );
      await cookie("actor", "signed-out");
      await page.goto(base + "/coach/athletes");
      await page.waitForURL(/sign-in/);
      assert.equal(await page.locator(".coach-athlete-roster-row").count(), 0);
    }
    checks.push(
      `${width}: roster/filter/paging/history, external distinction, one guarded return, failed-read retention, approved community access, independent following, membership navigation and legacy-route redirects, draft/unknown-write protection, exact retries, coach booking cleanup and owner clearing`,
    );
    console.log("PASS " + checks.at(-1));
    await context.close();
  }
  assert.deepEqual(errors, []);
  await writeFile(
    path.join(output, "results.json"),
    JSON.stringify(
      {
        checks,
        errors,
        scope:
          "Actual routes/components/actions; explicit fictional Auth/services, separate SQL rehearsal required.",
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(error);
  const activePage = browser?.contexts()[0]?.pages()[0];
  if (activePage) {
    await activePage.screenshot({
      path: path.join(output, "failure.png"),
      fullPage: true,
    });
    await writeFile(
      path.join(output, "failure-body.txt"),
      await activePage.locator("body").innerText(),
    );
  }
  await writeFile(
    path.join(output, "failure.json"),
    JSON.stringify({ checks, errors, message: String(error) }, null, 2),
  );
  throw error;
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await new Promise((resolve) => {
      server.once("close", resolve);
      setTimeout(resolve, 3000);
    });
  }
  await writeFile(path.join(output, "server.log"), log);
  await rm(scratch, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
  await rm(dataScratch, { recursive: true, force: true });
}

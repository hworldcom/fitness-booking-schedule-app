// Actual route/components with isolated Auth/service/API fixtures; no .env, SQL or hosted writes.
import assert from "node:assert/strict";
import { returnToVisiblePage } from "./lib/browser-visibility.mjs";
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
import sharp from "sharp";
import { tmpdir } from "node:os";
import { chromium, expect as playwrightExpect } from "@playwright/test";
const expect = playwrightExpect.configure({ timeout: 15000 });

const refreshOnly = process.argv.includes("--refresh-recovery");
const completionOnly = process.argv.includes("--booking-site-completion");
const locationOnly = process.argv.includes("--booking-site-location");
const privateCreationOnly = process.argv.includes("--private-session-creation");
const checklistOnly = process.argv.includes("--setup-checklist");
const settingsOnly = process.argv.includes("--business-settings");
const marketingOnly = process.argv.includes("--marketing");
const reviewedGymId = "20400000-0000-4000-8000-000000000002";
const geoapifyFeatures = Object.fromEntries(
  [
    ["Fixture Gym", "Fixture Gym, Berlin", "amenity", "Fixture Gym"],
    ["Fixture Street Berlin", "Fixture Street, Berlin", "building", ""],
  ].map(([query, formatted, result_type, name]) => [
    query,
    [
      {
        geometry: { type: "Point", coordinates: [13.4, 52.51] },
        properties: {
          name,
          formatted,
          street: "Fixture Street",
          city: "Berlin",
          country_code: "de",
          result_type,
        },
      },
    ],
  ]),
);
const guideOnly =
  completionOnly ||
  locationOnly ||
  privateCreationOnly ||
  checklistOnly ||
  settingsOnly ||
  process.argv.includes("--get-started");
const root = process.cwd(),
  port = 3196,
  base = `http://127.0.0.1:${port}`;
const checkout = await mkdtemp(path.join(tmpdir(), "mov204-schedule-tabs-"));
const output = path.join(
  root,
  "test-results",
  marketingOnly
    ? "coach-marketing"
    : settingsOnly
      ? "coach-business-settings"
      : checklistOnly
        ? "coach-setup-checklist"
        : locationOnly
          ? "booking-site-location"
          : completionOnly
            ? "booking-site-completion"
            : privateCreationOnly
              ? "private-session-creation"
              : "coach-schedule-tabs",
);
const coverPreviewUrl =
  "data:image/webp;base64,UklGRpAAAABXRUJQVlA4IIQAAADQCwCdASpAAXgAPm02mUmkIyKhIEgAgA2JaW7hdrEbQBPa9FXCDIIaqk122i4QZBDVUmu20XCDIIaqk122i4QZBDVUmu20XCDIIaqk122i4QZBDVUmu20XCDIIaqk122i4QZBDVTYAAP7/ii3/ztWx8mP/+tvor97YfXcD/QFAAAAAAAA=";
const checks = [],
  errors = [],
  writes = [],
  clientWrites = [];
let server,
  browser,
  log = "",
  success = false;
const record = (name) => {
  checks.push(name);
  console.log(`PASS ${name}`);
};
rehearsal: try {
  await mkdir(output, { recursive: true });
  await writeFile(
    path.join(output, "recovery.json"),
    JSON.stringify({ checkout, port, owned: true }),
  );
  for (const name of [
    "src",
    "public",
    "package.json",
    "tsconfig.json",
    "next.config.ts",
    "postcss.config.mjs",
  ])
    await cp(path.join(root, name), path.join(checkout, name), {
      recursive: true,
    });
  if (locationOnly || privateCreationOnly) {
    const configFile = path.join(checkout, "next.config.ts");
    const config = await readFile(configFile, "utf8");
    await writeFile(
      configFile,
      config.replace(
        "const nextConfig: NextConfig = {",
        "const nextConfig: NextConfig = { webpack(config) { config.cache = false; return config; },",
      ),
    );
  }
  await symlink(
    path.join(root, "node_modules"),
    path.join(checkout, "node_modules"),
    "dir",
  );
  await cp(
    path.join(root, "tests/fixtures"),
    path.join(checkout, "src/tests-fixtures"),
    { recursive: true },
  );
  if (locationOnly) {
    const searchFile = path.join(
      checkout,
      "src/server/location-address-search.ts",
    );
    const searchSource = await readFile(searchFile, "utf8");
    await writeFile(
      searchFile,
      searchSource
        .replace(
          'import "server-only";',
          'import "server-only";\nimport { fixtureGeocoder } from "@/tests-fixtures/location-provider";',
        )
        .replace("transport = fetch,", "transport = fixtureGeocoder,"),
    );
    await writeFile(
      path.join(checkout, "src/tests-fixtures/location-provider.ts"),
      `const features: Record<string, unknown> = ${JSON.stringify(geoapifyFeatures)};
      export const fixtureGeocoder: typeof fetch = async (input) => {
        const url = new URL(String(input));
        if (url.origin !== "https://api.geoapify.com" || url.searchParams.get("apiKey") !== "fixture-server-geoapify-key-123")
          return new Response(null, { status: 403 });
        const query = url.searchParams.get("text") ?? "";
        return query === "Unavailable lookup"
          ? new Response(null, { status: 503 })
          : Response.json({ features: features[query] ?? [] });
      };`,
    );
  }
  let auth = await readFile(
    path.join(root, "tests/fixtures/coach-events-auth.ts"),
    "utf8",
  );
  auth = auth
    .replaceAll("dev0239-", "mov204-")
    .replace(
      "const { actor } = await fixtureScenario();",
      "const { actor, fault } = await fixtureScenario();",
    )
    .replace(
      '  if (actor === "signed-out")',
      '  if (fault === "checking") return {session:{status:"unavailable"},actor:{status:"unavailable"}};\n  if (actor === "signed-out")',
    )
    .replace(
      'slug: "fixture", name:',
      'slug: actor === "dataset" ? "fixture-dataset" : "fixture", name:',
    )
    .replace(
      'coachAccessStatus:\n        actor === "suspended"',
      'coachAccessStatus:\n        actor === "demo" ? "demo" : actor === "rejected" ? "rejected" : actor === "suspended"',
    );
  await writeFile(
    path.join(checkout, "src/tests-fixtures/schedule-auth.ts"),
    auth,
  );
  await writeFile(
    path.join(checkout, "src/tests-fixtures/schedule-services.ts"),
    `
    import {initialAuthorizationState,fixtureScenario} from "./schedule-auth";
    import {redirect} from "next/navigation";
    import {cookies} from "next/headers";
    import {signInHref} from "@/auth/return-to";
    import {AVAILABILITY_COACH} from "./availability-editor-data";
    import {calendarFixture} from "./coach-calendar-data";
    import {berlinAvailabilityDate} from "@/domain/effective-availability";
    import {parseBookingSiteImportRequest,mergeBookingSiteDetails} from "@/server/coaches/booking-site-import";
    import {suggestedBookingSiteUsername} from "@/domain/booking-site-import";
    import type {CoachProfileInput} from "@/domain/coaches";
    export async function saveOwnedCoachProfile(input:CoachProfileInput,_contact:unknown,scope?:string,selection?:import("@/domain/booking-site-locations").BookingSiteLocationSelection){
      const state=await currentCoachAvailabilityWorkspace();
      if(state.status!=="authorized")return {status:"forbidden"} as const;
      if(scope!==state.actorScope || input.visibility!=="hidden")return {status:"authorized",outcome:"setup-access-changed"} as const;
      const jar=await cookies();
      const count=Number(jar.get("mov204-booking-site-writes")?.value??0)+1;
      jar.set("mov204-booking-site-writes",String(count));
      jar.set("mov204-booking-site-name",input.displayName);
      jar.set("mov204-booking-site-bio",input.bio);
      ${locationOnly ? 'jar.set("mov204-booking-site-location", input.selectedGymId ?? input.independentLocation?.source ?? "missing");' : ""}
      ${locationOnly ? 'jar.set("mov204-booking-site-location-label", input.independentLocation?.label ?? "reviewed");' : ""}
      ${locationOnly ? 'jar.set("mov204-booking-site-gyms", JSON.stringify(selection));' : ""}
      return {status:"authorized",outcome:"saved",slug:"schedule-coach",contactRevision:undefined,bookingSiteVersion:"a".repeat(64)} as const;
    }
    export async function publishOwnedBookingSite(scope:string, version:string|null){
      const state=await currentCoachAvailabilityWorkspace();
      if(state.status!=="authorized" || state.actorScope!==scope)return {status:"forbidden"} as const;
      if(version!=="a".repeat(64))return {status:"conflict"} as const;
      const jar=await cookies();
      if(jar.get("mov204-booking-site-writes")?.value!=="1" || jar.get("mov204-booking-site-logo")?.value!=="1")
        return {status:"details-required"} as const;
      jar.set("mov204-booking-site-public","1");
      return {status:"live",slug:"schedule-coach",url:"/coaches/schedule-coach"} as const;
    }
    export async function confirmedPublicBookingSitePath(slug:string){
      const {fault}=await fixtureScenario();
      return fault==="public-link-unverified"?null:"/coaches/" + slug;
    }
    export async function createOwnedCoachTrainingLocation(){throw new Error("Unexpected venue write");}
    export async function updateOwnedCoachTrainingLocation(){throw new Error("Unexpected venue write");}
    export async function setOwnedCoachPrimaryLocation(){throw new Error("Unexpected venue write");}
    export async function deactivateOwnedCoachTrainingLocation(){throw new Error("Unexpected venue write");}
    export async function currentCoachAvailabilityWorkspace(){
      const {session,actor}=await initialAuthorizationState(),{fault}=await fixtureScenario();
      if(fault==="workspace-unavailable") return {status:"unavailable"} as const;
      if(fault==="workspace-forbidden") return {status:"forbidden"} as const;
      if(actor.status!=="authorized"||session.status!=="signed-in") return {status:actor.status} as const;
      const location=AVAILABILITY_COACH.locations[0];
      const rule={id:"weekly-rule",locationId:location.id,locationUpdatedAt:location.updatedAt,isoWeekday:1,localStartTime:"10:00",coachTimezone:"Europe/Berlin"};
      const noPortrait=["hidden-no-portrait","public-no-portrait"].includes(fault);
      const siteLocation=fault==="unconfirmed-site-location"?{...AVAILABILITY_COACH.location,confirmedAt:""}:AVAILABILITY_COACH.location;
      const published=(await cookies()).get("mov204-booking-site-public")?.value==="1";
      return {status:"authorized" as const,coach:fault==="missing-profile"&&!published?null:{...AVAILABILITY_COACH,portraitUrl:noPortrait?null:"/images/coaches/daniel-park.webp",location:siteLocation,visibility:!published&&["hidden-profile","hidden-with-hours","hidden-complete","hidden-no-portrait","inactive-venue","unconfirmed-site-location"].includes(fault)?"hidden":"visible",marketplaceListed:!published&&fault!=="link-only",locations:fault==="inactive-venue"?[{...location,status:"inactive"}]:AVAILABILITY_COACH.locations},
        rules:["hidden-with-hours","hidden-complete","link-only","inactive-venue","public-no-portrait"].includes(fault)?[rule]:[],slots:[],actorScope:[session.subject,"profile-id","run-id",actor.role].join(":"),
        actorIdentity:[actor.profile.slug,actor.demoRun.slug,actor.role].join(":"),ownerDisplayName:actor.profile.slug==="fixture-other"?"Other owner":"Schedule Coach",
        coachAccess:{status:actor.coachAccessStatus,submittedAt:null,decisionReason:null,verificationPolicyVersion:null}};
    }
    export async function currentCoachEditor(){return {...await currentCoachAvailabilityWorkspace(),gyms:${JSON.stringify(
      locationOnly
        ? [
            {
              id: reviewedGymId,
              name: "Reviewed fixture gym",
              locationLabel: "Berlin",
              timezone: "Europe/Berlin",
            },
          ]
        : [],
    )}};}
    export async function currentCoachAccess(){return currentCoachAvailabilityWorkspace();}
    export async function currentCoachPublicHandle(){
      const {fault}=await fixtureScenario();
      if(fault==="missing-profile")return {status:"forbidden"} as const;
      const jar=await cookies();
      const username=jar.get("mov204-import-username")?.value||"schedule_coach";
      return {status:"ready",schemaVersion:1,username,revision:username==="new_schedule_coach"?5:4,confirmed:false} as const;
    }
    export function supabasePublicConfig(){return {siteUrl:${JSON.stringify(base)}};}
    export function importCoachBookingSiteDetails(input:unknown){
      const parsed=parseBookingSiteImportRequest(input);
      if(!parsed)return {status:"invalid-source"};
      const website = parsed.website?.href==="https://coach.example.com/" ? {
        displayName:"Imported Coach",bio:${JSON.stringify(completionOnly ? "Private coaching sessions for all levels at a studio in Berlin." : null)},address:"42 Main Street, Berlin",pictureUrl:null,
        picturePreviewUrl:${JSON.stringify(completionOnly ? coverPreviewUrl : undefined)},
        coverPreviewUrl:${JSON.stringify(coverPreviewUrl)},
      } : null;
      const instagram=parsed.instagram==="fixture_bio" ? {
          displayName:null,bio:"Classes at 21 Source Street, Berlin.",address:null,pictureUrl:null,
        } : parsed.instagram==="fixture_studio" ? {
          displayName:"Instagram Coach",bio:"Instagram classes for beginners.",address:null,
          pictureUrl:"https://photos.example.com/logo.webp",
          picturePreviewUrl:"data:image/webp;base64,UklGRkgAAABXRUJQVlA4IDwAAAAQAwCdASoYABgAPm00lkekIyIhKAgAgA2JZQB2AACArZgA/vBTH//84l/JH6BekH/9XYnwoMYRDQAAAAA=",
        } : null;
      if (website || instagram) return {status:"ready", details:mergeBookingSiteDetails(website, instagram),
        suggestedUsername:suggestedBookingSiteUsername({website:website ? parsed.website : undefined,instagram:instagram ? parsed.instagram : undefined}),
      };
      return {status:parsed.instagram==="unavailable_studio" ? "instagram-unavailable" : "no-details"};
    }
    export async function loadAvailabilityEditor(){
      const state=await currentCoachAvailabilityWorkspace(),{fault}=await fixtureScenario();
      if(state.status!=="authorized")return {status:"denied",message:"Coach access changed."} as const;
      if(fault==="availability-unavailable")return {status:"unavailable",message:"Fixture availability could not be loaded."} as const;
      const jar=await cookies();
      const policy=JSON.parse(jar.get("mov496-availability")?.value||'{"revision":0,"weeklyHours":[],"dates":[]}');
      return {status:"ready",data:{scope:state.actorScope,actorIdentity:state.actorIdentity,today:berlinAvailabilityDate(new Date()),locations:AVAILABILITY_COACH.locations,policy}} as const;
    }
    export async function loadCoachCalendar(query:any){const state=await currentCoachAvailabilityWorkspace();return {status:"ready",data:{...calendarFixture(query),scope:state.actorScope,actorIdentity:state.actorIdentity}};}
    export async function protectedPageAccess(returnHref:string){const {session,actor}=await initialAuthorizationState(),{fault}=await fixtureScenario();if(session.status==="signed-out")redirect(signInHref(returnHref));if(fault==="workspace-forbidden")redirect(signInHref(returnHref)+"&reason=forbidden");return {status:fault==="workspace-unavailable"?"unavailable":actor.status};}
    export async function currentClientCoachMarketplaceWorkspace(){const {session,actor}=await initialAuthorizationState(),{fault}=await fixtureScenario();if(session.status!=="signed-in"||actor.status!=="authorized")return {status:actor.status};if(fault==="workspace-unavailable")return {status:"unavailable"};return {status:"authorized",subject:session.subject,actorIdentity:[actor.profile.slug,actor.demoRun.slug,actor.role].join(":"),actorProfileId:"profile-id",bookings:[],pendingRequests:[]};}
    export async function sessionNotesCommand(){return {status:"ready",value:{viewerIsCoach:true}};}
  `,
  );
  const firstSessionService = path.join(
    checkout,
    "src/server/coaches/first-session-progress.ts",
  );
  let firstSessionSource = await readFile(firstSessionService, "utf8");
  for (const dependency of [
    "authorization/service",
    "db/authorization/repository",
    "db/coaches/session-type-repository",
    "db/group-sessions/repository",
  ]) {
    firstSessionSource = firstSessionSource.replace(
      `from "@/server/${dependency}"`,
      'from "@/tests-fixtures/first-session-progress"',
    );
  }
  await writeFile(firstSessionService, firstSessionSource);
  await writeFile(
    path.join(checkout, "src/tests-fixtures/first-session-progress.ts"),
    `
    import type {AuthorizedActor} from "@/server/authorization/contracts";
    import {fixtureScenario,initialAuthorizationState} from "./schedule-auth";
    export async function withAuthorizedActor<T>(work:(tx:undefined, actor:AuthorizedActor)=>Promise<T>) {
      const {session,actor}=await initialAuthorizationState(), {fault}=await fixtureScenario();
      if(session.status!=="signed-in"||actor.status!=="authorized")return {status:"forbidden"} as const;
      try {
        return {status:"authorized",value:await work(undefined,{
          authUserId:session.subject,profileId:"profile-id",runRole:actor.role,
          runId:fault==="session-scope-changed"?"other-run":"run-id",
        })} as const;
      } catch {
        return {status:"unavailable"} as const;
      }
    }
    export async function currentActorProjection() {
      const {actor}=await initialAuthorizationState();
      return {coachAccess:{status:actor.status==="authorized"?actor.coachAccessStatus:"not-applied"}};
    }
    export async function ownedSessionTypes(_tx:undefined,actor:AuthorizedActor) {
      const {fault}=await fixtureScenario();
      const saved=["private-session","archived-session","session-scope-changed","hidden-complete","public-no-portrait"].includes(fault);
      return [{
        format:"private",bookable:true,archived:fault==="archived-session",
        revision:saved||actor.runId==="other-run"?1:0,
      }];
    }
    export async function groupSessionCommandRecord(_tx:undefined,command:{action:string,args:{after:null}}) {
      const {fault,actor}=await fixtureScenario();
      if(command.action!=="owner-list"||command.args.after!==null||fault==="session-read-unavailable")
        throw new Error("Session read unavailable");
      return {items:fault==="group-draft"||(actor==="demo"&&fault==="link-only")?[{id:"fixture-draft",status:"draft"}]:[]};
    }
    `,
  );
  if (guideOnly) {
    await writeFile(
      path.join(checkout, "src/app/coaches/[slug]/page.tsx"),
      `
      import { cookies } from "next/headers";
      import { notFound } from "next/navigation";
      import { EMPTY_COACH_WEBSITE_CONTENT } from "@/domain/coach-website";
      import { PublicCoachWebsite } from "@/features/coaches/website/public-coach-website";
      import { AVAILABILITY_COACH } from "@/tests-fixtures/availability-editor-data";
      export default async function Page() {
        const jar = await cookies();
        if (!${settingsOnly} && jar.get("mov204-booking-site-public")?.value !== "1") notFound();
        const coach = {
          ...AVAILABILITY_COACH,
          displayName: jar.get("mov204-booking-site-name")?.value ?? AVAILABILITY_COACH.displayName,
          bio: jar.get("mov204-booking-site-bio")?.value ?? AVAILABILITY_COACH.bio,
          locations: [],
          visibility: "visible" as const,
        };
        const image = { url: ${JSON.stringify(coverPreviewUrl)}, width: 320, height: 128 };
        return <PublicCoachWebsite
          state={{ status: "ready", coach, slots: [], website: { schemaVersion: 1, revision: 1, content: EMPTY_COACH_WEBSITE_CONTENT, banner: { hero: image, card: image } } }}
          catalog={{ enabled: true, types: [], locations: [] }}
          groups={{ status: "ready", sessions: [] }}
          mediaContent={null}
          marketplace={<section id="private-schedule"><h2>Private session booking</h2><p>No bookable times yet.</p></section>}
        />;
      }`,
    );
  }
  if (completionOnly) {
    const newEventRoute = path.join(
      checkout,
      "src/app/coach/events/new/page.tsx",
    );
    const eventSource = await readFile(newEventRoute, "utf8");
    await writeFile(
      newEventRoute,
      eventSource.replace(
        'from "@/server/group-sessions/owner-service"',
        'from "@/tests-fixtures/first-session-events"',
      ),
    );
    await writeFile(
      path.join(checkout, "src/tests-fixtures/first-session-events.ts"),
      `
      import { initialAuthorizationState } from "./schedule-auth";
      import type { CoachEventContext } from "@/events/contracts";
      export async function ownerEventContext() {
        const { actor, session } = await initialAuthorizationState();
        if (actor.status !== "authorized" || session.status !== "signed-in") {
          return { status: "signed-out" as const };
        }
        const context: CoachEventContext = {
          identity: [actor.profile.slug, actor.demoRun.slug, actor.role].join(":"),
          scope: ["fixture", "coach", session.subject].join(":"),
          canDraft: true,
          canPublish: true,
          disciplines: ["Boxing"],
          locations: [{ id: "20000000-0000-4000-8000-000000000001", name: "Fixture studio", label: "Berlin" }],
        };
        return { status: "ready" as const, context };
      }
      `,
    );
  }
  await writeFile(
    path.join(checkout, "src/tests-fixtures/booking-services.ts"),
    `
    import {cookies} from "next/headers";
    import {fixtureScenario,initialAuthorizationState} from "./schedule-auth";
    const id="20800000-0000-4000-8000-000000000001";
    export async function currentOwnedCoachPendingRequestCount(){const {fault}=await fixtureScenario();return fault==="count-unavailable"?null:Number((await cookies()).get("mov208-count")?.value??55);}
    export async function currentPrivateBookingWorkspace(){return {status:"authorized",coachBookings:[]};}
    export async function currentOwnedCoachBookingRequestPage(){const jar=await cookies(),{fault}=await fixtureScenario();if(fault==="queue-unavailable")return {status:"unavailable"};return {status:"authorized",page:{items:jar.has("mov208-decided")?[]:[{id,slotId:id,clientProfileId:id,clientDisplayName:"Request fixture athlete",clientAvatarUrl:null,status:"pending",scheduledStartAt:"2035-01-01T10:00:00Z",scheduledEndAt:"2035-01-01T11:00:00Z",coachTimezone:"Europe/Berlin",location:{name:"Fixture studio",kind:"independent",gymName:null,publicLabel:"Fixture studio",trainingLocationId:null},decisionDeadlineAt:"2034-12-31T10:00:00Z",createdAt:"2034-12-01T10:00:00Z",updatedAt:"2034-12-01T10:00:00Z",decidedAt:null,acceptedBookingId:null}],nextCursor:null}};}
    async function decide(){const jar=await cookies();jar.set("mov208-count","54");jar.set("mov208-decided","yes");}
    export async function declineCoachBookingRequest(requestId:string){await decide();return {status:"authorized",outcome:"saved",value:{requestId,status:"declined",bookingId:null}};}
    export async function acceptCoachBookingRequest(requestId:string){await decide();return {status:"authorized",outcome:"saved",value:{requestId,status:"accepted",bookingId:id}};}
    export async function closeCoachBookingRequestOccurrence(){await decide();return {status:"authorized",outcome:"saved",value:"withdrawn"};}
    export async function currentClientCoachBookingRequestPage(){throw Error("Not rehearsed");}
    export async function createCoachBookingRequest(){throw Error("Not rehearsed");}
    export async function withdrawCoachBookingRequest(){throw Error("Not rehearsed");}
    export async function cancelDirectPrivateBooking(){throw Error("Not rehearsed");}
    export async function completeDirectPrivateBooking(){throw Error("Not rehearsed");}
  `,
  );
  await writeFile(
    path.join(checkout, "src/tests-fixtures/customer-service.ts"),
    'export async function currentCoachAthletes(){return {status:"unavailable"};}\nexport async function currentCoachCustomers(){return {status:"unavailable"};}',
  );
  await writeFile(
    path.join(checkout, "src/tests-fixtures/schedule-controls.tsx"),
    `"use client";
    import{useAuthSession}from"@/auth/client/session-provider";import{useActor}from"@/auth/client/actor-provider";import{useRef}from"react";
    import{usePathname,useRouter}from"next/navigation";
    export function ScheduleControls(){const{refreshSession,session}=useAuthSession();const{refreshActor,actor}=useActor();const latest=useRef(refreshActor);latest.current=refreshActor;const path=usePathname(),router=useRouter();return <p data-fixture-state={JSON.stringify({session,actor})} style={{padding:8}}>Isolated schedule fixture — no real Auth, database or email. <button onClick={async()=>{await refreshSession();await new Promise(resolve=>setTimeout(resolve,0));await latest.current()}}>Refresh fixture account</button>{path==="/profile/coach"&&<button onClick={()=>router.refresh()}>Refresh fixture profile</button>}</p>}
  `,
  );
  for (const name of [
    "src/app/layout.tsx",
    "src/app/api/auth/actor/route.ts",
  ]) {
    const file = path.join(checkout, name);
    let source = (await readFile(file, "utf8")).replace(
      'from "@/server/authorization/service"',
      'from "@/tests-fixtures/schedule-auth"',
    );
    if (name.endsWith("layout.tsx"))
      source =
        'import {ScheduleControls}from"@/tests-fixtures/schedule-controls";\n' +
        source.replace(
          "<Shell>{children}</Shell>",
          "<ScheduleControls/><Shell>{children}</Shell>",
        );
    await writeFile(file, source);
  }
  await writeFile(
    path.join(checkout, "src/app/api/auth/session/route.ts"),
    `import{initialAuthorizationState}from"@/tests-fixtures/schedule-auth";export async function GET(){return Response.json((await initialAuthorizationState()).session,{headers:{"cache-control":"private, no-store"}})}`,
  );
  for (const route of [
    "src/app/api/messages/route.ts",
    "src/app/api/notifications/route.ts",
  ]) {
    await writeFile(
      path.join(checkout, route),
      'export async function GET(){return Response.json({status:"unavailable"},{status:503,headers:{"cache-control":"private, no-store"}})}',
    );
  }
  for (const name of [
    "src/app/coach/page.tsx",
    "src/app/coach/get-started/page.tsx",
    "src/app/coach/settings/page.tsx",
    "src/app/coach/marketing/page.tsx",
    "src/app/profile/coach/page.tsx",
    "src/app/profile/coach/actions.ts",
    "src/app/api/coach/booking-site-import/route.ts",
    "src/app/coach/workspace-page.tsx",
    "src/app/coach-marketplace-actions.ts",
    "src/app/coach/athletes/page.tsx",
    "src/app/coach/athletes/actions.ts",
  ]) {
    const file = path.join(checkout, name);
    const source = (await readFile(file, "utf8"))
      .replaceAll(
        'from "@/server/coaches/service"',
        'from "@/tests-fixtures/schedule-services"',
      )
      .replaceAll(
        'from "@/server/coaches/availability-editor-service"',
        'from "@/tests-fixtures/schedule-services"',
      )
      .replaceAll(
        'from "@/server/coaches/booking-request-service"',
        'from "@/tests-fixtures/booking-services"',
      )
      .replaceAll(
        'from "@/server/coaches/booking-service"',
        'from "@/tests-fixtures/booking-services"',
      )
      .replaceAll(
        'from "@/server/coaches/calendar-service"',
        'from "@/tests-fixtures/schedule-services"',
      );
    const fixtureSource =
      name === "src/app/api/coach/booking-site-import/route.ts"
        ? source
            .replace(
              'from "@/auth/config"',
              'from "@/tests-fixtures/schedule-services"',
            )
            .replace(
              'from "@/server/coaches/booking-site-import"',
              'from "@/tests-fixtures/schedule-services"',
            )
        : source;
    await writeFile(
      file,
      (locationOnly && name === "src/app/profile/coach/page.tsx"
        ? 'import { cookies } from "next/headers";\n' +
          fixtureSource
            .replaceAll(
              "process.env.NEXT_PUBLIC_GEOAPIFY_API_KEY",
              '(await cookies()).has("mov204-location-search") ? "fixture-geoapify-key-123" : undefined',
            )
            .replaceAll(
              "process.env.GEOAPIFY_API_KEY",
              '(await cookies()).has("mov204-server-location-search") ? process.env.GEOAPIFY_API_KEY : undefined',
            )
        : fixtureSource
      )
        .replaceAll(
          'from "@/server/coaches/public-url-service"',
          'from "@/tests-fixtures/schedule-services"',
        )
        .replaceAll(
          'from "@/server/connections/coach-athletes-service"',
          'from "@/tests-fixtures/customer-service"',
        ),
    );
  }
  await writeFile(
    path.join(checkout, "src/app/coach/calendar-actions.ts"),
    `"use server";import{loadCoachCalendar}from"@/tests-fixtures/schedule-services";export async function loadCoachCalendarAction(query:any){return loadCoachCalendar(query)}`,
  );
  await writeFile(
    path.join(checkout, "src/app/coach/availability-actions.ts"),
    `"use server";
      import { cookies } from "next/headers";
      import { loadAvailabilityEditor } from "@/tests-fixtures/schedule-services";
      import { parseAvailabilityCommand } from "@/availability/command";
      import { applyAvailabilityCommand } from "@/features/coaches/availability-editor-model";
      export async function loadAvailabilityEditorAction(from:string, through:string, scope:string) {
        const result = await loadAvailabilityEditor();
        return result.status === "ready" && result.data.scope !== scope
          ? { status:"denied", message:"Fixture scope changed." } : result;
      }
      export async function changeAvailabilityEditorAction(value:unknown, scope:string, preview:boolean) {
        const command = parseAvailabilityCommand(value), result = await loadAvailabilityEditor();
        if (result.status !== "ready") return result;
        if (result.data.scope !== scope) return {status:"denied",message:"Fixture scope changed."};
        if (!command || preview) return {status:"invalid",message:"Invalid fixture command."};
        const jar = await cookies();
        const retry = jar.get("mov501-availability-retry")?.value;
        if (retry) {
          if (retry !== JSON.stringify(command)) return {status:"invalid",message:"Retry changed the fixture command."};
          jar.delete("mov501-availability-retry");
          return {status:"ready",result:{outcome:"saved",revision:result.data.policy.revision,retainedSessions:[],closedRequestCount:0}};
        }
        const revision = result.data.policy.revision + 1;
        jar.set("mov496-availability", JSON.stringify(applyAvailabilityCommand(result.data.policy, command, revision)));
        if (jar.get("mov204-fault")?.value === "availability-save-unconfirmed") {
          jar.set("mov501-availability-retry", JSON.stringify(command));
          return {status:"unavailable",message:"Fixture save outcome could not be verified."};
        }
        const retainedSessions = command.kind !== "weekly" ? [{
          kind:"group", id:"50100000-0000-4000-8000-000000000001",
          startsAt:"2026-12-27T10:00:00Z", endsAt:"2026-12-27T11:00:00Z", venue:"Retained studio",
        }] : [];
        return { status:"ready", result:{outcome:"saved",revision,retainedSessions,closedRequestCount:retainedSessions.length} };
      }`,
  );
  const detailRoute = path.join(
    checkout,
    "src/app/coach/sessions/[bookingId]/page.tsx",
  );
  await writeFile(
    detailRoute,
    (await readFile(detailRoute, "utf8"))
      .replace(
        'from "@/server/authorization/service"',
        'from "@/tests-fixtures/schedule-auth"',
      )
      .replace(
        'from "@/server/notes/service"',
        'from "@/tests-fixtures/schedule-services"',
      ),
  );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/SUPABASE|DATABASE|MOVX|AUTH|NEXT_PUBLIC|DEV\d/.test(key),
    ),
  );
  env.NEXT_TELEMETRY_DISABLED = "1";
  if (locationOnly) env.GEOAPIFY_API_KEY = "fixture-server-geoapify-key-123";
  server = spawn(
    process.execPath,
    [
      path.join(root, "node_modules/next/dist/bin/next"),
      "dev",
      "--webpack",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    { cwd: checkout, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  for (const stream of [server.stdout, server.stderr])
    stream.on("data", (c) => {
      log += c;
    });
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null)
      throw Error(`Fixture server stopped: ${log.slice(-3000)}`);
    try {
      if (
        (
          await fetch(
            base +
              (marketingOnly
                ? "/coach/marketing"
                : completionOnly || locationOnly
                  ? "/profile/coach?setup=import"
                  : "/coach/session-types"),
            completionOnly || locationOnly
              ? {
                  headers: {
                    cookie: "mov204-actor=owner; mov204-fault=hidden-profile",
                  },
                }
              : undefined,
          )
        ).ok
      )
        break;
    } catch {}
    if (attempt === 119)
      throw Error(`Fixture server not ready: ${log.slice(-3000)}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (completionOnly) {
    const guide = await fetch(base + "/coach/get-started", {
      headers: { cookie: "mov204-actor=owner; mov204-fault=hidden-profile" },
    });
    assert.ok(guide.ok);
    await guide.text();
    const publicPage = await fetch(base + "/coaches/schedule-coach", {
      headers: { cookie: "mov204-booking-site-public=1" },
    });
    assert.ok(publicPage.ok);
    await publicPage.text();
  }
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  let rejectNextMap = false;
  await page.route("https://tiles.openfreemap.org/styles/liberty", (route) => {
    if (rejectNextMap) {
      rejectNextMap = false;
      return route.fulfill({ status: 503 });
    }
    return route.fulfill({
      json: {
        version: 8,
        sources: {},
        layers: [
          {
            id: "background",
            type: "background",
            paint: { "background-color": "#e8eee3" },
          },
        ],
      },
    });
  });
  if (locationOnly) {
    await page.route("https://api.geoapify.com/**", (route) => {
      const url = new URL(route.request().url());
      const query = url.searchParams.get("text");
      if (query === "Unavailable lookup") return route.fulfill({ status: 503 });
      return route.fulfill({
        json: { features: geoapifyFeatures[query] ?? [] },
      });
    });
  }
  page.setDefaultNavigationTimeout(60_000);
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (e) => errors.push(e.message));
  const id = "20400000-0000-4000-8000-000000000001";
  const type = {
    id,
    format: "private",
    name: "Layout fixture",
    description: "",
    color: "#123456",
    durationMinutes: 75,
    defaultLocationId: id,
    bookable: true,
    archived: false,
    revision: 0,
  };
  const client = {
    id,
    name: "Saved fixture client",
    email: null,
    linkedProfileId: null,
    revision: 0,
    createdAt: "2026-11-01T12:00:00Z",
    updatedAt: "2026-11-01T12:00:00Z",
  };
  let rosterMode = "off",
    catalogReads = 0,
    bookingSiteRequests = 0;
  const catalogCommands = [];
  const photoFixture = path.join(
    root,
    "public/images/default-event-cover.webp",
  );
  const appointmentPhotoWrites = [];
  const appointmentSlots = [];
  let verifyAppointmentPhotos = false;
  let rejectAppointmentGallery = true;
  let stagedAppointment;

  const usernameWrites = [];
  const publicUrlWrites = [];
  let accountUsername = null;
  let bannerSaves = 0;
  let portraitSaves = 0;
  let rejectNextBanner = false;
  const descriptionRequests = [];
  let descriptionDraftState = "ready";
  let finishDescriptionDraft;
  const websiteContent = {
    brandLabel: "",
    introduction: "",
  };
  const coverBytes = Buffer.from(coverPreviewUrl.split(",")[1], "base64");
  const replacementCover = await sharp({
    create: { width: 400, height: 150, channels: 3, background: "#7927b4" },
  })
    .png()
    .toBuffer();
  const replacementLogo = await sharp({
    create: { width: 80, height: 60, channels: 3, background: "#cefa51" },
  })
    .png()
    .toBuffer();
  let failCatalog = false,
    failOptions = false,
    emptyClients = false,
    moreClients = false,
    clientSave = "unavailable";
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (
      verifyAppointmentPhotos &&
      url.pathname.startsWith("/api/event-photos/")
    ) {
      assert.equal(url.searchParams.get("appointment"), "owned");
      assert.equal(url.pathname.split("/").at(-1), stagedAppointment?.id);
      if (url.searchParams.has("v"))
        return route.fulfill({ path: photoFixture });
      const slot = Number(url.searchParams.get("slot"));
      if (request.method() === "POST") {
        assert.equal(stagedAppointment.bookable, false);
        assert.equal(request.headers()["if-match"], '"0"');
        appointmentPhotoWrites.push(slot);
        if (slot === 1 && rejectAppointmentGallery) {
          rejectAppointmentGallery = false;
          return route.fulfill({
            status: 503,
            json: { status: "unavailable" },
          });
        }
        const imageQuery = new URLSearchParams({
          appointment: "owned",
          slot,
          v: "1",
        });
        appointmentSlots.push({
          slot,
          revision: 1,
          image: {
            url: `${url.pathname}?${imageQuery}`,
            width: 1200,
            height: 802,
          },
        });
      }
      return route.fulfill({
        json: {
          status: request.method() === "POST" ? "saved" : "ready",
          media: { editable: true, photos: appointmentSlots },
          cleanupPending: false,
        },
      });
    }
    if (url.pathname.startsWith("/api/auth/")) return route.continue();
    if (
      url.pathname === "/api/coach/external-clients" &&
      request.method() === "GET" &&
      rosterMode !== "off"
    )
      return route.fulfill({
        json:
          rosterMode === "unavailable"
            ? { status: "unavailable" }
            : url.searchParams.has("id")
              ? {
                  status: "ready",
                  detail: {
                    client,
                    invitation: null,
                    sessions: [],
                    nextOffset: null,
                  },
                }
              : {
                  status: "ready",
                  page: {
                    items: rosterMode === "empty" ? [] : [client],
                    next: null,
                  },
                },
      });

    if (
      url.pathname === "/api/coach/external-clients" &&
      request.method() === "POST"
    ) {
      const payload = request.postDataJSON();
      assert.equal(payload.action, "create");
      clientWrites.push(payload);
      return route.fulfill({
        json:
          clientSave === "ready"
            ? {
                status: "ready",
                client: {
                  ...client,
                  id: "20700000-0000-4000-8000-000000000001",
                  name: payload.name,
                  email: payload.email,
                },
              }
            : { status: "unavailable" },
      });
    }
    if (
      url.pathname === "/api/coach/session-types" &&
      request.method() === "POST"
    ) {
      const command = request.postDataJSON();
      catalogCommands.push(command);
      if (verifyAppointmentPhotos) {
        const { commandId, action, expectedRevision, ...type } = command;
        assert.equal(action, "save");
        if (!stagedAppointment) {
          assert.equal(expectedRevision, -1);
          assert.equal(type.bookable, false);
          assert.deepEqual(appointmentPhotoWrites, []);
          stagedAppointment = { ...type, archived: false, revision: 1 };
          return route.fulfill({
            json: { status: "saved", types: [stagedAppointment] },
          });
        }
        assert.equal(url.searchParams.get("publication"), "1");
        assert.equal(expectedRevision, 1);
        assert.equal(type.id, stagedAppointment.id);
        assert.notEqual(commandId, catalogCommands.at(-2).commandId);
        assert.equal(type.bookable, true);
        assert.deepEqual(appointmentPhotoWrites, [0, 1, 1]);
        assert.deepEqual(
          appointmentSlots.map(({ slot }) => slot),
          [0, 1],
        );
        return route.fulfill({
          json: {
            status: "saved",
            types: [{ ...type, archived: false, revision: 2 }],
            publishedListingHref: `/coaches/schedule-coach?session=${type.id}#private-schedule`,
          },
        });
      }
      if (
        (completionOnly && catalogCommands.length === 2) ||
        (privateCreationOnly && catalogCommands.length !== 2)
      ) {
        const { commandId, action, expectedRevision, ...type } = command;
        assert.match(commandId, /^[0-9a-f-]{36}$/);
        assert.equal(action, "save");
        assert.equal(expectedRevision, -1);
        return route.fulfill({
          json: {
            status: "saved",
            types: [{ ...type, archived: false, revision: 1 }],
            ...(privateCreationOnly
              ? {
                  publishedListingHref: `/coaches/schedule-coach?session=${type.id}#private-schedule`,
                }
              : {}),
          },
        });
      }
      return route.fulfill({ status: 503, json: { status: "unavailable" } });
    }
    if (
      (completionOnly || privateCreationOnly) &&
      url.pathname === "/api/coach/session-description" &&
      request.method() === "POST"
    ) {
      const { format, tone, length, notes } = request.postDataJSON();
      assert.deepEqual(
        { format, tone, length, notes },
        {
          format: "private",
          tone: "bold",
          length: "brief",
          notes: "Practice one-to-one drills.",
        },
      );
      return route.fulfill({
        json: {
          status: "ready",
          description:
            "Practice balanced movement with focused one-to-one drills.",
        },
      });
    }
    if (url.pathname === "/api/coach/booking-site-import") {
      bookingSiteRequests++;
      return route.continue();
    }
    if (
      guideOnly &&
      url.pathname === "/profile/coach" &&
      request.headers()["next-action"]
    )
      return route.continue();
    if (
      guideOnly &&
      url.pathname === "/api/coach/booking-site-import/description"
    ) {
      assert.equal(request.method(), "POST");
      const payload = request.postDataJSON();
      assert.deepEqual(Object.keys(payload).sort(), [
        "description",
        "name",
        "notes",
        "requestId",
      ]);
      assert.match(payload.requestId, /^[0-9a-f-]{36}$/);
      assert.equal(
        descriptionRequests.some(
          ({ requestId }) => requestId === payload.requestId,
        ),
        false,
      );
      descriptionRequests.push(payload);
      if (descriptionDraftState === "disabled")
        return route.fulfill({ status: 503, json: { status: "disabled" } });
      if (descriptionDraftState === "budget")
        return route.fulfill({ status: 429, json: { status: "budget" } });
      if (descriptionDraftState === "waiting")
        await new Promise((resolve) => {
          finishDescriptionDraft = resolve;
        });
      return route
        .fulfill({
          json: {
            status: "ready",
            description: "AI suggests a short description for this studio.",
          },
        })
        .catch(() => {});
    }
    if (guideOnly && url.pathname === "/api/account") {
      if (request.method() === "POST") {
        const command = request.postDataJSON();
        usernameWrites.push(command);
        assert.equal(command.section, "login-security");
        assert.equal(
          command.revision,
          command.username === "new_schedule_coach" ? 4 : 3,
        );
        if (command.username === "taken_link")
          return route.fulfill({
            status: 409,
            json: { status: "username-taken" },
          });
        accountUsername = command.username;
        await page.context().addCookies([
          {
            name: "mov204-import-username",
            value: accountUsername,
            url: base,
          },
        ]);
      }
      return route.fulfill({
        json: {
          status: "ready",
          details: {
            displayName: "Schedule Coach",
            username: accountUsername,
            revision:
              accountUsername === "new_schedule_coach"
                ? 5
                : accountUsername
                  ? 4
                  : 3,
            legalName: null,
            preferredFirstName: null,
            birthdate: null,
            gender: null,
          },
        },
      });
    }
    if (
      guideOnly &&
      url.pathname === "/api/coach/public-url" &&
      request.method() === "POST"
    ) {
      const command = request.postDataJSON();
      publicUrlWrites.push(command);
      assert.deepEqual(command, {
        username: "new_schedule_coach",
        expectedRevision: 5,
        consent: true,
      });
      return route.fulfill({
        json: {
          status: "ready",
          schemaVersion: 1,
          revision: 5,
          username: command.username,
          confirmed: true,
        },
      });
    }
    if (guideOnly && url.pathname === "/api/coach/website") {
      return route.fulfill({
        json: {
          status: "ready",
          website: {
            schemaVersion: 1,
            revision: 3,
            content: websiteContent,
            banner: null,
          },
        },
      });
    }
    if (
      guideOnly &&
      url.pathname === "/api/coach/website/banner" &&
      request.method() === "POST"
    ) {
      assert.equal(request.headers()["if-match"], '"3"');
      assert.match(
        request.headers()["x-booking-site-scope"],
        /:profile-id:run-id:member$/,
      );
      if (rejectNextBanner) {
        rejectNextBanner = false;
        return route.fulfill({ status: 503, json: { status: "unavailable" } });
      }
      if (request.headers()["content-type"] === "image/png")
        assert.deepEqual(request.postDataBuffer(), replacementCover);
      else assert.deepEqual(request.postDataBuffer(), coverBytes);
      bannerSaves++;
      return route.fulfill({
        json: {
          status: "saved",
          website: {
            schemaVersion: 1,
            revision: 4,
            content: websiteContent,
            banner: {
              card: {
                url: "/api/coach/website/banner/card?v=4",
                width: 800,
                height: 300,
              },
              hero: {
                url: "/api/coach/website/banner/hero?v=4",
                width: 1600,
                height: 600,
              },
            },
          },
        },
      });
    }
    if (
      guideOnly &&
      url.pathname === "/api/coach/portrait" &&
      request.method() === "POST"
    ) {
      assert.match(
        request.headers()["x-booking-site-scope"],
        /:profile-id:run-id:member$/,
      );
      const prepared = await sharp(request.postDataBuffer()).metadata();
      assert.equal(prepared.width, 512);
      assert.equal(prepared.height, 512);
      portraitSaves++;
      await page
        .context()
        .addCookies([
          { name: "mov204-booking-site-logo", value: "1", url: base },
        ]);
      return route.fulfill({
        json: { status: "saved", imageUrl: "/images/coaches/daniel-park.webp" },
      });
    }
    if (guideOnly && url.pathname === "/api/coach/website/banner/hero") {
      return route.fulfill({ body: coverBytes, contentType: "image/webp" });
    }
    if (request.method() !== "GET") {
      writes.push(url.pathname);
      return route.fulfill({ status: 503, json: { status: "unavailable" } });
    }
    if (url.pathname === "/api/coach/session-types") {
      catalogReads++;
      return route.fulfill({
        json: failCatalog
          ? { status: "unavailable" }
          : {
              status: "ready",
              types: [type],
              locations: [{ id, name: "Fixture studio" }],
              privateSettingsEnabled: true,
            },
      });
    }
    if (url.pathname === "/api/session-bookings") {
      if (!url.searchParams.has("options"))
        return route.fulfill({ status: 503, json: { status: "unavailable" } });
      return route.fulfill({
        json: failOptions
          ? { status: "unavailable" }
          : {
              status: "ready",
              types: [type],
              locations: [{ id, name: "Fixture studio" }],
              athletes: { items: [], nextCursor: null },
              externalClients: {
                items: emptyClients ? [] : [client],
                next: moreClients ? "fixture-more" : null,
              },
            },
      });
    }
    if (url.pathname === "/api/notifications")
      return route.fulfill({
        json: { status: "ready", items: [], unreadCount: 0, nextCursor: null },
      });
    if (url.pathname === "/api/messages")
      return route.fulfill({ json: { status: "ready", unreadCount: 0 } });
    return route.fulfill({ status: 503, json: { status: "unavailable" } });
  });
  const nav = () =>
    page.getByRole("navigation", { name: /^(Schedule|Appointment) sections$/ });
  const open = (href) =>
    page.goto(base + href, {
      waitUntil:
        completionOnly || locationOnly || privateCreationOnly || marketingOnly
          ? "domcontentloaded"
          : "networkidle",
    });
  const cookie = async (actor = "owner", fault = "none") =>
    page.context().addCookies([
      { name: "mov204-actor", value: actor, url: base },
      { name: "mov204-fault", value: fault, url: base },
    ]);
  const refresh = () =>
    page
      .getByRole("button", { name: "Refresh fixture account", exact: true })
      .click();
  if (privateCreationOnly) {
    const creationHref = "/coach/session-types?create=private";
    const catalogHref = "/coach/session-types";
    for (const width of [1440, 375, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await cookie("owner", "hidden-profile");
      await open("/coach/get-started");
      const chooser = page.locator(".coach-guide-steps summary");
      await chooser.press("Enter");
      const choices = page.locator(
        ".coach-guide-steps .booking-site-session-choices",
      );
      const entry = choices.getByRole("link", { name: /^Appointment\b/ });
      await expect(entry).toHaveAttribute("href", creationHref);
      await expect(
        choices.getByRole("link", { name: /^Class\b/ }),
      ).toHaveAttribute("href", "/coach/events/new?kind=class");
      await expect(
        choices.getByRole("link", { name: /^Event\b/ }),
      ).toHaveAttribute("href", "/coach/events/new?kind=event");
      failCatalog = width === 375;
      if (failCatalog) await open(creationHref);
      else await entry.press("Enter");
      await expect(page).toHaveURL(base + creationHref, { timeout: 60000 });
      await expect(
        page.getByRole("heading", { name: "Create an appointment" }),
      ).toBeVisible();
      await expect(
        page.locator(
          ".authenticated-sidebar, .authenticated-topbar, .authenticated-mobile-nav, .session-type-list",
        ),
      ).toHaveCount(0);
      assert.ok(
        await page
          .locator(".coach-creation-content")
          .evaluate(
            (main) =>
              Math.abs(main.getBoundingClientRect().width - innerWidth) <= 2,
          ),
      );
      if (failCatalog) {
        await expect(
          page.getByText("Session types could not be loaded. Try again."),
        ).toBeVisible({ timeout: 45_000 });
        failCatalog = false;
        await page
          .getByRole("button", { name: "Try again", exact: true })
          .press("Enter");
      }
      const formats = page.getByRole("navigation", { name: "Session format" });
      await expect(
        formats.getByText("Appointment", { exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(
        formats.getByRole("link", { name: "Class", exact: true }),
      ).toHaveAttribute("href", "/coach/events/new?kind=class");
      await expect(
        formats.getByRole("link", { name: "Event", exact: true }),
      ).toHaveAttribute("href", "/coach/events/new?kind=event");
      const name = page.getByRole("textbox", { name: "Name", exact: true });
      await expect(name).toHaveValue("");
      const commandCount = catalogCommands.length;
      const save = page.getByRole("button", {
        name: "Save appointment",
        exact: true,
      });
      await save.press("Enter");
      await expect(name).toBeFocused();
      assert.equal(catalogCommands.length, commandCount);
      await name.fill("Fixture one-to-one");
      await expect(
        page.getByRole("textbox", { name: "Type", exact: true }),
      ).toHaveValue("Personal Training");
      const durationField = page.getByRole("combobox", {
        name: "Duration",
        exact: true,
      });
      await expect(durationField).toHaveValue("60");
      await page.getByLabel("Default venue", { exact: true }).selectOption(id);
      const timing = page.getByRole("button", { name: /^Date and time/ });
      const sections = page.getByRole("region", {
        name: "Appointment settings",
      });
      await expect(
        sections.getByText("Service provider", { exact: true }),
      ).toBeVisible();
      await expect(
        sections.getByText("Schedule Coach", { exact: true }),
      ).toBeVisible();
      const sectionRows = sections.getByRole("button");
      await expect(sectionRows).toHaveCount(2);
      await expect(timing).toHaveCount(0);
      await expect(
        sections.getByRole("button", { name: /^Capacity/ }),
      ).toHaveCount(0);
      assert.equal(
        await sectionRows.evaluateAll((rows) => {
          const [first, ...others] = rows.map((row) =>
            row.getBoundingClientRect(),
          );
          return others.every(
            (row) =>
              Math.abs(row.left - first.left) < 1 &&
              Math.abs(row.right - first.right) < 1,
          );
        }),
        true,
      );
      const availability = sections.getByRole("button", {
        name: /^Availability/,
      });
      if (width === 375) await cookie("owner", "availability-unavailable");
      await availability.press("Enter");
      const availabilityDrawer = page.getByRole("dialog", {
        name: "Availability",
        exact: true,
      });
      if (width === 375) {
        await expect(availabilityDrawer.getByRole("alert")).toHaveText(
          "Fixture availability could not be loaded.",
        );
        await cookie("owner", "hidden-profile");
        await availabilityDrawer
          .getByRole("button", { name: "Try again" })
          .press("Enter");
      }
      const tabs = availabilityDrawer.getByRole("tablist", {
        name: "Availability sections",
      });
      const scheduleTab = tabs.getByRole("tab", {
        name: "Schedule",
        exact: true,
      });
      const overridesTab = tabs.getByRole("tab", {
        name: "Date overrides",
        exact: true,
      });
      const overridesPanel = availabilityDrawer.getByRole("tabpanel", {
        name: "Date overrides",
        exact: true,
      });
      const addOverride = overridesPanel.getByRole("button", {
        name: "Add exception",
        exact: true,
      });
      const draftList = overridesPanel.getByRole("list", {
        name: "Overrides to save",
      });
      await expect(scheduleTab).toHaveAttribute("aria-selected", "true", {
        timeout: 45_000,
      });
      await expect(overridesTab).toHaveAttribute("tabindex", "-1");
      await expect(
        availabilityDrawer.getByRole("tabpanel", { name: "Schedule" }),
      ).toBeVisible();
      await expect(overridesPanel).toBeHidden();
      const saveAvailability = availabilityDrawer.getByRole("button", {
        name: "Save",
        exact: true,
      });
      const saveSummary = availabilityDrawer.getByLabel(
        "Availability save summary",
        { exact: true },
      );
      await expect(saveAvailability).toBeVisible();
      await availabilityDrawer.evaluate((drawer) =>
        Promise.all(
          drawer.getAnimations().map((animation) => animation.finished),
        ),
      );
      const savePosition = await saveAvailability.boundingBox();
      assert.ok(savePosition && savePosition.y + savePosition.height <= 900);
      const assertSavePosition = async (expected = savePosition) => {
        const bounds = await saveAvailability.boundingBox();
        assert.ok(
          bounds &&
            Math.abs(bounds.x - expected.x) <= 1 &&
            Math.abs(bounds.y - expected.y) <= 1,
          `Save moved from ${JSON.stringify(expected)} to ${JSON.stringify(bounds)}`,
        );
      };
      await expect(saveSummary).toContainText("No date overrides to save");
      await overridesTab.click();
      await assertSavePosition();
      await scheduleTab.click();
      await assertSavePosition();
      if (width === 375) {
        await page.setViewportSize({ width, height: 600 });
        const shortPosition = await saveAvailability.boundingBox();
        assert.ok(
          shortPosition && shortPosition.y + shortPosition.height <= 600,
        );
        const panel = availabilityDrawer.locator(".availability-fields");
        assert.ok(
          await panel.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
            return element.scrollTop > 0;
          }),
          "Schedule content scrolls independently on a short screen",
        );
        await assertSavePosition(shortPosition);
        await overridesTab.click();
        await assertSavePosition(shortPosition);
        await page.setViewportSize({ width, height: 900 });
        await scheduleTab.click();
        await assertSavePosition();
      }
      const monday = availabilityDrawer.getByRole("switch", {
        name: "Monday available",
      });
      const overrideDialog = page.getByRole("dialog", {
        name: "Add availability override",
        exact: true,
      });
      if (width === 1440) {
        await monday.press("Space");
        await expect(monday).toBeChecked();
        await scheduleTab.press("End");
        await expect(overridesTab).toBeFocused();
        await expect(overridesTab).toHaveAttribute("aria-selected", "true");
        await overridesTab.press("Tab");
        await expect(overridesPanel).toBeFocused();
        await expect(
          overridesPanel.getByText("No exceptions added yet."),
        ).toBeVisible();
        await addOverride.press("Enter");
        await overrideDialog.locator('[aria-current="date"]').click();
        await overrideDialog
          .getByRole("button", { name: "Add", exact: true })
          .press("Enter");
        await expect(draftList.getByRole("listitem")).toHaveCount(1);
        await expect(draftList.getByText("All day unavailable")).toBeVisible();
        const stagedDay = await draftList.locator("strong").textContent();
        await expect(saveSummary).toContainText("1 date override to save");
        await expect(saveSummary).toContainText(stagedDay);
        await expect(saveSummary).toContainText("All day unavailable");
        await assertSavePosition();
        await overridesTab.press("Home");
        await expect(scheduleTab).toBeFocused();
        await expect(monday).toBeChecked();
        await expect(saveSummary).toContainText(stagedDay);
        await expect(saveSummary).toContainText("per week");
        await assertSavePosition();
        await scheduleTab.press("ArrowRight");
        await expect(draftList.getByRole("listitem")).toHaveCount(1);
        await overridesTab.press("ArrowLeft");
        await expect(scheduleTab).toBeFocused();
        await expect(
          availabilityDrawer.getByText("Unsaved schedule and date overrides"),
        ).toBeVisible();
        page.once("dialog", (dialog) => dialog.dismiss());
        await page.keyboard.press("Escape");
        await expect(availabilityDrawer).toBeVisible();
        await cookie("owner", "availability-save-unconfirmed");
        await saveAvailability.press("Enter");
        await expect(availabilityDrawer.getByRole("alert")).toHaveText(
          "Fixture save outcome could not be verified.",
        );
        await expect(monday).toBeChecked();
        await expect(availabilityDrawer).toBeVisible();
        await cookie("owner", "hidden-profile");
        const retry = (await page.context().cookies(base)).find(
          ({ name }) => name === "mov501-availability-retry",
        );
        assert.ok(retry);
        const operation = JSON.parse(decodeURIComponent(retry.value));
        assert.equal(operation.kind, "combined");
        assert.equal(operation.dates.length, 1);
        await availabilityDrawer
          .getByRole("button", { name: "Retry same save" })
          .press("Enter");
        await expect(availabilityDrawer).toHaveCount(0);
        await expect(availability).toBeFocused();
        await expect(sections.getByRole("status")).toHaveText(
          "Availability saved.",
        );
        await expect(name).toHaveValue("Fixture one-to-one");
        await availability.press("Enter");
      }
      await expect(monday).toBeChecked();
      await overridesTab.click();
      await expect(
        availabilityDrawer.getByRole("heading", { name: "Saved exceptions" }),
      ).toHaveCount(0);
      await expect(
        overridesPanel.getByText("No exceptions added yet."),
      ).toBeVisible();
      await expect(addOverride).toBeVisible();
      if (width === 375) {
        await scheduleTab.click();
        const tuesday = availabilityDrawer.getByRole("switch", {
          name: "Tuesday available",
        });
        await tuesday.press("Space");
        await overridesTab.click();
        await addOverride.press("Enter");
        await expect(overrideDialog).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(overrideDialog).toHaveCount(0);
        await expect(addOverride).toBeFocused();
        const stageTomorrow = async (withNextDay = false) => {
          await addOverride.press("Enter");
          const today = overrideDialog.locator('[aria-current="date"]');
          await today.focus();
          await today.press("ArrowRight");
          await page.keyboard.press("Enter");
          if (withNextDay) {
            await page.keyboard.press("ArrowRight");
            await page.keyboard.press("Enter");
          }
          await overrideDialog
            .getByRole("button", { name: "Add", exact: true })
            .press("Enter");
          await expect(overrideDialog).toHaveCount(0);
        };
        await stageTomorrow();
        await expect(draftList.getByRole("listitem")).toHaveCount(1);
        await draftList
          .getByRole("button", { name: /^Remove override/ })
          .press("Enter");
        await expect(addOverride).toBeFocused();
        await expect(
          overridesPanel.getByText("No exceptions added yet."),
        ).toBeVisible();
        await expect(saveSummary).toContainText("No date overrides to save");
        await assertSavePosition();
        await stageTomorrow(true);
        await expect(draftList.getByRole("listitem")).toHaveCount(1);
        const stagedRange = await draftList.locator("strong").textContent();
        await expect(saveSummary).toContainText("2 date overrides to save");
        await expect(saveSummary).toContainText(stagedRange);
        await assertSavePosition();
        await expect(addOverride).toBeFocused();
        await overridesTab.press("ArrowLeft");
        await expect(scheduleTab).toBeFocused();
        await expect(saveSummary).toContainText(stagedRange);
        await assertSavePosition();
        await scheduleTab.press("ArrowRight");
        await availabilityDrawer.screenshot({
          path: path.join(output, "availability-overrides-tabs-mobile.png"),
        });
        await expect(overridesTab).toBeFocused();
        await expect(
          availabilityDrawer.getByText("Unsaved schedule and date overrides"),
        ).toBeVisible();
        await saveAvailability.press("Enter");
        await expect(availabilityDrawer).toHaveCount(0);
        await expect(availability).toBeFocused();
        await expect(sections.getByRole("status")).toHaveText(
          "Availability saved.",
        );
        await expect(
          sections.getByText("1 pending request", { exact: true }),
        ).toBeVisible();
        await expect(
          sections.getByText("Group session · Retained studio"),
        ).toBeVisible();
        await expect(
          sections.getByRole("link", { name: /group session in a new tab/ }),
        ).toHaveAttribute(
          "href",
          "/coach/events/50100000-0000-4000-8000-000000000001",
        );
        await expect(name).toHaveValue("Fixture one-to-one");
        await availability.press("Enter");
        await expect(tuesday).toBeChecked();
        await overridesTab.click();
        const policyCookie = (await page.context().cookies(base)).find(
          ({ name }) => name === "mov496-availability",
        );
        assert.ok(policyCookie);
        assert.equal(
          JSON.parse(decodeURIComponent(policyCookie.value)).dates.length,
          3,
        );
      }
      await expect(
        availabilityDrawer.getByRole("button", { name: "Next override month" }),
      ).toHaveCount(0);
      await expect(overridesTab).toHaveAttribute("aria-selected", "true");
      assert.equal(page.url(), base + creationHref);
      assert.ok(
        await availabilityDrawer.evaluate(
          (drawer) => drawer.scrollWidth <= drawer.clientWidth + 1,
        ),
      );
      await page.keyboard.press("Escape");
      await expect(availabilityDrawer).toHaveCount(0);
      await expect(availability).toBeFocused();
      await expect(name).toHaveValue("Fixture one-to-one");
      if (width === 320) await durationField.selectOption("75");
      const duration = width === 320 ? 75 : 60;
      const pricing = page.getByRole("button", { name: /^Rates/ });
      await pricing.press("Enter");
      const priceDrawer = page.getByRole("dialog", { name: "Rates" });
      await priceDrawer.getByRole("radio", { name: /^Paid/ }).press("Space");
      await priceDrawer
        .getByLabel("Price per appointment (€)", { exact: true })
        .fill("47.50");
      await priceDrawer
        .getByRole("button", { name: "Save", exact: true })
        .press("Enter");
      await expect(pricing).toBeFocused();
      assert.equal(catalogCommands.length, commandCount);
      await page
        .locator("summary")
        .filter({ has: page.getByText("Description", { exact: true }) })
        .press("Enter");
      const description = page.getByRole("textbox", {
        name: "Description",
        exact: true,
      });
      await description.fill("Bring gloves.");
      if (width === 1440) {
        await page
          .getByRole("button", { name: "Write with AI" })
          .press("Enter");
        const composer = page.getByRole("dialog", { name: "Write with AI" });
        await expect(
          composer.getByRole("radio", { name: "Casual" }),
        ).toBeChecked();
        await expect(
          composer.getByRole("radio", { name: "Standard" }),
        ).toBeChecked();
        await expect(
          composer.getByRole("button", { name: "Generate draft" }),
        ).toBeDisabled();
        await composer.getByRole("radio", { name: "Bold" }).press("Space");
        await composer.getByRole("radio", { name: "Brief" }).press("Space");
        await composer
          .getByLabel("Tell us about your experience")
          .fill("Practice one-to-one drills.");
        await composer.getByRole("button", { name: "Generate draft" }).click();
        await composer.getByRole("button", { name: "Use draft" }).click();
        await expect(description).toHaveValue(
          "Practice balanced movement with focused one-to-one drills.",
        );
        await page.getByRole("button", { name: "Undo AI draft" }).click();
        await expect(description).toHaveValue("Bring gloves.");
      }
      if (width < 760) {
        await page
          .getByRole("button", { name: "Booking preview", exact: true })
          .press("Enter");
        await expect(name).toBeHidden();
      }
      const preview = page.getByRole("complementary", {
        name: "Booking page preview",
      });
      await expect(
        preview.getByRole("heading", { name: "Fixture one-to-one" }),
      ).toBeVisible();
      const previewCover = preview.locator(".session-creation-preview-photo");
      const previewImage = previewCover.locator("img");
      await expect(previewImage).toBeVisible();
      await expect(previewImage).toHaveAttribute(
        "src",
        "/images/default-appointment-sky.webp",
      );
      await expect(previewImage).toHaveJSProperty("naturalWidth", 1200);
      await expect(
        previewCover.getByText("Lets move together", { exact: true }),
      ).toBeVisible();
      await expect(
        preview.getByText("Fixture studio", { exact: true }),
      ).toBeVisible();
      await expect(
        preview.getByText(`${duration} min`, { exact: false }),
      ).toBeVisible();
      await expect(
        preview.getByText(/bookings total|No total limit/),
      ).toHaveCount(0);
      await expect(preview.getByText("€47.50 per session")).toBeVisible();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await preview.screenshot({
        path: path.join(output, `preview-${width}.png`),
      });
      if (width < 760) {
        await page
          .getByRole("button", { name: "Edit session", exact: true })
          .press("Enter");
        await expect(name).toHaveValue("Fixture one-to-one");
        await expect(description).toHaveValue("Bring gloves.");
      }
      await page.screenshot({
        path: path.join(output, `edit-${width}.png`),
        fullPage: true,
      });
      if (width === 1440 || width === 375) {
        await page.evaluate((clipboardFails) => {
          window.openedShareUrls = [];
          window.copiedListingUrl = null;
          window.open = (url) => {
            window.openedShareUrls.push(url);
            return null;
          };
          Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: {
              writeText: async (url) => {
                if (clipboardFails)
                  throw new DOMException("Clipboard denied", "NotAllowedError");
                window.copiedListingUrl = url;
              },
            },
          });
        }, width === 375);
        await save.press("Enter");
      }
      if (width === 375) {
        const retry = page.getByRole("button", {
          name: "Retry the same save",
          exact: true,
        });
        await expect(retry).toBeEnabled();
        await expect(
          page.getByRole("dialog", { name: "Your appointment is live!" }),
        ).toHaveCount(0);
        await expect(save).toBeDisabled();
        await retry.press("Enter");
        const recurring = catalogCommands.at(-1);
        assert.deepEqual(recurring, catalogCommands.at(-2));
        assert.equal(recurring.durationMinutes, 60);
        assert.equal(recurring.defaultLocationId, id);
        assert.deepEqual(recurring.privateSettings, {
          startsAt: null,
          priceMode: "paid",
          amountCents: 4750,
          totalCapacity: null,
        });
      }
      if (width === 1440 || width === 375) {
        const live = page.getByRole("dialog", {
          name: "Your appointment is live!",
        });
        await expect(
          live.getByRole("heading", { name: "Fixture one-to-one" }),
        ).toBeVisible();
        await expect(
          live.getByRole("heading", { name: "Fixture one-to-one" }),
        ).toHaveCSS("text-align", "center");
        const cover = live.locator(".listing-published-cover img");
        await expect(cover).toHaveAttribute(
          "src",
          "/images/default-appointment-sky.webp",
        );
        await expect(cover).toHaveJSProperty("naturalWidth", 1200);
        await expect(
          live.getByText("Lets move together", { exact: true }),
        ).toBeVisible();
        await expect(
          live.getByText("€47.50 per session · Everyone", { exact: true }),
        ).toBeVisible();
        const row = live.getByRole("group", { name: "Share listing" });
        const assertActionRow = async () => {
          const actions = row.locator("button, a");
          await expect(actions).toHaveCount(5);
          const layout = await actions.evaluateAll((elements) => ({
            boxes: elements.map((element) =>
              element.getBoundingClientRect().toJSON(),
            ),
            row: elements[0].parentElement.getBoundingClientRect().toJSON(),
          }));
          assert.ok(
            layout.boxes.every(
              (box) =>
                box.width >= 44 &&
                box.height >= 44 &&
                Math.abs(box.top - layout.boxes[0].top) < 1 &&
                box.left >= layout.row.left - 1 &&
                box.right <= layout.row.right + 1,
            ),
            `Share row fits the dialog: ${JSON.stringify(layout)}`,
          );
        };
        await assertActionRow();
        for (const name of ["LinkedIn", "Facebook", "Instagram"]) {
          const social = row.getByRole("button", { name, exact: true });
          await expect(social).toHaveText("");
          await expect(social.locator("svg")).toHaveCount(1);
        }
        if (width === 375) {
          await expect(
            row.getByText("Copy link", { exact: true }),
          ).toBeVisible();
          await expect(
            row.getByText("View listing", { exact: true }),
          ).toBeVisible();
          await page.setViewportSize({ width: 320, height: 900 });
          await assertActionRow();
          await expect(
            row.getByRole("button", { name: "Copy link" }),
          ).toBeVisible();
          await expect(
            row.getByRole("link", { name: "View listing" }),
          ).toBeVisible();
          await page.setViewportSize({ width, height: 900 });
          await expect(
            row.getByText("View listing", { exact: true }),
          ).toBeVisible();
        }
        await page.screenshot({
          path: path.join(output, `published-${width}.png`),
        });
        assert.ok(
          await live.evaluate((dialog) => {
            const box = dialog.getBoundingClientRect();
            return (
              box.left >= 0 &&
              box.right <= innerWidth &&
              dialog.scrollWidth <= dialog.clientWidth
            );
          }),
        );
        const listingHref = `/coaches/schedule-coach?session=${catalogCommands.at(-1).id}#private-schedule`;
        const listingUrl = new URL(listingHref, base).href;
        const listing = live.getByRole("link", { name: "View listing" });
        await expect(listing).toHaveAttribute("href", listingHref);
        await expect(
          live.getByRole("button", { name: "Close dialog" }),
        ).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await expect(listing).toBeFocused();
        await live.getByRole("button", { name: "LinkedIn" }).click();
        await live.getByRole("button", { name: "Facebook" }).click();
        const destinations = await page.evaluate(() => window.openedShareUrls);
        assert.deepEqual(
          destinations.map((destination) => {
            const url = new URL(destination);
            return [
              url.origin,
              url.searchParams.get("url") ?? url.searchParams.get("u"),
            ];
          }),
          [
            ["https://www.linkedin.com", listingUrl],
            ["https://www.facebook.com", listingUrl],
          ],
        );
        await live.getByRole("button", { name: "Copy link" }).click();
        if (width === 375)
          await expect(
            live.getByRole("textbox", { name: "Listing link" }),
          ).toHaveValue(listingUrl);
        else {
          await expect(live.getByRole("status")).toHaveText("Link copied.");
          assert.equal(
            await page.evaluate(() => window.copiedListingUrl),
            listingUrl,
          );
        }
        await live.getByRole("button", { name: "Instagram" }).click();
        await expect(live.getByText(/Link sticker/)).toBeVisible();
        await expect(
          live.getByRole("link", { name: "Open Instagram" }),
        ).toHaveAttribute("href", "https://www.instagram.com/");
        await page.keyboard.press("Escape");
        await expect(live).toHaveCount(0);
        await expect(
          page.locator(".session-types-page [role=status]", {
            hasText: "Saved.",
          }),
        ).toBeFocused();
        await expect(
          page.getByRole("region", { name: "Saved appointment" }),
        ).toBeVisible();
        await page.reload();
        await expect(
          page.getByRole("dialog", { name: "Your appointment is live!" }),
        ).toHaveCount(0);
        await expect(
          page.getByRole("textbox", { name: "Name", exact: true }),
        ).toHaveValue("");
        record(
          `${width}px publication dialog preserves the exact listing, share destinations, clipboard, Instagram help and keyboard return`,
        );
      }
      const returnLink =
        width === 320 ? "Discard changes" : "Back to Session types";
      await page.getByRole("link", { name: returnLink }).press("Enter");
      await expect(page).toHaveURL(base + catalogHref);
      await expect(nav()).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Layout fixture" }),
      ).toBeVisible();
      record(
        `${width}px Appointment opens from Get Started with editable fields, live preview and a return to the ordinary catalog`,
      );
      const workspaceNavigation = page.getByRole("navigation", {
        name: width > 760 ? "Main navigation" : "Mobile navigation",
        exact: true,
      });
      const appointments = workspaceNavigation.getByRole("link", {
        name: "Appointments",
        exact: true,
      });
      await appointments.press("Enter");
      await expect(page).toHaveURL(base + catalogHref);
      await expect(appointments).toHaveAttribute("aria-current", "page");
      await expect(
        nav().getByRole("link", { name: "Appointment types", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      const create = page.locator(".appointment-types-heading summary");
      await create.press("Enter");
      await expect(
        page.getByRole("link", { name: /^Appointment type Offer/ }),
      ).toHaveAttribute("href", creationHref);
      await expect(
        page.getByRole("link", { name: /^Book a client Schedule/ }),
      ).toHaveAttribute("href", "/coach/bookings/new");
      await page.keyboard.press("Escape");
      const fixtureCard = page.locator(".session-type-card", {
        has: page.getByRole("heading", { name: "Layout fixture" }),
      });
      if (width !== 320) {
        await fixtureCard
          .getByRole("button", { name: "Edit", exact: true })
          .press("Enter");
        await page
          .getByRole("combobox", { name: "Duration", exact: true })
          .selectOption("60");
        await page
          .getByRole("combobox", { name: "Default venue", exact: true })
          .selectOption(id);
        await timing.press("Enter");
        const timingDrawer = page.getByRole("dialog", {
          name: "Date and time",
        });
        await expect(
          timingDrawer.getByRole("radio", { name: /^Recurring/ }),
        ).toBeChecked();
        await timingDrawer.evaluate((drawer) =>
          Promise.all(
            drawer.getAnimations().map((animation) => animation.finished),
          ),
        );
        assert.ok(
          await timingDrawer.evaluate((drawer) => {
            const bounds = drawer.getBoundingClientRect();
            return Math.abs(bounds.right - innerWidth) <= 2 && bounds.left >= 0;
          }),
        );
        const sessionDate = new Date(Date.now() + 7 * 86400000)
          .toISOString()
          .slice(0, 10);
        const startDate = timingDrawer.getByLabel("Starts at date", {
          exact: true,
        });
        const endDate = timingDrawer.getByLabel("Ends at date", {
          exact: true,
        });
        const startTime = timingDrawer.getByLabel("Starts at time", {
          exact: true,
        });
        const endTime = timingDrawer.getByLabel("Ends at time", {
          exact: true,
        });
        if (width === 1440) {
          await timingDrawer
            .getByRole("radio", { name: /^Specific date/ })
            .press("Space");
          for (const time of [startTime, endTime]) {
            await expect(time.locator('option:not([value=""])')).toHaveCount(
              96,
            );
            await expect(time.locator('option[value="20:16"]')).toHaveCount(0);
          }
          assert.ok(
            await startTime.evaluate((input) => input.validity.valueMissing),
          );
          await startDate.fill(sessionDate);
          await timingDrawer
            .getByRole("button", { name: "Save", exact: true })
            .click();
          await expect(timingDrawer).toBeVisible();
          await startTime.selectOption("20:15");
          await expect(endDate).toHaveValue(sessionDate);
          await expect(endTime).toHaveValue("21:15");
          await endTime.selectOption("20:00");
          await timingDrawer
            .getByRole("button", { name: "Save", exact: true })
            .press("Enter");
          await expect(timingDrawer.getByRole("alert")).toHaveText(
            "Choose an end after the start on a 15-minute interval.",
          );
          const nextDate = new Date(Date.now() + 8 * 86400000)
            .toISOString()
            .slice(0, 10);
          await startTime.selectOption("23:15");
          await expect(endDate).toHaveValue(sessionDate);
          await expect(endTime).toHaveValue("");
          await endDate.fill(nextDate);
          await endTime.selectOption("00:30");
          await timingDrawer
            .getByRole("button", { name: "Save", exact: true })
            .press("Enter");
          await expect(timingDrawer.getByRole("alert")).toHaveText(
            "Choose a session that ends on the same day at a valid Berlin time.",
          );
          await timingDrawer
            .getByRole("radio", { name: /^Recurring/ })
            .press("Space");
        }
        if (width === 375) {
          await timingDrawer
            .getByRole("radio", { name: /^Specific date/ })
            .press("Space");
          await startDate.fill(sessionDate);
          await startTime.selectOption("20:30");
          await expect(endTime).toHaveValue("21:30");
          await endTime.selectOption("22:15");
          const venue = timingDrawer.getByLabel("Venue for this time slot", {
            exact: true,
          });
          await endTime.press("Tab");
          await expect(venue).toBeFocused();
          await expect(venue).toHaveValue(id);
          await timingDrawer.screenshot({
            path: path.join(output, "timing-375.png"),
          });
        }
        await timingDrawer
          .getByRole("button", { name: "Save", exact: true })
          .press("Enter");
        const duration = width === 375 ? 105 : 60;
        await expect(timing).toContainText(`${duration} min`);
        await expect(timing).toBeFocused();
        if (width === 375) {
          await timing.press("Enter");
          await expect(startDate).toHaveValue(sessionDate);
          await expect(startTime).toHaveValue("20:30");
          await expect(endDate).toHaveValue(sessionDate);
          await expect(endTime).toHaveValue("22:15");
          await endTime.selectOption("22:00");
          await timingDrawer
            .getByRole("button", { name: "Cancel", exact: true })
            .press("Enter");
          await timing.press("Enter");
          await expect(endTime).toHaveValue("22:15");
          await page.keyboard.press("Escape");
        }
        const capacity = page.getByRole("button", { name: /^Capacity/ });
        await capacity.press("Enter");
        const capacityDrawer = page.getByRole("dialog", { name: "Capacity" });
        await expect(
          capacityDrawer.getByRole("radio", { name: /^No limit/ }),
        ).toBeChecked();
        await capacityDrawer
          .getByRole("radio", { name: /^Set a limit/ })
          .press("Space");
        await capacityDrawer
          .getByLabel("Maximum bookings", { exact: true })
          .fill("0");
        await capacityDrawer
          .getByRole("button", { name: "Save", exact: true })
          .click();
        await expect(capacityDrawer).toBeVisible();
        await capacityDrawer
          .getByLabel("Maximum bookings", { exact: true })
          .fill("8");
        await capacityDrawer
          .getByRole("button", { name: "Save", exact: true })
          .press("Enter");
        await expect(capacity).toContainText("8 bookings total");
        await capacity.press("Enter");
        await capacityDrawer
          .getByRole("radio", { name: /^No limit/ })
          .press("Space");
        await page.keyboard.press("Escape");
        await expect(capacity).toContainText("8 bookings total");
        await page
          .getByRole("button", { name: "Discard changes", exact: true })
          .press("Enter");
        record(
          `${width}px the saved type editor still stages dates and capacity`,
        );
      }
      await fixtureCard
        .getByRole("link", { name: "Book a client", exact: true })
        .press("Enter");
      await expect(page).toHaveURL(base + "/coach/bookings/new?typeId=" + id);
      await expect(
        page.getByRole("combobox", { name: "Appointment type", exact: true }),
      ).toHaveValue(id);
      await expect(
        nav().getByRole("link", { name: "Book a client", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await nav()
        .getByRole("link", { name: "Booked appointments" })
        .press("Enter");
      await expect(page).toHaveURL(base + "/coach?view=bookings");
      await expect(page.locator("#client-bookings")).toBeVisible();
      const requests = nav().getByRole("link", {
        name: /^Appointment requests/,
      });
      await requests.press("Enter");
      await expect(page).toHaveURL(
        base + "/coach?view=bookings&section=requests",
      );
      await expect(requests).toHaveAttribute("aria-current", "page");
      await expect(page.locator("#booking-requests")).toBeVisible();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      record(
        `${width}px Studio lists appointment types, preselects the type for a client booking, and keeps booked appointments and requests reachable`,
      );
    }
    assert.equal(catalogCommands.length, 3);
    verifyAppointmentPhotos = true;
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(creationHref);
    await page
      .getByRole("textbox", { name: "Name", exact: true })
      .fill("Appointment with photos");
    const photoPreview = page.getByRole("complementary", {
      name: "Booking page preview",
    });
    const coverPicker = photoPreview.getByLabel("Change cover", {
      exact: true,
    });
    const galleryPicker = photoPreview.getByLabel("Add photos", {
      exact: true,
    });
    await coverPicker.focus();
    await page.keyboard.press("Tab");
    await expect(galleryPicker).toBeFocused();
    await coverPicker.setInputFiles(photoFixture);
    await galleryPicker.setInputFiles(photoFixture);
    await expect(
      photoPreview.locator(".session-creation-preview-photo img"),
    ).toHaveAttribute("src", /^blob:/);
    await expect(
      photoPreview
        .getByRole("list", { name: "Additional photos" })
        .getByRole("listitem"),
    ).toHaveCount(1);
    assert.deepEqual(appointmentPhotoWrites, []);
    await page
      .getByRole("button", { name: "Save appointment", exact: true })
      .press("Enter");
    await expect(
      page.getByRole("link", { name: "Open appointment types" }),
    ).toBeVisible();
    const photoLive = page.getByRole("dialog", {
      name: "Your appointment is live!",
    });
    await expect(photoLive).toHaveCount(0);
    await page
      .getByRole("button", { name: "Retry the same save" })
      .press("Enter");
    await expect(
      photoLive.getByRole("link", { name: "View listing" }),
    ).toHaveAttribute(
      "href",
      `/coaches/schedule-coach?session=${stagedAppointment.id}#private-schedule`,
    );
    await expect(
      photoLive.locator(".listing-published-cover img"),
    ).toHaveAttribute("src", /\/api\/event-photos\/coach\//);
    await expect(
      photoLive.locator(".listing-published-cover img"),
    ).toHaveJSProperty("naturalWidth", 1200);
    record(
      "coach appointment stages photos, saves a private draft, and retries the failed photo before showing the exact live listing",
    );
    verifyAppointmentPhotos = false;

    await open(`${catalogHref}?create=private&create=private`);
    await expect(nav()).toBeVisible();
    await cookie("owner", "count-unavailable");
    await open("/coach?view=bookings&section=requests");
    await expect(
      nav().getByRole("link", {
        name: "Appointment requests, pending count unavailable",
      }),
    ).toHaveAttribute("aria-current", "page");
    await cookie("signed-out");
    const guest = await page.request.get(base + creationHref, {
      maxRedirects: 0,
    });
    assert.equal(guest.status(), 307);
    assert.equal(
      new URL(guest.headers().location, base).searchParams.get("returnTo"),
      creationHref,
    );
    await open(creationHref);
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/sign-in" &&
        url.searchParams.get("returnTo") === creationHref,
    );
    await expect(
      page.getByRole("textbox", { name: "Name", exact: true }),
    ).toHaveCount(0);
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
    record(
      "private creation recovers from a catalog failure and an exact save retry, retains working hours and the exact sign-in return",
    );
    success = true;
    break rehearsal;
  }
  if (marketingOnly) {
    const marketingHref = "/coach/marketing";
    const main = page.getByRole("main");
    const title = main.getByRole("heading", { name: "Marketing", exact: true });
    for (const width of [1440, 375, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await cookie(width === 375 ? "demo" : "owner");
      await open(width === 1440 ? "/coach/settings" : marketingHref);
      const menu = page.getByRole("navigation", {
        name: width === 1440 ? "Main navigation" : "Mobile navigation",
      });
      const entry = menu.getByRole("link", { name: "Marketing", exact: true });
      await expect(entry).toHaveAttribute("href", marketingHref);
      if (width === 1440) await entry.press("Enter");
      await expect(page).toHaveURL(base + marketingHref);
      await expect(title).toBeVisible();
      await expect(menu.locator('[aria-current="page"]')).toHaveCount(1);
      await expect(entry).toHaveAttribute("aria-current", "page");
      await expect(
        menu.getByRole("link", { name: "Settings", exact: true }),
      ).toBeVisible();
      await expect(main.getByRole("heading", { level: 2 })).toHaveText([
        "Email campaigns",
        "SMS campaigns",
      ]);
      await expect(main.getByText("Coming soon", { exact: true })).toHaveCount(
        2,
      );
      await expect(main.locator("form, a, button, input, select")).toHaveCount(
        0,
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      const bounds = await entry.boundingBox();
      assert(
        bounds &&
          bounds.height >= 44 &&
          bounds.x >= 0 &&
          bounds.x + bounds.width <= width,
      );
      record(`${width}px coach Marketing navigation and email/SMS overview`);
    }
    for (const actor of ["athlete", "applicant", "rejected", "suspended"]) {
      await cookie(actor);
      await open(marketingHref);
      await expect(title).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "Marketing", exact: true }),
      ).toHaveCount(0);
      await expect(page.locator(".coach-activation-gate")).toBeVisible();
    }
    await cookie("signed-out");
    const guest = await page.request.get(base + marketingHref, {
      maxRedirects: 0,
    });
    assert.equal(guest.status(), 307);
    assert.equal(
      new URL(guest.headers().location, base).searchParams.get("returnTo"),
      marketingHref,
    );
    await cookie("owner", "workspace-unavailable");
    await open(marketingHref);
    await expect(main.getByRole("alert")).toContainText(
      "We couldn’t verify your coach workspace right now.",
    );
    await expect(main.getByRole("link", { name: "Try again" })).toHaveAttribute(
      "href",
      marketingHref,
    );
    await expect(title).toHaveCount(0);
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    record("coach access gates, sign-in continuation and retry");
    success = true;
    break rehearsal;
  }
  if (settingsOnly) {
    const settingsHref = "/coach/settings";
    const main = page.getByRole("main");
    const title = main.getByRole("heading", { name: "Settings", exact: true });
    const viewSite = main.getByRole("link", { name: "View booking site" });
    const editSite = main.getByRole("link", { name: "Edit booking site" });
    for (const width of [1440, 375, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await cookie(width === 375 ? "demo" : "owner");
      await open("/coach/get-started");
      const menu = page.getByRole("navigation", {
        name: width === 1440 ? "Main navigation" : "Mobile navigation",
      });
      const entry = menu.getByRole("link", { name: "Settings", exact: true });
      await expect(entry).toHaveAttribute("href", settingsHref);
      await entry.press("Enter");
      await expect(page).toHaveURL(base + settingsHref);
      await expect(title).toBeVisible();
      await expect(menu.locator('[aria-current="page"]')).toHaveCount(1);
      await expect(entry).toHaveAttribute("aria-current", "page");
      await expect(main.getByText("Coming soon", { exact: true })).toHaveCount(
        0,
      );
      await expect(main.getByRole("heading", { level: 2 })).toHaveCount(0);
      await expect(viewSite).toHaveAttribute("target", "_blank");
      await expect(viewSite).toHaveAttribute("href", "/coaches/schedule-coach");
      await expect(editSite).toHaveAttribute("href", "/profile/coach");
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      const bounds = await entry.boundingBox();
      assert(
        bounds &&
          bounds.height >= 44 &&
          bounds.x >= 0 &&
          bounds.x + bounds.width <= width,
      );
      if (width === 1440) {
        const popup = page.waitForEvent("popup");
        await viewSite.press("Enter");
        const publicPage = await popup;
        await expect(publicPage).toHaveURL(base + "/coaches/schedule-coach");
        await expect(
          publicPage.getByRole("heading", { name: "Private session booking" }),
        ).toBeVisible();
        await publicPage.close();
        await editSite.press("Enter");
        await expect(page).toHaveURL(base + "/profile/coach");
      }
      record(`${width}px coach Settings navigation and booking-site actions`);
    }
    for (const [fault, description, editHref] of [
      [
        "hidden-profile",
        "Publish your booking site to make it available to visitors.",
        "/profile/coach",
      ],
      [
        "missing-profile",
        "Create your booking site to get a public link.",
        "/profile/coach?setup=import",
      ],
      [
        "public-link-unverified",
        "The public link is temporarily unavailable.",
        "/profile/coach",
      ],
    ]) {
      await cookie("owner", fault);
      await open(settingsHref);
      await expect(viewSite).toHaveCount(0);
      await expect(
        main.getByRole("button", { name: "View booking site" }),
      ).toBeDisabled();
      await expect(main.getByText(description)).toBeVisible();
      await expect(editSite).toHaveAttribute("href", editHref);
    }
    for (const actor of ["athlete", "applicant", "rejected", "suspended"]) {
      await cookie(actor);
      await open(settingsHref);
      await expect(title).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "Settings", exact: true }),
      ).toHaveCount(0);
      await expect(page.locator(".coach-activation-gate")).toBeVisible();
    }
    await cookie("signed-out");
    await open(settingsHref);
    assert.equal(
      new URL(page.url()).searchParams.get("returnTo"),
      settingsHref,
    );
    await cookie("owner", "workspace-unavailable");
    await open(settingsHref);
    await expect(main.getByRole("alert")).toContainText(
      "We couldn’t verify your coach workspace right now.",
    );
    await expect(main.getByRole("link", { name: "Try again" })).toHaveAttribute(
      "href",
      settingsHref,
    );
    await expect(title).toHaveCount(0);
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    record(
      "private, missing and unverified booking sites, coach access gates and retry",
    );
    success = true;
    break rehearsal;
  }
  if (completionOnly || locationOnly) {
    if (locationOnly) {
      const request = {
        data: {
          action: "search-location",
          query: "Fixture Gym",
          kind: "facility",
        },
      };
      await cookie("signed-out");
      const signedOut = await page.request.post(
        base + "/api/coach/booking-site-import",
        {
          ...request,
          headers: { origin: base },
        },
      );
      assert.equal(signedOut.status(), 401);
      await cookie("owner");
      const wrongOrigin = await page.request.post(
        base + "/api/coach/booking-site-import",
        {
          ...request,
          headers: { origin: "http://localhost:3100" },
        },
      );
      assert.equal(wrongOrigin.status(), 403);
      const invalid = await page.request.post(
        base + "/api/coach/booking-site-import",
        {
          data: { ...request.data, kind: "city" },
          headers: { origin: base },
        },
      );
      assert.equal(invalid.status(), 400);
    }
    for (const width of locationOnly ? [1440, 1024, 375, 390] : [1440, 375]) {
      const publishReviewedGym = locationOnly && width === 390;
      const serverLookup = locationOnly && width === 1024;
      const externalSearch = locationOnly && (width === 1440 || serverLookup);
      await page.setViewportSize({ width, height: 900 });
      await cookie(
        "owner",
        locationOnly || width === 375 ? "missing-profile" : "hidden-profile",
      );
      await page.context().addCookies([
        { name: "mov204-booking-site-writes", value: "0", url: base },
        { name: "mov204-booking-site-logo", value: "0", url: base },
        { name: "mov204-booking-site-public", value: "0", url: base },
      ]);
      if (locationOnly) {
        await page.context().clearCookies({ name: "mov204-location-search" });
        await page
          .context()
          .clearCookies({ name: "mov204-server-location-search" });
        if (externalSearch) {
          await page.context().addCookies([
            {
              name: serverLookup
                ? "mov204-server-location-search"
                : "mov204-location-search",
              value: "1",
              url: base,
            },
          ]);
        }
      }
      const setupPage = await open("/profile/coach?setup=import");
      if (serverLookup) {
        const html = await setupPage.text();
        assert.ok(!html.includes("fixture-server-geoapify-key-123"));
      }
      const dialog = page.getByRole("dialog");
      await expect(
        dialog.getByRole("heading", {
          name: "Create a booking site for your community",
          exact: true,
        }),
      ).toBeVisible();
      await dialog
        .getByRole("button", { name: "Continue", exact: true })
        .press("Enter");
      await dialog
        .getByRole("textbox", { name: "Website" })
        .fill("http://coach.example.com");
      await expect(
        dialog.getByRole("textbox", { name: "Instagram" }),
      ).toHaveValue("");
      await dialog
        .getByRole("button", { name: "Import details" })
        .press("Enter");
      await expect(
        dialog.getByRole("heading", { name: "Review imported details" }),
      ).toBeVisible();
      await expect(
        dialog.getByText("Creating your booking site makes it public", {
          exact: false,
        }),
      ).toBeVisible();
      rejectNextBanner = !locationOnly && width === 1440;
      rejectNextMap = locationOnly && width === 375;
      await dialog.getByRole("button", { name: "Create booking site" }).click();
      if (locationOnly || width === 375) {
        await expect(
          dialog.getByRole("heading", { name: "Finish your booking site" }),
        ).toBeVisible();
        if (locationOnly) {
          await dialog
            .getByRole("textbox", { name: /^Description/ })
            .fill(
              "Private coaching sessions for strength, balance, and confident movement.",
            );
          const logoFile = dialog.getByLabel("Choose logo file");
          if (await logoFile.count()) {
            await logoFile.setInputFiles({
              name: "fixture-logo.png",
              mimeType: "image/png",
              buffer: replacementLogo,
            });
            await expect(logoFile).toHaveCount(0);
          }
        }
        const discipline = dialog.getByRole("checkbox", { name: "Muay Thai" });
        await discipline.press("Space");
        await expect(discipline).toBeChecked();
        await expect(
          dialog.getByRole("spinbutton", { name: /Latitude|Longitude/ }),
        ).toHaveCount(0);
        const addGym = dialog.getByRole("button", {
          name: "Add to your gyms",
          exact: true,
        });
        const yourGyms = dialog.getByRole("region", { name: "Your gyms" });
        const usedGym = yourGyms
          .getByRole("listitem")
          .filter({ hasText: "Used for this booking site" });
        const selection = dialog.locator('input[name="bookingSiteLocations"]');
        const search = dialog.getByRole("textbox", {
          name: "Search for a gym",
        });
        const reviewedList = dialog.getByRole("combobox", {
          name: "Select an existing MovX gym",
        });
        const enterAddress = dialog.getByRole("button", {
          name: "Enter address",
          exact: true,
        });
        const create = dialog.getByRole("button", {
          name: "Create booking site",
        });
        await expect(search).toHaveValue("");
        await expect(enterAddress).toBeVisible();
        if (locationOnly)
          await expect(reviewedList).toContainText("Reviewed fixture gym");
        if (externalSearch) {
          await search.fill("re");
          await search.press("Enter");
          await expect(
            dialog.getByRole("button", { name: /^Reviewed fixture gym/ }),
          ).toBeVisible();
          await search.fill("Unavailable lookup");
          await search.press("Enter");
          await expect(dialog.getByRole("alert")).toContainText(
            "Enter address",
          );
          await search.fill("Missing venue");
          await search.press("Enter");
          await expect(
            dialog
              .getByRole("status")
              .filter({ hasText: "No gyms or venues match" }),
          ).toBeVisible();
          await search.fill("Fixture Gym");
          await search.press("Enter");
          await dialog
            .getByRole("button", { name: /Fixture Gym, Berlin/ })
            .press("Enter");
          await expect(addGym).toBeEnabled();
          await expect(selection).toHaveCount(0);
          await create.press("Enter");
          await expect(dialog.getByRole("alert")).toContainText(
            "Add a gym to Your gyms",
          );
          assert.equal(
            (await page.context().cookies(base)).find(
              ({ name }) => name === "mov204-booking-site-writes",
            )?.value,
            "0",
          );
          await addGym.press("Enter");
          await expect(dialog.getByRole("alert")).toHaveCount(0);
          await expect(usedGym).toContainText("Fixture Gym");
          await expect(selection).toHaveValue(/permanent-geocoding/);
        }
        if (publishReviewedGym) {
          await reviewedList.selectOption(reviewedGymId);
          await expect(search).toHaveValue("");
          await expect(selection).toHaveCount(0);
          await addGym.press("Enter");
          await expect(usedGym).toContainText("Reviewed fixture gym");
          await dialog
            .getByRole("button", { name: "Use gym", exact: true })
            .press("Enter");
          await expect(yourGyms.getByRole("listitem")).toHaveCount(1);
        } else if (locationOnly && !externalSearch) {
          await search.fill("Fixture Berlin");
          await search.press("Enter");
          const reviewed = dialog.getByRole("button", {
            name: /^Reviewed fixture gym/,
          });
          await reviewed.press("Enter");
          await expect(reviewed).toHaveAttribute("aria-pressed", "true");
          await expect(selection).toHaveCount(0);
          await search.fill("New community gym");
          await search.press("Enter");
          await expect(
            dialog
              .getByRole("status")
              .filter({ hasText: "No reviewed gyms match" }),
          ).toBeVisible();
          await expect(addGym).toHaveCount(0);
        }
        if (!publishReviewedGym) {
          await enterAddress.press("Enter");
          const manualGym = dialog.getByRole("textbox", {
            name: "Gym name",
            exact: true,
          });
          await expect(manualGym).toBeFocused();
          if (width !== 375 || !locationOnly)
            await manualGym.fill("New community gym");
          if (locationOnly && width === 375) {
            await expect(manualGym).toHaveValue("New community gym");
            await expect(
              dialog.getByText("The map could not load.", { exact: false }),
            ).toBeVisible();
            await dialog
              .getByRole("button", { name: "Retry map" })
              .press("Enter");
          }
          const useMapCenter = dialog.getByRole("button", {
            name: "Use map center",
          });
          await expect(useMapCenter).toBeEnabled();
          if (serverLookup) {
            const address = dialog.getByRole("textbox", {
              name: /^Street address/,
            });
            await address.fill("Unavailable lookup");
            await address.press("Enter");
            await expect(dialog.getByRole("alert")).toContainText(
              "place a pin on the map",
            );
            await address.fill("Fixture Street Berlin");
            await address.press("Enter");
            const match = dialog.getByRole("button", {
              name: "Fixture Street, Berlin",
            });
            await match.press("Enter");
            await expect(addGym).toBeEnabled();
            await address.fill("Another Street Berlin");
            await expect(addGym).toHaveCount(0);
            await address.fill("Fixture Street Berlin");
            await address.press("Enter");
            rejectNextMap = true;
            await match.press("Enter");
            await expect(
              dialog.getByText("You can still add the selected address.", {
                exact: false,
              }),
            ).toBeVisible();
            await expect(manualGym).toHaveValue("New community gym");
          } else if (locationOnly && width === 375) {
            await dialog
              .getByLabel(/Venue map/)
              .click({ position: { x: 70, y: 120 } });
          } else {
            if (locationOnly)
              await dialog.getByLabel(/Venue map/).press("ArrowRight");
            await useMapCenter.press("Enter");
          }
          if (locationOnly && !externalSearch) {
            await create.press("Enter");
            await expect(dialog.getByRole("alert")).toContainText(
              "Add a gym to Your gyms",
            );
            assert.equal(
              (await page.context().cookies(base)).find(
                ({ name }) => name === "mov204-booking-site-writes",
              )?.value,
              "0",
            );
            await expect(
              dialog.getByText(/Latitude|Longitude|Enter coordinates manually/),
            ).toHaveCount(0);
            const mapWidth = await dialog.getByLabel(/Venue map/).boundingBox();
            assert.ok(mapWidth && mapWidth.width <= width);
          }
          await addGym.press("Enter");
          await expect(usedGym).toContainText("New community gym");
          if (locationOnly && externalSearch) {
            await yourGyms
              .getByRole("button", { name: "Use gym: Fixture Gym" })
              .press("Enter");
            await expect(usedGym).toContainText("Fixture Gym");
            await yourGyms
              .getByRole("button", { name: "Use gym: New community gym" })
              .press("Enter");
            await expect(usedGym).toContainText("New community gym");
          }
          await expect(dialog.getByRole("alert")).toHaveCount(0);
        }
        await create.press("Enter");
      } else {
        await expect(dialog.getByRole("alert")).toContainText(
          "cover photo save",
        );
        assert.equal(
          (await page.context().cookies(base)).find(
            ({ name }) => name === "mov204-booking-site-public",
          )?.value,
          "0",
        );
        await dialog.getByRole("button", { name: "Retry save" }).click();
      }
      await expect(
        dialog.getByRole("heading", { name: "Your booking site is live" }),
      ).toBeFocused();
      if (locationOnly) {
        const cookies = await page.context().cookies(base);
        assert.equal(
          cookies.find(({ name }) => name === "mov204-booking-site-writes")
            ?.value,
          "1",
        );
        assert.equal(
          cookies.find(({ name }) => name === "mov204-booking-site-location")
            ?.value,
          publishReviewedGym
            ? reviewedGymId
            : serverLookup
              ? "permanent-geocoding"
              : "manual",
        );
        if (serverLookup) {
          const label = cookies.find(
            ({ name }) => name === "mov204-booking-site-location-label",
          )?.value;
          assert.equal(
            decodeURIComponent(label ?? ""),
            "New community gym — Fixture Street, Berlin",
          );
        }
        const gyms = JSON.parse(
          decodeURIComponent(
            cookies.find(({ name }) => name === "mov204-booking-site-gyms")
              ?.value ?? "",
          ),
        );
        assert.equal(gyms.newLocations.length, externalSearch ? 2 : 1);
        assert.equal(gyms.primary, gyms.newLocations.length - 1);
        if (!publishReviewedGym)
          assert.equal(
            gyms.newLocations[gyms.primary].publicName,
            "New community gym",
          );
        record(
          width +
            "px finish step " +
            (publishReviewedGym
              ? "publishes directly from the reviewed gym list without searching"
              : serverLookup
                ? "publishes a named manual gym through address lookup with the map unavailable"
                : "publishes a confirmed map pin without coordinate inputs"),
        );
        continue;
      }
      await expect(
        dialog.getByRole("link", { name: "View booking site" }),
      ).toHaveAttribute("href", "/coaches/schedule-coach");
      await expect(
        dialog.getByRole("link", { name: "Set working hours" }),
      ).toHaveCount(0);
      const chooser = dialog.getByText("Create your first session", {
        exact: true,
      });
      await chooser.press("Enter");
      const privateSession = dialog.getByRole("link", {
        name: /^Appointment\b/,
      });
      const groupClass = dialog.getByRole("link", { name: /^Class\b/ });
      const event = dialog.getByRole("link", { name: /^Event/ });
      await expect(privateSession).toHaveAttribute(
        "href",
        "/coach/session-types?create=private",
      );
      await expect(groupClass).toHaveAttribute(
        "href",
        "/coach/events/new?kind=class",
      );
      await expect(event).toHaveAttribute(
        "href",
        "/coach/events/new?kind=event",
      );
      await expect(dialog.getByRole("link", { name: /Retreat/ })).toHaveCount(
        0,
      );
      await privateSession.focus();
      await privateSession.press("Escape");
      await expect(privateSession).toBeHidden();
      await expect(chooser).toBeFocused();
      await chooser.click();
      await expect(event).toBeVisible();
      const optionsBox = await dialog
        .locator(".booking-site-session-choices")
        .boundingBox();
      assert.ok(
        optionsBox &&
          optionsBox.x >= 0 &&
          optionsBox.x + optionsBox.width <= width + 1,
      );
      await page.screenshot({
        path: path.join(output, "first-session-" + width + ".png"),
      });
      await dialog
        .getByRole("heading", { name: "Your booking site is live" })
        .click();
      await expect(event).toBeHidden();
      const preview = dialog.locator('iframe[title="Published booking page"]');
      await expect(preview).toHaveAttribute("src", "/coaches/schedule-coach");
      await expect(preview).toHaveAttribute("tabindex", "0", {
        timeout: 60000,
      });
      const published = preview.contentFrame();
      await expect(
        published.getByRole("img", { name: "Imported Coach coaching banner" }),
      ).toHaveJSProperty("naturalWidth", 320, { timeout: 60000 });
      await expect(
        published.getByRole("heading", { name: "Private session booking" }),
      ).toBeVisible();
      await published.getByRole("link", { name: "Message coach" }).click();
      assert.equal(
        await published.locator("html").evaluate(() => location.pathname),
        "/coaches/schedule-coach",
      );
      const scrollPosition = await published
        .getByRole("heading", { name: "Private session booking" })
        .evaluate((heading) => {
          heading.scrollIntoView();
          return heading.ownerDocument.defaultView.scrollY;
        });
      assert.ok(scrollPosition > 0);
      await published.locator("html").evaluate(() => window.scrollTo(0, 0));
      assert.equal(
        (await page.context().cookies(base)).find(
          ({ name }) => name === "mov204-booking-site-writes",
        )?.value,
        "1",
      );
      assert.equal(
        (await page.context().cookies(base)).find(
          ({ name }) => name === "mov204-booking-site-public",
        )?.value,
        "1",
      );
      await page.screenshot({
        path: path.join(output, "live-" + width + ".png"),
      });
      await dialog
        .getByRole("link", { name: "Back to Get Started" })
        .press("Enter");
      await expect(page).toHaveURL(base + "/coach/get-started");
      await expect(
        page.locator(".coach-guide").getByRole("progressbar"),
      ).toHaveAttribute("value", "1");
      await expect(
        page
          .locator(".coach-guide-steps")
          .locator('a[href="/coach?view=bookings&section=availability"]'),
      ).toBeVisible();
      if (width === 1440) {
        await open("/coach/session-types?create=private");
        await expect(
          page.getByRole("heading", { name: "Create an appointment" }),
        ).toBeVisible();
        await expect(
          page
            .getByRole("navigation", { name: "Session format" })
            .getByText("Appointment", { exact: true }),
        ).toHaveAttribute("aria-current", "page");
        await expect(
          page.getByRole("textbox", { name: "Name", exact: true }),
        ).toHaveValue("");
        await expect(
          page.getByRole("button", { name: "Save appointment", exact: true }),
        ).toBeEnabled();
        assert.deepEqual(catalogCommands, []);
        await page
          .getByRole("textbox", { name: "Name", exact: true })
          .fill("Fixture private footwork");
        await page
          .locator("summary")
          .filter({ has: page.getByText("Description", { exact: true }) })
          .press("Enter");
        const description = page.getByRole("textbox", {
          name: "Description",
          exact: true,
        });
        await description.fill("Bring gloves.");
        await page
          .getByRole("button", { name: "Write with AI" })
          .press("Enter");
        const composer = page.getByRole("dialog", { name: "Write with AI" });
        await composer.getByRole("radio", { name: "Bold" }).press("Space");
        await composer.getByRole("radio", { name: "Brief" }).press("Space");
        await composer
          .getByLabel("Tell us about your experience")
          .fill("Practice one-to-one drills.");
        await composer.getByRole("button", { name: "Generate draft" }).click();
        await composer.getByRole("button", { name: "Use draft" }).click();
        await expect(description).toHaveValue(
          "Practice balanced movement with focused one-to-one drills.",
        );
        await page.getByRole("button", { name: "Undo AI draft" }).click();
        await expect(description).toHaveValue("Bring gloves.");
        await page
          .getByRole("button", { name: "Save appointment", exact: true })
          .click();
        await expect(
          page.getByRole("button", { name: "Save appointment", exact: true }),
        ).toBeDisabled();
        await page.getByRole("button", { name: "Retry the same save" }).click();
        await expect(
          page.getByRole("heading", { name: "Fixture private footwork" }),
        ).toBeVisible();
        assert.equal(catalogCommands.length, 2);
        assert.deepEqual(catalogCommands[1], catalogCommands[0]);
        record(
          "private creation saves through an exact retry and AI draft insertion can be undone (explicit response fixtures)",
        );
        for (const [kind, title] of [["event", "Create an event"]]) {
          await open("/coach/events/new?kind=" + kind);
          const query = new URL(page.url()).searchParams;
          assert.equal(query.get("kind"), kind);
          assert.match(query.get("draftId"), /^[0-9a-f-]{36}$/);
          await expect(
            page.getByRole("heading", { name: title }),
          ).toBeVisible();
          await expect(
            page.getByRole("textbox", { name: "Session title" }),
          ).toHaveValue("");
        }
        await cookie("signed-out");
        await open("/coach/events/new?kind=event");
        const eventReturn = new URL(page.url()).searchParams.get("returnTo");
        assert.match(
          eventReturn,
          /^\/coach\/events\/new\?draftId=[0-9a-f-]{36}&kind=event$/,
        );
        await open("/coach/session-types?create=private");
        assert.equal(
          new URL(page.url()).searchParams.get("returnTo"),
          "/coach/session-types?create=private",
        );
      }
      record(
        width +
          "px website-only import, in-flow setup, and scrollable read-only published page",
      );
    }
    assert.deepEqual(errors, []);
    success = true;
    break rehearsal;
  }
  if (!refreshOnly) {
    const guideHref = "/coach/get-started";
    const guide = page.locator(".coach-guide");
    const progress = guide.getByRole("progressbar");
    const checklist = guide.locator(".coach-guide-steps");
    const bookingSitePrerequisite = checklist.getByText(
      "Create your booking site first.",
      { exact: true },
    );
    const expectBookingSiteRequired = async () => {
      await expect(bookingSitePrerequisite).toHaveCount(2);
      await expect(
        checklist.locator("a, button, summary, [tabindex]"),
      ).toHaveCount(1);
    };
    const expectSetupSteps = async (completion) => {
      const steps = checklist.getByRole("listitem");
      await expect(steps).toHaveCount(completion.length);
      await expect(checklist.getByRole("heading")).toHaveText([
        "Create your booking site",
        "Create your first session",
        "Set your working hours",
      ]);
      await expect(steps.nth(2)).toContainText(
        "Choose when and where you’re available for private sessions.",
      );
      await expect(progress).toHaveAttribute(
        "value",
        String(completion.filter(Boolean).length),
      );
      for (const [index, completed] of completion.entries()) {
        const step = steps.nth(index);
        const marker = step.locator(".coach-guide-step-number");
        await expect(marker).toHaveText(completed ? "" : String(index + 1));
        await expect(marker.locator("svg")).toHaveCount(completed ? 1 : 0);
        await expect(step.getByText("Completed", { exact: true })).toHaveCount(
          completed ? 1 : 0,
        );
      }
    };
    const bookingSite = guide.getByRole("link", {
      name: "My booking site",
      exact: true,
    });
    const firstSessionChooser = checklist.locator("summary");
    const upcoming = guide.getByRole("region", { name: "Coming soon" });
    for (const width of [1440, 900, 375, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await cookie("owner", "missing-profile");
      await open("/coach");
      await expect(page).toHaveURL(base + guideHref);
      const navigation = page.getByRole("navigation", {
        name: width > 760 ? "Main navigation" : "Mobile navigation",
        exact: true,
      });
      const entry = page.locator(
        width > 760
          ? ".authenticated-sidebar > .coach-setup-entry"
          : ".coach-workspace-quick-links > .coach-setup-entry",
      );
      const mainDestinations =
        width > 760
          ? navigation
          : navigation.locator(".workspace-mobile-destinations");
      await expect(
        mainDestinations.getByRole("link", { name: "Home", exact: true }),
      ).toHaveCount(0);
      await expect(
        mainDestinations.getByRole("link", {
          name: "Get started",
          exact: true,
        }),
      ).toHaveCount(0);
      await expect(entry).toHaveAttribute("aria-current", "page");
      await expect(
        mainDestinations.locator('[aria-current="page"]'),
      ).toHaveCount(0);
      assert.equal(
        await entry.evaluate((link) => getComputedStyle(link).backgroundColor),
        "rgb(222, 255, 97)",
      );
      assert.equal(
        await guide.evaluate((panel) => getComputedStyle(panel).color),
        "rgb(39, 17, 47)",
      );
      for (const name of [
        "Let’s get started",
        "Your next steps",
        "Recommended for you",
      ])
        await expect(
          guide.getByRole("heading", { name, exact: true }),
        ).toBeVisible();
      await expectSetupSteps([false, false, false]);
      await expect(bookingSite).toBeVisible();
      await expect(bookingSite).toHaveAttribute("href", "/profile/coach");
      if (width === 1440) {
        const welcome = await guide
          .getByRole("heading", { level: 1 })
          .boundingBox();
        const shortcut = await bookingSite.boundingBox();
        assert.ok(
          welcome && shortcut && shortcut.x >= welcome.x + welcome.width,
        );
        assert.ok(
          shortcut.y < welcome.y + welcome.height &&
            shortcut.y + shortcut.height > welcome.y,
        );
      }
      await expect(upcoming.getByRole("heading", { level: 2 })).toBeVisible();
      await expect(upcoming.getByRole("heading", { level: 3 })).toHaveText([
        "Promo codes",
        "Email and SMS campaigns",
        "Class packs",
        "Stripe integration",
      ]);
      await expect(upcoming.locator("a, button, [tabindex]")).toHaveCount(0);
      const cardRows = await upcoming
        .getByRole("listitem")
        .evaluateAll((cards) =>
          cards.map((card) => card.getBoundingClientRect().top),
        );
      const expectedColumns = width > 1100 ? 4 : width > 700 ? 2 : 1;
      assert.equal(new Set(cardRows).size, cardRows.length / expectedColumns);
      await expectBookingSiteRequired();
      await expect(
        guide.getByRole("heading", {
          name: "Create your booking site",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        guide.getByText(
          "Add your name, logo and location so people can find and book you.",
          { exact: true },
        ),
      ).toBeVisible();
      const profile = guide.getByRole("link", {
        name: "Create booking site",
        exact: true,
      });
      await expect(profile).toHaveAttribute(
        "href",
        "/profile/coach?setup=import",
      );
      await profile.focus();
      assert.equal(
        await profile.evaluate((link) => getComputedStyle(link).outlineStyle),
        "solid",
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      if (width <= 760) {
        const assistant = await page
          .locator(".assistant-entry-floating")
          .boundingBox();
        const mobileBar = await navigation.boundingBox();
        assert.ok(
          assistant &&
            mobileBar &&
            assistant.y + assistant.height <= mobileBar.y,
        );
      }
      for (const link of await guide.getByRole("link").all()) {
        const bounds = await link.boundingBox();
        assert.ok(
          bounds &&
            bounds.height >= 44 &&
            bounds.x >= 0 &&
            bounds.x + bounds.width <= width,
        );
      }
      await page.screenshot({
        path: path.join(output, `get-started-${width}.png`),
        fullPage: true,
      });
      await cookie("owner", "hidden-no-portrait");
      await page.reload({ waitUntil: "networkidle" });
      await expectSetupSteps([false, false, false]);
      await expectBookingSiteRequired();
      await expect(profile).toHaveAttribute(
        "href",
        "/profile/coach?setup=import",
      );
      const calendar = mainDestinations.getByRole("link", {
        name: "Calendar",
        exact: true,
      });
      await calendar.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(base + "/coach?view=schedule");
      await expect(calendar).toHaveAttribute("aria-current", "page");
      await expect(
        nav().getByRole("link", { name: "Schedule", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await entry.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(base + guideHref);
      await expectSetupSteps([false, false, false]);
      await expectBookingSiteRequired();
      await cookie("owner", "hidden-profile");
      await page.reload({ waitUntil: "networkidle" });
      await expectSetupSteps([true, false, false]);
      await expect(bookingSitePrerequisite).toHaveCount(0);
      await profile.focus();
      await page.keyboard.press("Tab");
      await expect(firstSessionChooser).toBeFocused();
      await firstSessionChooser.press("Enter");
      const sessionOptions = checklist.locator(".booking-site-session-choices");
      const optionsBox = await sessionOptions.boundingBox();
      assert.ok(
        optionsBox &&
          optionsBox.x >= 0 &&
          optionsBox.x + optionsBox.width <= width + 1,
      );
      for (const [label, href] of [
        ["Appointment", "/coach/session-types?create=private"],
        ["Class", "/coach/events/new?kind=class"],
        ["Event", "/coach/events/new?kind=event"],
      ]) {
        await expect(
          sessionOptions.getByRole("link", { name: new RegExp(`^${label}`) }),
        ).toHaveAttribute("href", href);
      }
      const privateSession = sessionOptions.getByRole("link", {
        name: /^Appointment\b/,
      });
      await page.keyboard.press("Tab");
      await expect(privateSession).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(sessionOptions).toBeHidden();
      await expect(firstSessionChooser).toBeFocused();
      await expectSetupSteps([true, false, false]);
      await page.keyboard.press("Tab");
      await expect(
        checklist.getByRole("link", { name: "Edit availability" }),
      ).toBeFocused();
      record(
        `${width}px default coach entry, checklist prerequisites, keyboard navigation and layout`,
      );
    }

    for (const [actor, fault, completion] of [
      ["owner", "hidden-profile", [true, false, false]],
      ["owner", "hidden-with-hours", [true, false, true]],
      ["owner", "link-only", [true, false, true]],
      ["owner", "public-no-portrait", [false, true, true]],
      ["owner", "unconfirmed-site-location", [false, false, false]],
      ["owner", "private-session", [true, true, false]],
      ["owner", "group-draft", [true, true, false]],
      ["owner", "archived-session", [true, false, false]],
      ["owner", "session-read-unavailable", [true, false, false]],
      ["owner", "session-scope-changed", [true, false, false]],
      ["owner", "hidden-complete", [true, true, true]],
      ["owner", "inactive-venue", [true, false, false]],
      ["demo", "link-only", [true, true, true]],
      ["owner", "none", [true, false, false]],
    ]) {
      await cookie(actor, fault);
      if (actor === "demo" && fault === "link-only") {
        await open("/coach");
        await expect(page).toHaveURL(base + guideHref);
      } else {
        await page.reload({ waitUntil: "networkidle" });
      }
      await expectSetupSteps(completion);
      if (["public-no-portrait", "unconfirmed-site-location"].includes(fault)) {
        await expectBookingSiteRequired();
      }
      await expect(
        guide.getByRole("link", { name: "Create booking site", exact: true }),
      ).toHaveAttribute("href", "/profile/coach?setup=import");
      await expect(bookingSite).toHaveAttribute(
        "href",
        [
          "hidden-profile",
          "hidden-with-hours",
          "hidden-complete",
          "inactive-venue",
          "unconfirmed-site-location",
        ].includes(fault)
          ? "/profile/coach"
          : "/coaches/schedule-coach",
      );
      await expect(
        guide.getByText("Session progress is temporarily unavailable."),
      ).toHaveCount(
        ["session-read-unavailable", "session-scope-changed"].includes(fault)
          ? 1
          : 0,
      );
      if (fault === "hidden-profile") {
        await expect(
          guide.getByRole("link", { name: /Review appointment requests/ }),
        ).toHaveCount(0);
      }
      if (fault === "inactive-venue") {
        await expect(
          checklist.getByText("Add a training location first.", {
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          checklist.getByRole("link", { name: "Edit availability" }),
        ).toHaveCount(0);
        await expect(firstSessionChooser).toBeVisible();
        await expect(
          guide.getByRole("link", { name: /Schedule a client|Events/ }),
        ).toHaveCount(0);
      }
      if (actor === "demo" && fault === "link-only") {
        await expect(upcoming.getByRole("listitem")).toHaveCount(4);
        await expect(
          guide.getByText("You’ve completed your booking setup."),
        ).toBeVisible();
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.screenshot({
          path: path.join(output, "get-started-complete.png"),
          fullPage: true,
        });
        await bookingSite.focus();
        await page.keyboard.press("Enter");
        await page.waitForURL(base + "/coaches/schedule-coach");
        await page.goBack({ waitUntil: "networkidle" });
        await expectSetupSteps(completion);
        await page.setViewportSize({ width: 320, height: 900 });
      }
    }
    for (const [name, href] of [
      ["Edit availability", "/coach?view=bookings&section=availability"],
      ["Add an external athlete", "/coach/athletes/external"],
      ["Schedule a client", "/coach/bookings/new"],
      ["Review appointment requests", "/coach?view=bookings&section=requests"],
      ["Appointment types", "/coach/session-types"],
      ["Events", "/coach/events/new?kind=event"],
      ["Google Calendar", "/account?section=connected-calendars"],
    ]) {
      await expect(
        guide.getByRole("link", { name: new RegExp(name) }),
      ).toHaveAttribute("href", href);
    }
    await guide.getByRole("link", { name: "Edit availability" }).focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(base + "/coach?view=bookings&section=availability");
    await expect(
      nav().getByRole("link", { name: "Availability" }),
    ).toHaveAttribute("aria-current", "page");
    await page.goBack({ waitUntil: "networkidle" });
    await expectSetupSteps([true, false, false]);
    await open("/coach?view=bookings&section=requests");
    await expect(
      nav().getByRole("link", { name: /^Appointment requests/ }),
    ).toHaveAttribute("aria-current", "page");
    await open(guideHref);
    record(
      "booking-site copy and checkmarks follow saved setup, and direct Availability and Bookings links keep their destination",
    );

    if (checklistOnly) {
      assert.deepEqual(writes, []);
      assert.deepEqual(errors, []);
      success = true;
      break rehearsal;
    }

    for (const [width, height, fault] of [
      [1440, 900, "missing-profile"],
      [375, 500, "hidden-profile"],
    ]) {
      await page.setViewportSize({ width, height });
      await page.context().addCookies([
        { name: "mov204-booking-site-writes", value: "0", url: base },
        { name: "mov204-booking-site-logo", value: "0", url: base },
        { name: "mov204-booking-site-public", value: "0", url: base },
      ]);
      if (fault === "hidden-profile")
        await page
          .context()
          .addCookies([
            { name: "mov204-import-username", value: "", url: base },
          ]);
      await cookie("owner", fault);
      await open(guideHref);
      await guide
        .getByRole("link", { name: "Create booking site", exact: true })
        .press("Enter");
      await page.waitForURL(base + "/profile/coach?setup=import");
      const setupChoice = page.getByRole("dialog", {
        name: "Create a booking site for your community",
        exact: true,
      });
      const importMethod = setupChoice.getByRole("radio", {
        name: "Import from your links",
      });
      const manualMethod = setupChoice.getByRole("radio", {
        name: "Start from scratch",
      });
      const continueSetup = setupChoice.getByRole("button", {
        name: "Continue",
      });
      const choicePreview = setupChoice.getByRole("complementary", {
        name: "Booking page preview",
      });
      const importer = page.getByRole("dialog", {
        name: "Add your website or Instagram",
      });
      const review = page.getByRole("dialog", {
        name: "Review imported details",
      });
      const importedDetails = review.locator(".booking-site-review-details");
      const preview = review.getByRole("complementary", {
        name: "Booking page preview",
      });
      const fieldEditor = (name) =>
        page.getByRole("dialog", { name, exact: true });
      const requestsBeforeManual = bookingSiteRequests;
      const expectSetupFrame = async (dialog, progress) => {
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole("progressbar")).toHaveAttribute(
          "value",
          String(progress),
        );
        assert.ok(
          await dialog.evaluate((element) => element.matches(":modal")),
        );
        assert.deepEqual(await dialog.boundingBox(), {
          x: 0,
          y: 0,
          width,
          height,
        });
        const action = dialog.locator('button[type="submit"]');
        const bounds = await action.boundingBox();
        assert.ok(
          bounds && bounds.height >= 44 && bounds.y + bounds.height <= height,
        );
        if (height === 500 && progress === 2) {
          const scrollArea = dialog.locator(".booking-site-setup-scroll");
          assert.ok(
            (await scrollArea.evaluate((element) => {
              element.scrollTo(0, element.scrollHeight);
              return element.scrollTop;
            })) > 0,
          );
          assert.deepEqual(await action.boundingBox(), bounds);
          await scrollArea.evaluate((element) => element.scrollTo(0, 0));
        }
      };
      await expectSetupFrame(setupChoice, 1);
      await expect(importMethod).toBeFocused();
      await expect(
        choicePreview.getByRole("heading", { name: "Schedule Coach" }),
      ).toBeVisible();
      const methodsBox = await setupChoice
        .getByRole("group", { name: "Choose how to start" })
        .boundingBox();
      const choicePreviewBox = await choicePreview.boundingBox();
      assert.ok(methodsBox && choicePreviewBox);
      if (width === 1440)
        assert.ok(choicePreviewBox.x >= methodsBox.x + methodsBox.width);
      else assert.ok(choicePreviewBox.y >= methodsBox.y + methodsBox.height);
      await page.screenshot({
        path: path.join(output, `booking-site-choice-${width}.png`),
      });
      if (width === 1440) await page.keyboard.press("Escape");
      else
        await setupChoice
          .getByRole("button", { name: "Close booking site setup" })
          .press("Enter");
      await page.waitForURL(base + guideHref);
      await open("/profile/coach?setup=import");
      await expect(importMethod).toBeChecked();
      await expect(importMethod).toBeFocused();
      await expect(importer).toHaveCount(0);
      await page.keyboard.press("ArrowDown");
      await expect(manualMethod).toBeChecked();
      await expect(choicePreview).toBeVisible();
      await page.keyboard.press("Tab");
      await expect(continueSetup).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(setupChoice).toHaveCount(0);
      const guideName = fieldEditor("Name your booking site");
      const guideLink = fieldEditor("Choose your booking link");
      const guidePhotos = fieldEditor("Add your logo and cover photo");
      const guideLocation = fieldEditor("Where do you coach?");
      const guideDescription = fieldEditor("Describe your coaching");
      const guideNameInput = guideName.getByRole("textbox", {
        name: "Public name",
      });
      const manualName = "Movement with Schedule Coach";
      const manualDescription =
        "Sessions focus on helping people move with more confidence.";
      const writesBeforeManual = usernameWrites.length;
      await expectSetupFrame(guideName, 2);
      await expect(guideName.getByRole("heading", { level: 2 })).toBeFocused();
      await expect(guideNameInput).toHaveValue("Schedule Coach");
      await guideNameInput.fill(" ");
      await expect(
        guideName.getByRole("button", { name: "Continue", exact: true }),
      ).toBeDisabled();
      await guideNameInput.fill(manualName);
      await expect(
        guideName
          .getByRole("complementary")
          .getByRole("heading", { name: manualName }),
      ).toBeVisible();
      await page.screenshot({
        path: path.join(output, `booking-site-guided-name-${width}.png`),
      });
      await guideName
        .getByRole("button", { name: "Continue", exact: true })
        .press("Enter");
      await expectSetupFrame(guideLink, 3);
      if (fault === "missing-profile") {
        await expect(
          guideLink.getByRole("textbox", { name: "Booking site username" }),
        ).toHaveValue("movement_with_schedule_coach");
      } else {
        await expect(
          guideLink
            .getByRole("complementary")
            .getByText("movx.club/@schedule_coach"),
        ).toBeVisible();
      }
      await guideLink
        .getByRole("button", { name: "Back to previous step" })
        .press("Enter");
      await expect(guideNameInput).toHaveValue(manualName);
      await guideName
        .getByRole("button", { name: "Continue", exact: true })
        .press("Enter");
      await guideLink
        .getByRole("button", { name: "Continue", exact: true })
        .press("Enter");
      await expectSetupFrame(guidePhotos, 4);
      await expect(
        guidePhotos.getByRole("complementary").locator("img"),
      ).toHaveCount(0);
      await expect(
        guidePhotos.getByRole("button", { name: "Continue", exact: true }),
      ).toBeDisabled();
      await guidePhotos
        .getByRole("button", { name: "Skip for now" })
        .press("Enter");
      await expectSetupFrame(guideLocation, 5);
      await expect(
        guideLocation.getByRole("textbox", { name: /Suggested address/ }),
      ).toHaveValue("");
      await guideLocation
        .getByRole("button", { name: "Continue", exact: true })
        .press("Enter");
      await expectSetupFrame(guideDescription, 6);
      const manualBio = guideDescription.getByRole("textbox", {
        name: "Description",
        exact: true,
      });
      await expect(manualBio).toHaveValue("");
      await expect(
        guideDescription.getByRole("button", { name: "Draft with AI" }),
      ).toBeDisabled();
      await manualBio.fill(manualDescription);
      await expect(
        guideDescription
          .getByRole("complementary")
          .getByText(manualDescription),
      ).toBeVisible();
      await expect(
        guideDescription.getByRole("button", { name: "Create booking site" }),
      ).toBeVisible();
      if (fault === "missing-profile") {
        await guideDescription
          .getByRole("button", { name: "Create booking site" })
          .press("Enter");
        const finish = fieldEditor("Finish your booking site");
        await expect(
          finish.getByRole("textbox", { name: "Public name" }),
        ).toHaveValue(manualName);
        await expect(
          finish.getByRole("textbox", { name: "Description" }),
        ).toHaveValue(manualDescription);
      }
      assert.equal(bookingSiteRequests, requestsBeforeManual);
      assert.equal(usernameWrites.length, writesBeforeManual);
      assert.equal(bannerSaves, 0);
      assert.equal(portraitSaves, 0);

      await open("/profile/coach?setup=import");
      await continueSetup.press("Enter");
      const website = importer.getByLabel("Website", { exact: true });
      const instagram = importer.getByLabel("Instagram", { exact: true });
      const importButton = importer.getByRole("button", {
        name: "Import details",
      });
      await expectSetupFrame(importer, 2);
      await expect(choicePreview).toHaveCount(0);
      await expect(importButton).toBeDisabled();
      await expect(website).toBeFocused();
      await page.screenshot({
        path: path.join(output, `booking-site-import-${width}.png`),
      });
      await website.fill("coach.example.com");
      const lookupPattern = "**/api/coach/booking-site-import";
      let releaseLookup;
      const lookupGate = new Promise((resolve) => {
        releaseLookup = resolve;
      });
      const delayedLookup = async (route) => {
        await lookupGate;
        await route.abort().catch(() => {});
      };
      await page.route(lookupPattern, delayedLookup);
      const beginLookup = page.waitForRequest((request) =>
        request.url().endsWith("/booking-site-import"),
      );
      await website.press("Enter");
      const pendingLookup = await beginLookup;
      await expect(importer.getByRole("status")).toContainText("Looking up");
      const cancelledLookup = page.waitForEvent("requestfailed", {
        predicate: (request) => request === pendingLookup,
      });
      await importer
        .getByRole("button", { name: "Back to setup options" })
        .press("Enter");
      releaseLookup();
      await cancelledLookup;
      await page.unroute(lookupPattern, delayedLookup);
      await expect(importMethod).toBeFocused();
      await expect(choicePreview).toBeVisible();
      await expect(importer).toHaveCount(0);
      await continueSetup.press("Enter");
      await expect(website).toHaveValue("coach.example.com");
      await expect(website).toBeFocused();
      await website.fill("");
      await page.keyboard.press("Tab");
      await expect(instagram).toBeFocused();
      await instagram.fill("@unavailable_studio");
      await instagram.press("Enter");
      await expect(importer.getByRole("alert")).toContainText(
        "Instagram import is unavailable",
        { timeout: 60000 },
      );

      await website.fill("http://coach.example.com");
      await instagram.fill("");
      await expect(importButton).toBeEnabled();
      await website.press("Enter");
      await expect(importedDetails.getByText("Imported Coach")).toBeVisible();
      await expect(
        importedDetails.getByText("Not available", { exact: true }),
      ).toHaveCount(2);
      await review
        .getByRole("button", { name: "Back to import links" })
        .press("Enter");
      await website.fill("");
      await instagram.fill(
        width === 1440
          ? "@fixture_studio"
          : "https://www.instagram.com/fixture_studio/",
      );
      await instagram.press("Enter");
      await expectSetupFrame(review, 6);
      await expect(
        review.getByRole("heading", {
          name: "Review imported details",
          exact: true,
        }),
      ).toBeFocused();
      await expect(importedDetails.getByText("Instagram Coach")).toBeVisible();
      if (fault === "missing-profile") {
        await expect(
          importedDetails.getByText("movx.club/@fixture_studio"),
        ).toBeVisible();
        await expect(
          preview.getByText("movx.club/@fixture_studio"),
        ).toBeVisible();
      }
      const suggestedLogo = importedDetails.getByRole("img", { name: "Logo" });
      await expect(suggestedLogo).toBeVisible();
      await expect(suggestedLogo).toHaveJSProperty("naturalWidth", 24);
      await expect(
        preview.getByRole("heading", { name: "Instagram Coach" }),
      ).toBeVisible();
      await expect(preview.locator("img")).toHaveJSProperty("naturalWidth", 24);
      await expect(
        importedDetails.getByText("Not available", { exact: true }),
      ).toHaveCount(2);
      await expect(
        review.getByText("Training location", { exact: true }),
      ).toHaveCount(0);
      await expect(
        review.getByText("Tempelhofer Feld — main entrance"),
      ).toHaveCount(0);
      await expect(
        review.getByText(/^Private coaching with deliberate practice/),
      ).toHaveCount(0);
      const detailsBox = await importedDetails.boundingBox();
      const previewBox = await preview.boundingBox();
      assert.ok(detailsBox && previewBox);
      if (width === 1440) {
        assert.ok(previewBox.x >= detailsBox.x + detailsBox.width);
      } else {
        assert.ok(previewBox.y >= detailsBox.y + detailsBox.height);
        await preview.scrollIntoViewIfNeeded();
      }
      await page.screenshot({
        path: path.join(output, `booking-site-review-${width}.png`),
      });
      await review
        .getByRole("button", { name: "Back to import links" })
        .press("Enter");
      await expect(instagram).toHaveValue(
        width === 1440
          ? "@fixture_studio"
          : "https://www.instagram.com/fixture_studio/",
      );

      if (fault === "hidden-profile") {
        await instagram.fill("@fixture_bio");
        await instagram.press("Enter");
        const bio = "Classes at 21 Source Street, Berlin.";
        await expect(importedDetails.getByText(bio)).toBeVisible();
        await expect(preview.getByText(bio)).toBeVisible();
        await expect(preview.locator("h4, .avatar")).toHaveCount(0);
        await expect(
          importedDetails.getByText("Not available", { exact: true }),
        ).toHaveCount(4);
        await expect(review.getByText("Schedule Coach")).toHaveCount(0);
        await expect(
          review.getByText("Training location", { exact: true }),
        ).toHaveCount(0);
        await review
          .getByRole("button", { name: "Back to import links" })
          .press("Enter");
      }

      await instagram.fill("");
      await expect(review).toHaveCount(0);
      await website.fill("https://www.instagram.com/fixture_studio/");
      await website.press("Enter");
      await expect(importer.getByRole("alert")).toContainText(
        "Enter a public website address",
      );
      await website.fill("coach.example.com");
      await instagram.fill("@fixture_studio");
      await website.press("Enter");
      await expect(review).toBeVisible();
      await expect(
        importedDetails.getByText("42 Main Street, Berlin"),
      ).toBeVisible();
      await expect(preview.getByText("42 Main Street, Berlin")).toBeVisible();
      await expect(
        preview.getByRole("heading", { name: "Imported Coach" }),
      ).toBeVisible();
      await expect(
        preview.getByText("Instagram classes for beginners."),
      ).toBeVisible();
      await expect(
        importedDetails.getByRole("img", { name: "Logo" }),
      ).toBeVisible();
      await expect(
        importedDetails.getByRole("img", { name: "Cover photo" }),
      ).toHaveJSProperty("naturalWidth", 320);
      await expect(
        preview.getByRole("img", { name: "Cover photo" }),
      ).toHaveJSProperty("naturalWidth", 320);
      await expect(
        review.getByText("Tempelhofer Feld — main entrance"),
      ).toHaveCount(0);
      assert.equal(publicUrlWrites.length, 0);
      await review
        .getByRole("button", { name: "Edit booking site link" })
        .press("Enter");
      const linkEditor = fieldEditor("Edit booking site link");
      if (fault === "missing-profile") {
        assert.equal(usernameWrites.length, 0);
        const username = linkEditor.getByRole("textbox", {
          name: "Booking site username",
        });
        const save = linkEditor.getByRole("button", { name: "Save username" });
        await expect(username).toHaveValue("coach");
        await expect(
          linkEditor
            .getByRole("complementary")
            .getByText("movx.club/@coach", { exact: true }),
        ).toBeVisible();
        await expect(username).toBeEnabled();
        await username.fill("taken_link");
        await save.click();
        await expect(linkEditor.getByRole("alert")).toContainText(
          "This username is taken",
        );
        await expect(username).toHaveValue("taken_link");
        await username.fill("fixture_bookings");
        await expect(
          linkEditor
            .getByRole("complementary")
            .getByText("movx.club/@fixture_bookings"),
        ).toBeVisible();
        await save.click();
        await expect(
          linkEditor.getByText("movx.club/@fixture_bookings").first(),
        ).toBeVisible();
        await expect(
          linkEditor.getByRole("button", { name: "Confirm public URL" }),
        ).toHaveCount(0);
        assert.deepEqual(
          usernameWrites.map(({ username }) => username),
          ["taken_link", "fixture_bookings"],
        );
      } else {
        await expect(
          linkEditor
            .getByRole("complementary")
            .getByText("movx.club/@schedule_coach"),
        ).toBeVisible();
        await linkEditor
          .getByRole("button", { name: "Change username", exact: true })
          .click();
        await expect(
          linkEditor.getByRole("textbox", { name: "Booking site username" }),
        ).toHaveValue("schedule_coach");
        await linkEditor
          .getByRole("textbox", { name: "Booking site username" })
          .fill("try_new_name");
        await linkEditor
          .getByRole("button", { name: "Cancel username change" })
          .click();
        await expect(
          linkEditor.getByRole("textbox", { name: "Booking site username" }),
        ).toHaveCount(0);
        assert.equal(usernameWrites.length, 2);
        await linkEditor
          .getByRole("button", { name: "Change username", exact: true })
          .click();
        await linkEditor
          .getByRole("textbox", { name: "Booking site username" })
          .fill("new_schedule_coach");
        await linkEditor.getByRole("button", { name: "Save username" }).click();
        await expect(
          linkEditor.getByRole("textbox", { name: "Booking site username" }),
        ).toHaveCount(0);
        const confirm = linkEditor.getByRole("button", {
          name: "Confirm public URL",
        });
        await expect(confirm).toBeDisabled();
        await linkEditor
          .getByRole("checkbox", {
            name: /I agree to make @new_schedule_coach/,
          })
          .check();
        await confirm.click();
        await expect(
          linkEditor.getByText("Public username confirmed.", { exact: false }),
        ).toBeVisible();
        assert.equal(publicUrlWrites.length, 1);
        assert.equal(usernameWrites.length, 3);
      }
      await linkEditor.getByRole("button", { name: "Done" }).click();
      await expect(
        review.getByRole("button", { name: "Edit booking site link" }),
      ).toBeFocused();

      const editedName = "Studio for a Stronger Berlin";
      const editedDescription =
        "Learn movement fundamentals with approachable training in Berlin.";
      const editedAddress = "8 Draft Street, Berlin";

      await review
        .getByRole("button", { name: "Edit public name" })
        .press("Enter");
      const nameEditor = fieldEditor("Edit public name");
      await nameEditor
        .getByRole("textbox", { name: "Public name" })
        .fill("Discard this name");
      await expect(
        nameEditor.getByRole("heading", { name: "Discard this name" }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(
        review.getByRole("button", { name: "Edit public name" }),
      ).toBeFocused();
      await expect(importedDetails.getByText("Imported Coach")).toBeVisible();
      await review
        .getByRole("button", { name: "Edit public name" })
        .press("Enter");
      await nameEditor
        .getByRole("textbox", { name: "Public name" })
        .fill(editedName);
      await nameEditor
        .getByRole("button", { name: "Save changes" })
        .press("Enter");
      await expect(
        preview.getByRole("heading", { name: editedName }),
      ).toBeVisible();

      await review.getByRole("button", { name: "Edit description" }).click();
      const descriptionEditor = fieldEditor("Edit description");
      const sourceDescription = descriptionEditor.getByRole("textbox", {
        name: "Description",
        exact: true,
      });
      const draftAction = descriptionEditor.getByRole("button", {
        name: "Draft with AI",
      });
      const descriptionPreview = descriptionEditor.getByRole("complementary");
      const undoDraft = descriptionEditor.getByRole("button", {
        name: "Undo AI draft",
      });
      const notes = descriptionEditor.getByRole("textbox", {
        name: /Notes for AI/,
      });
      const originalBio = "Instagram classes for beginners.";
      const generatedBio = "AI suggests a short description for this studio.";
      const countBefore = descriptionRequests.length;
      await expect(sourceDescription).toHaveValue(originalBio);
      assert.equal(descriptionRequests.length, countBefore);
      await notes.fill("Include beginner sessions in Berlin.");
      descriptionDraftState = "disabled";
      await draftAction.press("Enter");
      await expect(descriptionEditor.getByRole("alert")).toContainText(
        "AI drafting is disabled on this preview",
      );
      await expect(sourceDescription).toHaveValue(originalBio);
      descriptionDraftState = "budget";
      await draftAction.press("Enter");
      await expect(descriptionEditor.getByRole("alert")).toContainText(
        "monthly AI budget",
      );
      await expect(sourceDescription).toHaveValue(originalBio);
      assert.deepEqual(
        { ...descriptionRequests[countBefore], requestId: undefined },
        {
          name: editedName,
          description: originalBio,
          notes: "Include beginner sessions in Berlin.",
          requestId: undefined,
        },
      );

      descriptionDraftState = "ready";
      await draftAction.press("Enter");
      await expect(sourceDescription).toHaveValue(generatedBio);
      await expect(sourceDescription).toBeFocused();
      await expect(descriptionPreview.getByText(generatedBio)).toBeVisible();
      await expect(descriptionEditor.getByRole("textbox")).toHaveCount(2);
      await expect(descriptionEditor.getByRole("status")).toContainText(
        "AI draft added to your description",
      );
      await undoDraft.press("Enter");
      await expect(sourceDescription).toHaveValue(originalBio);
      await expect(descriptionPreview.getByText(originalBio)).toBeVisible();
      await expect(sourceDescription).toBeFocused();
      await expect(undoDraft).toHaveCount(0);

      await draftAction.press("Enter");
      await expect(sourceDescription).toHaveValue(generatedBio);
      if (width === 1440) {
        descriptionDraftState = "waiting";
        finishDescriptionDraft = undefined;
        await draftAction.press("Enter");
        await expect.poll(() => Boolean(finishDescriptionDraft)).toBe(true);
        await sourceDescription.fill(editedDescription);
        finishDescriptionDraft();
        await expect(descriptionEditor.getByRole("status")).toHaveCount(0);
      } else {
        await sourceDescription.fill(editedDescription);
      }
      await expect(sourceDescription).toHaveValue(editedDescription);
      await expect(undoDraft).toHaveCount(0);
      await expect(
        descriptionPreview.getByText(editedDescription),
      ).toBeVisible();
      await expect(
        descriptionEditor.getByText(`${editedDescription.length} / 1,200`),
      ).toBeVisible();
      await descriptionEditor
        .getByRole("button", { name: "Save changes" })
        .click();
      await expect(preview.getByText(editedDescription)).toBeVisible();

      if (width === 1440) {
        await review
          .getByRole("button", { name: "Edit description" })
          .press("Enter");
        descriptionDraftState = "waiting";
        finishDescriptionDraft = undefined;
        await draftAction.press("Enter");
        await expect(descriptionEditor.getByRole("status")).toContainText(
          "Drafting your description",
        );
        await expect(draftAction).toBeFocused();
        await expect(draftAction).toHaveAttribute("aria-disabled", "true");
        await expect.poll(() => Boolean(finishDescriptionDraft)).toBe(true);
        await page.keyboard.press("Escape");
        await expect(
          review.getByRole("button", { name: "Edit description" }),
        ).toBeFocused();
        finishDescriptionDraft();
        await review
          .getByRole("button", { name: "Edit description" })
          .press("Enter");
        await expect(undoDraft).toHaveCount(0);
        await expect(sourceDescription).toHaveValue(editedDescription);
        await descriptionEditor
          .getByRole("button", { name: "Back to import review" })
          .click();
      }

      await review.getByRole("button", { name: "Edit location" }).click();
      const locationEditor = fieldEditor("Edit location");
      await locationEditor
        .getByRole("textbox", { name: "Suggested address" })
        .fill(editedAddress);
      await locationEditor
        .getByRole("button", { name: "Save changes" })
        .click();
      await expect(preview.getByText(editedAddress)).toBeVisible();

      await review.getByRole("button", { name: "Edit cover photo" }).click();
      const photos = fieldEditor("Logo and cover photo");
      const photoPreview = photos.getByRole("complementary");
      const coverActions = photos.getByRole("group", {
        name: "Cover photo actions",
      });
      await coverActions.getByRole("button", { name: "Remove" }).press("Enter");
      await expect(
        photoPreview.getByRole("img", { name: "Cover photo" }),
      ).toHaveCount(0);
      await photos
        .getByRole("button", { name: "Back to import review" })
        .click();
      await expect(
        preview.getByRole("img", { name: "Cover photo" }),
      ).toHaveJSProperty("naturalWidth", 320);

      await review
        .getByRole("button", { name: "Edit logo", exact: true })
        .click();
      const logoActions = photos.getByRole("group", { name: "Logo actions" });
      await expect(logoActions).toBeVisible();
      await photos.getByLabel("Choose logo file").setInputFiles({
        name: "not-an-image.png",
        mimeType: "image/png",
        buffer: Buffer.from("invalid"),
      });
      await expect(logoActions.getByRole("alert")).toContainText(
        "could not be decoded",
      );
      await logoActions.getByRole("button", { name: "Remove" }).click();
      await expect(photoPreview.locator(".avatar img")).toHaveCount(0);
      const logoChooser = page.waitForEvent("filechooser");
      await logoActions
        .getByRole("button", { name: "Choose new photo" })
        .press("Enter");
      await (
        await logoChooser
      ).setFiles({
        name: "logo.png",
        mimeType: "image/png",
        buffer: replacementLogo,
      });
      await expect(photoPreview.locator(".avatar img")).toHaveJSProperty(
        "naturalWidth",
        512,
      );
      await photos
        .getByRole("button", { name: "Edit cover photo" })
        .press("Enter");
      await expect(coverActions).toBeVisible();
      if (fault === "hidden-profile")
        await photos.getByLabel("Choose cover photo file").setInputFiles({
          name: "cover.png",
          mimeType: "image/png",
          buffer: replacementCover,
        });
      await expect(
        photoPreview.getByRole("img", { name: "Cover photo" }),
      ).toHaveJSProperty(
        "naturalWidth",
        fault === "hidden-profile" ? 400 : 320,
      );
      await page.screenshot({
        path: path.join(output, `booking-site-photos-${width}.png`),
      });
      await photos.getByRole("button", { name: "Save changes" }).press("Enter");
      await expect(
        importedDetails.getByRole("img", { name: "Logo" }),
      ).toHaveJSProperty("naturalWidth", 512);
      assert.equal(portraitSaves, 0);
      assert.equal(bannerSaves, 0);
      await expect(page.locator('input[name="displayName"]')).toHaveCount(0);
      const stepByStep = review.getByRole("button", {
        name: "Edit step by step",
      });
      if (width === 1440) {
        await stepByStep.press("Enter");
        await expect(guideNameInput).toHaveValue(editedName);
        await guideNameInput.fill("A discarded wizard change");
        await page.keyboard.press("Escape");
        await expect(stepByStep).toBeFocused();
        await expect(importedDetails.getByText(editedName)).toBeVisible();
        await review
          .getByRole("button", { name: "Create booking site" })
          .click();
        const finish = fieldEditor("Finish your booking site");
        await expect(
          finish.getByRole("textbox", { name: "Public name" }),
        ).toHaveValue(editedName);
        await finish
          .getByRole("button", { name: "Enter address", exact: true })
          .press("Enter");
        await expect(
          finish.getByRole("textbox", { name: /^Street address/ }),
        ).toHaveValue(editedAddress);
        await finish
          .getByRole("textbox", { name: "Gym name", exact: true })
          .fill("Fixture training venue");
        await expect(
          finish.locator('input[name="bookingSiteLocations"]'),
        ).toHaveCount(0);
        const discipline = finish.getByRole("checkbox", { name: "Muay Thai" });
        await discipline.press("Space");
        await expect(discipline).toBeChecked();
        await finish
          .getByRole("button", { name: "Use map center" })
          .press("Enter");
        await finish
          .getByRole("button", { name: "Add to your gyms", exact: true })
          .click();
        await finish
          .getByRole("button", { name: "Create booking site" })
          .click();
      } else {
        const writesBeforeGuide = usernameWrites.length;
        await stepByStep.press("Enter");
        await expectSetupFrame(guideName, 2);
        await expect(guideNameInput).toHaveValue(editedName);
        await guideName
          .getByRole("button", { name: "Continue", exact: true })
          .press("Enter");
        await expect(
          guideLink
            .getByRole("complementary")
            .getByText("movx.club/@new_schedule_coach"),
        ).toBeVisible();
        await guideLink
          .getByRole("button", { name: "Continue", exact: true })
          .press("Enter");
        await expect(
          guidePhotos
            .getByRole("complementary")
            .getByRole("img", { name: "Cover photo" }),
        ).toHaveJSProperty("naturalWidth", 400);
        await guidePhotos
          .getByRole("button", { name: "Continue", exact: true })
          .press("Enter");
        await expect(
          guideLocation.getByRole("textbox", { name: /Suggested address/ }),
        ).toHaveValue(editedAddress);
        await guideLocation
          .getByRole("button", { name: "Continue", exact: true })
          .press("Enter");
        await expect(
          guideDescription.getByRole("textbox", {
            name: "Description",
            exact: true,
          }),
        ).toHaveValue(editedDescription);
        await expect(
          guideDescription.getByRole("button", { name: "Draft with AI" }),
        ).toBeEnabled();
        rejectNextBanner = true;
        await guideDescription
          .getByRole("button", { name: "Create booking site" })
          .press("Enter");
        const finish = fieldEditor("Finish your booking site");
        await expect(finish.getByRole("alert")).toContainText(
          "cover photo save",
        );
        assert.equal(
          (await page.context().cookies(base)).find(
            ({ name }) => name === "mov204-booking-site-public",
          )?.value,
          "0",
        );
        await finish.getByRole("button", { name: "Retry save" }).click();
        assert.equal(usernameWrites.length, writesBeforeGuide);
      }
      await expect(review).toHaveCount(0);
      const completed = fieldEditor("Your booking site is live");
      const published = completed.frameLocator(
        'iframe[title="Published booking page"]',
      );
      await expect(
        published.getByRole("heading", { name: editedName, exact: true }),
      ).toBeVisible({ timeout: 60000 });
      await expect(published.getByText(editedDescription)).toBeVisible();
      await expect(
        published.getByRole("img", { name: editedName + " coaching banner" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Profile details", exact: true }),
      ).toHaveCount(0);
      assert.equal(
        (await page.context().cookies(base)).find(
          ({ name }) => name === "mov204-booking-site-writes",
        )?.value,
        "1",
      );
      assert.equal(
        (await page.context().cookies(base)).find(
          ({ name }) => name === "mov204-booking-site-public",
        )?.value,
        "1",
      );
      await expect(
        completed.getByRole("link", { name: "View booking site" }),
      ).toHaveAttribute("href", "/coaches/schedule-coach");
      await expect(
        completed.getByText("Create your first session", { exact: true }),
      ).toBeVisible();
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      assert.equal(bannerSaves, fault === "missing-profile" ? 1 : 2);
      assert.equal(portraitSaves, fault === "missing-profile" ? 1 : 2);
      await completed
        .getByRole("link", { name: "Back to Get Started" })
        .click();
      await expect(page).toHaveURL(base + guideHref);
    }
    await page
      .context()
      .addCookies([
        { name: "mov204-booking-site-public", value: "0", url: base },
      ]);
    await open("/profile/coach?setup=import");
    await page
      .getByRole("button", { name: "Continue", exact: true })
      .press("Enter");
    await page.getByRole("button", { name: "Continue manually" }).click();
    await expect(
      page.getByRole("dialog", { name: "Add your website or Instagram" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("dialog", { name: "Name your booking site" }),
    ).toBeVisible();
    const api = base + "/api/coach/booking-site-import";
    assert.equal(
      (
        await page.request.post(api, {
          data: { url: "https://coach.example.com/" },
        })
      ).status(),
      403,
    );
    await cookie("signed-out");
    assert.equal(
      (
        await page.request.post(api, {
          headers: { origin: base },
          data: { url: "https://coach.example.com/" },
        })
      ).status(),
      401,
    );
    record(
      "desktop and mobile guided and imported setup, private draft, photo retry, public site and return to Get Started",
    );

    await cookie("owner");
    await open(guideHref);
    await cookie("other");
    await refresh();
    await expect(progress).toHaveCount(0);
    await expect(
      page.getByText("Your account or coach access changed.", { exact: false }),
    ).toBeVisible();
    for (const actor of ["athlete", "applicant", "rejected", "suspended"]) {
      await cookie(actor);
      await open("/coach");
      await expect(page).toHaveURL(base + "/coach");
      await expect(progress).toHaveCount(0);
      await expect(page.locator(".coach-activation-gate")).toBeVisible();
      await open(guideHref);
      await expect(progress).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "Get started", exact: true }),
      ).toHaveCount(0);
      await expect(
        page
          .getByRole("navigation", { name: "Mobile navigation" })
          .getByRole("link", { name: "Home", exact: true }),
      ).toHaveCount(actor === "suspended" ? 0 : 1);
    }
    await cookie("signed-out");
    await open("/coach");
    assert.equal(new URL(page.url()).searchParams.get("returnTo"), "/coach");
    await open("/coach?view=schedule");
    const continuation = new URL(
      new URL(page.url()).searchParams.get("returnTo"),
      base,
    );
    assert.equal(continuation.pathname, "/coach");
    assert.equal(continuation.searchParams.get("view"), "schedule");
    await open(guideHref);
    assert.equal(new URL(page.url()).searchParams.get("returnTo"), guideHref);
    await expect(progress).toHaveCount(0);
    await cookie("owner", "workspace-unavailable");
    await open(guideHref);
    await expect(
      page.getByRole("heading", {
        name: "We couldn’t verify your coach workspace right now.",
      }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Try again" })).toHaveAttribute(
      "href",
      guideHref,
    );
    await expect(progress).toHaveCount(0);
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    record(
      "guide fails closed on account change, insufficient access and unavailable workspace without writes",
    );
    if (guideOnly) {
      success = true;
      break rehearsal;
    }
    await cookie();
  }
  if (refreshOnly) {
    await cookie();
    for (const width of [1440, 375, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await open("/coach/session-types");
      const editType = page
        .locator(".session-type-card")
        .getByRole("button", { name: "Edit", exact: true })
        .first();
      await expect(editType).toBeEnabled();
      await expect(
        page.getByRole("button", { name: "Reload catalog", exact: true }),
      ).toHaveCount(0);
      const beforeReturn = catalogReads,
        beforeWrites = catalogCommands.length;
      await returnToVisiblePage(page);
      await expect.poll(() => catalogReads).toBe(beforeReturn + 1);
      await expect(editType).toBeEnabled();
      assert.equal(catalogCommands.length, beforeWrites);
      await editType.click();
      await page
        .getByLabel("Name", { exact: true })
        .fill("Retained catalog draft");
      const drafting = catalogReads;
      await returnToVisiblePage(page);
      await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
        "Retained catalog draft",
      );
      assert.equal(catalogReads, drafting);
      await page
        .getByRole("button", { name: "Save type", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Retry the same save", exact: true }),
      ).toBeVisible();
      const unknown = catalogCommands.at(-1),
        pendingReads = catalogReads;
      await returnToVisiblePage(page);
      assert.equal(catalogReads, pendingReads);
      await page
        .getByRole("button", { name: "Retry the same save", exact: true })
        .click();
      await expect.poll(() => catalogCommands.length).toBe(beforeWrites + 2);
      assert.deepEqual(catalogCommands.at(-1), unknown);
      failCatalog = true;
      await open("/coach/session-types");
      await expect(
        page.getByRole("button", { name: "Try again", exact: true }),
      ).toBeVisible();
      failCatalog = false;
      await page
        .getByRole("button", { name: "Try again", exact: true })
        .click();
      await expect(editType).toBeEnabled();
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      await page.screenshot({
        path: path.join(output, `catalog-refresh-${width}.png`),
      });
      record(
        `${width}px catalog: no normal reload, one return GET, retained draft/unknown command and contextual failed-read retry`,
      );
    }
    assert.equal(catalogCommands.length, 6);
  }
  if (!refreshOnly) {
    const tabs = [
      ["Schedule", "/coach?view=schedule&section=calendar"],
      ["Availability", "/coach?view=bookings&section=availability"],
      ["Appointment types", "/coach/session-types"],
      ["Book a client", "/coach/bookings/new"],
    ];
    const bookingTabs = [
      ["Booked appointments", "/coach?view=bookings"],
      [
        "Appointment requests, 55 pending",
        "/coach?view=bookings&section=requests",
      ],
      tabs[3],
    ];
    for (const width of [1440, 375, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await open(tabs[0][1]);
      await expect(
        page.getByRole("heading", { name: "Calendar", exact: true }),
      ).toBeVisible();
      await expect(nav()).toHaveCount(0);
      for (const [group, primary] of [
        [[tabs[2], ...bookingTabs, tabs[1]], "Appointments"],
      ]) {
        let reference;
        await open(group[0][1]);
        for (const [index, [name, href]] of group.entries()) {
          if (index) {
            await nav().getByRole("link", { name, exact: true }).focus();
            await page.keyboard.press("Enter");
            await page.waitForURL(base + href);
          }
          await expect(nav().locator('[aria-current="page"]')).toHaveCount(1);
          await expect(
            nav().getByRole("link", { name, exact: true }),
          ).toHaveAttribute("aria-current", "page");
          assert.equal(await nav().getByRole("link").count(), 5);
          await expect(
            page.getByRole("heading", {
              level: 1,
              name: "Run your coaching week.",
            }),
          ).toBeVisible();
          assert.equal(await page.locator("main h1").count(), 1);
          await expect(
            page
              .getByRole("navigation", {
                name: width > 760 ? "Main navigation" : "Mobile navigation",
                exact: true,
              })
              .getByRole("link", { name: primary, exact: true }),
          ).toHaveAttribute("aria-current", "page");
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          );
          const frame = await page
              .locator(".coach-workspace-header")
              .boundingBox(),
            bar = await nav().boundingBox();
          assert.ok(frame && bar);
          if (reference)
            for (const key of ["x", "y", "width", "height"])
              assert.ok(
                Math.abs(frame[key] - reference[key]) < 1,
                `${width} ${name} header ${key}`,
              );
          reference = frame;
          if (name === "Booked appointments") {
            await expect(page.locator("#client-bookings")).toBeVisible();
            await expect(page.locator("#booking-requests")).toHaveCount(0);
          }
          if (name.startsWith("Appointment requests")) {
            await expect(page.locator("#booking-requests")).toBeVisible();
            await expect(page.locator("#client-bookings")).toHaveCount(0);
          }
          await page.screenshot({
            path: path.join(
              output,
              `${width}-${name.replaceAll(" ", "-")}.png`,
            ),
            fullPage: true,
          });
        }
        await page.goBack({ waitUntil: "networkidle" });
        await expect(
          nav().getByRole("link", { name: group.at(-2)[0], exact: true }),
        ).toHaveAttribute("aria-current", "page");
        await page.goForward({ waitUntil: "networkidle" });
        await expect(
          nav().getByRole("link", { name: group.at(-1)[0], exact: true }),
        ).toHaveAttribute("aria-current", "page");
      }
      record(
        `${width}px ordered Calendar/Appointment sections, default sessions, one panel, active primary, frame, keyboard, history, overflow`,
      );
    }
    const occurrence = "20800000-0000-4000-8000-000000000001";
    for (const href of [
      `/coach?view=bookings&occurrence=${occurrence}#coach-occurrence-${occurrence}`,
      `/coach?view=bookings&section=requests&occurrence=${occurrence}#coach-occurrence-${occurrence}`,
      "/coach?view=bookings#booking-requests",
    ]) {
      await open(href);
      await expect(page.locator("#booking-requests")).toBeVisible();
      await expect(
        nav().getByRole("link", {
          name: "Appointment requests, 55 pending",
          exact: true,
        }),
      ).toHaveAttribute("aria-current", "page");
    }
    for (const action of ["Decline", "Accept", "Close occurrence"]) {
      await page.context().clearCookies({ name: /^mov208-/ });
      await open(bookingTabs[1][1]);
      if (action === "Close occurrence")
        await page
          .getByRole("button", { name: "Close this occurrence", exact: true })
          .click();
      await page.getByRole("button", { name: action, exact: true }).click();
      await expect(
        nav().getByRole("link", {
          name: "Appointment requests, 54 pending",
          exact: true,
        }),
      ).toBeVisible();
    }
    await page.context().clearCookies({ name: /^mov208-/ });
    for (const fault of ["count-unavailable", "queue-unavailable"]) {
      await cookie("owner", fault);
      await open(bookingTabs[1][1]);
      if (fault === "count-unavailable")
        await expect(
          nav().getByRole("link", {
            name: "Appointment requests, pending count unavailable",
            exact: true,
          }),
        ).toBeVisible();
      else {
        await expect(
          nav().getByRole("link", {
            name: "Appointment requests, 55 pending",
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          page.getByText("Your request queue cannot be verified right now.", {
            exact: true,
          }),
        ).toBeVisible();
      }
    }
    await cookie("suspended");
    await open(bookingTabs[0][1]);
    await expect(nav()).toBeVisible();
    await expect(page.locator("#client-bookings")).toBeVisible();
    await open(bookingTabs[1][1]);
    await expect(nav()).toBeVisible();
    await cookie("other");
    await refresh();
    await expect(nav()).toHaveCount(0);
    await cookie();
    record(
      "legacy/explicit request links, three decision refreshes, independent read failures, suspended history and owner fencing",
    );
    for (const [, href] of tabs.slice(2)) {
      await open(href);
      await expect(nav()).toBeVisible();
    }
    await open(`/coach/bookings/new?externalClientId=${id}`);
    await expect(page.getByLabel("Athlete", { exact: true })).toHaveValue(
      "external",
    );
    await expect(
      page.getByLabel("External athlete", { exact: true }),
    ).toHaveValue(id);
    await page
      .getByRole("button", { name: "Start · Berlin time", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page
      .getByRole("button", {
        name: "Cancel date and time selection",
        exact: true,
      })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    record(
      "direct links, saved external-client handoff and actual date-picker cancel remain usable",
    );
    const picker = () =>
      page.getByRole("region", {
        name: "External athlete selection",
        exact: true,
      });
    const addClient = () =>
      picker().getByRole("button", {
        name: "Add a new external athlete",
        exact: true,
      });
    const closeClient = () =>
      picker().getByRole("button", {
        name: "Close new athlete form",
        exact: true,
      });
    const manageClients = () =>
      picker().getByRole("link", {
        name: "Manage external athletes",
        exact: true,
      });
    for (const width of [1440, 375, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 1000 });
      emptyClients = true;
      await open(tabs[3][1]);
      await page
        .getByLabel("Athlete", { exact: true })
        .selectOption("external");
      await expect(
        picker().getByText(
          "No saved external athletes yet. Add your first athlete to get started.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(addClient()).toHaveAttribute("aria-expanded", "false");
      await expect(manageClients()).toHaveAttribute(
        "href",
        "/coach/athletes/external",
      );
      for (const action of [addClient(), manageClients()]) {
        await action.scrollIntoViewIfNeeded();
        await expect(action).toBeVisible();
        const box = await action.boundingBox();
        assert.ok(
          box && box.height >= 44 && box.x >= 0 && box.x + box.width <= width,
        );
        const contrast = await action.evaluate((el) => {
          const css = getComputedStyle(el);
          const lum = (s) => {
            const rgb = s
              .match(/[\d.]+/g)
              .slice(0, 3)
              .map(Number)
              .map((v) => {
                v /= 255;
                return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
              });
            return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
          };
          const a = lum(css.color),
            b = lum(css.backgroundColor);
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        });
        assert.ok(contrast >= 4.5, `action contrast ${contrast}`);
      }
      await addClient().focus();
      await page.keyboard.press("Enter");
      await expect(page.getByLabel("Name", { exact: true })).toBeFocused();
      assert.equal(
        await page.locator("form form").count(),
        0,
        "Contact and booking forms must remain separate",
      );
      await expect(closeClient()).toHaveAttribute("aria-expanded", "true");
      await closeClient().scrollIntoViewIfNeeded();
      await expect(closeClient()).toBeVisible();
      await page.screenshot({
        path: path.join(output, `${width}-external-client-actions.png`),
        fullPage: true,
      });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await closeClient().click();
      await expect(addClient()).toBeFocused();
      await expect(page.getByLabel("Name", { exact: true })).toHaveCount(0);
      record(
        `${width}px visible external-client actions,4.5 contrast,44px targets, empty help, keyboard expansion/focus/close`,
      );
    }
    emptyClients = false;
    await page.setViewportSize({ width: 375, height: 1000 });
    await open(`/coach/bookings/new?externalClientId=${id}`);
    await addClient().click();
    await page.getByLabel("Name", { exact: true }).fill("New picker client");
    const saveClient = page.getByRole("button", {
      name: "Save customer",
      exact: true,
    });
    await saveClient.scrollIntoViewIfNeeded();
    await expect(saveClient).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: path.join(output, "375-external-client-save.png"),
      fullPage: false,
    });
    await expect
      .poll(
        () =>
          saveClient.evaluate((el) => {
            const box = el.getBoundingClientRect();
            const hit = document.elementFromPoint(
              box.x + box.width / 2,
              box.y + box.height / 2,
            );
            return hit === el || el.contains(hit);
          }),
        { timeout: 15000 },
      )
      .toBe(true);
    await saveClient.click();
    await expect(
      page.getByRole("button", { name: "Retry exact save", exact: true }),
    ).toBeVisible();
    await expect(closeClient()).toBeDisabled();
    await expect(manageClients()).toHaveAttribute("aria-disabled", "true");
    await expect(
      page.getByLabel("External athlete", { exact: true }),
    ).toBeDisabled();
    const pendingUrl = page.url();
    await manageClients().dispatchEvent("click");
    assert.equal(page.url(), pendingUrl);
    clientSave = "ready";
    await page
      .getByRole("button", { name: "Retry exact save", exact: true })
      .click();
    await expect(
      page.getByLabel("External athlete", { exact: true }),
    ).toHaveValue("20700000-0000-4000-8000-000000000001");
    await expect(
      page.getByLabel("External athlete", { exact: true }),
    ).toBeFocused();
    await expect(addClient()).toBeEnabled();
    await expect(manageClients()).not.toHaveAttribute("aria-disabled", "true");
    assert.equal(clientWrites.length, 2);
    assert.deepEqual(clientWrites[1], clientWrites[0]);
    moreClients = true;
    await open(`/coach/bookings/new?externalClientId=${id}`);
    await picker()
      .getByRole("button", { name: "Load more athletes", exact: true })
      .click();
    await expect(
      picker().getByText("More athletes could not be loaded. Try again.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(addClient()).toBeEnabled();
    await expect(manageClients()).toBeVisible();
    moreClients = false;
    record(
      "external-client unknown save retains exact retry,blocks conflicting navigation,selects saved athlete; paging errors preserve actions",
    );
    failOptions = true;
    await open(tabs[3][1]);
    await expect(
      page.getByRole("status").filter({
        hasText:
          "Coach scheduling options are unavailable. Check your access and reload.",
      }),
    ).toBeVisible();
    await expect(nav()).toBeVisible();
    failOptions = false;
    failCatalog = true;
    await open(tabs[2][1]);
    await expect(
      page.getByText("Session types could not be loaded. Try again.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(nav()).toBeVisible();
    failCatalog = false;
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(
      page
        .locator(".session-type-card")
        .getByRole("button", { name: "Edit", exact: true })
        .first(),
    ).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Reload catalog", exact: true }),
    ).toHaveCount(0);
    record(
      "catalog/options errors retain shared navigation and contextual retry restores the catalog",
    );
    await open(tabs[2][1]);
    await page
      .locator(".session-type-card")
      .getByRole("button", { name: "Edit", exact: true })
      .first()
      .click();
    await page
      .getByLabel("Name", { exact: true })
      .fill("Retained layout draft");
    await returnToVisiblePage(page);
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
      "Retained layout draft",
    );
    await cookie("owner", "checking");
    await refresh();
    await expect(
      page.getByText(
        "Verifying coach access. Your workspace is hidden until access can be checked.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.locator(".coach-workspace-header")).toBeHidden();
    await cookie();
    await refresh();
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
      "Retained layout draft",
    );
    for (const actor of ["other", "dataset", "athlete", "signed-out"]) {
      await cookie();
      await open(tabs[2][1]);
      await page
        .locator(".session-type-card")
        .getByRole("button", { name: "Edit", exact: true })
        .first()
        .click();
      await page
        .getByLabel("Name", { exact: true })
        .fill("Must clear on access change");
      await cookie(actor);
      await refresh();
      await expect(page.locator(".coach-workspace-header")).toHaveCount(0);
      await expect(page.getByLabel("Name", { exact: true })).toHaveCount(0);
    }
    record(
      "temporary verification hides owner data/retains draft; account/dataset/access/sign-out remove it",
    );
    for (const fault of ["hidden-profile", "missing-profile"]) {
      await cookie("owner", fault);
      await open(tabs[2][1]);
      await expect(
        page
          .locator(".session-type-card")
          .getByRole("button", { name: "Edit", exact: true })
          .first(),
      ).toBeEnabled();
      await expect(nav()).toBeVisible();
    }
    for (const actor of ["applicant", "suspended", "athlete"]) {
      await cookie(actor);
      for (const [, href] of tabs.slice(2)) {
        await open(href);
        if (actor === "suspended" && href === "/coach/session-types") {
          await expect(page).toHaveURL(base + "/coach?view=bookings");
          await expect(nav()).toBeVisible();
        } else {
          await expect(nav()).toHaveCount(0);
        }
        await expect(page.locator(".schedule-tab-content")).toHaveCount(0);
        await expect(page.locator(".coach-activation-gate")).toBeVisible();
      }
    }
    await cookie("owner", "workspace-unavailable");
    await open(tabs[3][1]);
    await expect(
      page.getByRole("heading", {
        name: "We couldn’t verify your coach workspace right now.",
      }),
    ).toBeVisible();
    await expect(nav()).toHaveCount(0);
    await cookie("signed-out");
    await open(`/coach/bookings/new?externalClientId=${id}`);
    assert.equal(new URL(page.url()).pathname, "/sign-in");
    assert.equal(
      new URL(page.url()).searchParams.get("returnTo"),
      `/coach/bookings/new?externalClientId=${id}`,
    );
    await cookie("owner", "workspace-forbidden");
    await open(tabs[2][1]);
    assert.equal(new URL(page.url()).pathname, "/sign-in");
    assert.equal(new URL(page.url()).searchParams.get("reason"), "forbidden");
    record(
      "hidden/missing-profile preparation preserved; non-coach/suspended/guest/unavailable/forbidden gates fail closed",
    );
    await cookie();
    for (const href of [`/coach/sessions/${id}`, `/sessions/${id}`]) {
      await open(href);
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: "Session details",
          exact: true,
        }),
      ).toBeVisible();
      await expect(nav()).toHaveCount(0);
      await expect(
        page.getByRole("link", {
          name: href.startsWith("/coach/") ? "← Appointments" : "← Bookings",
          exact: true,
        }),
      ).toBeVisible();
    }

    const rosterCheck = spawn(
      process.execPath,
      ["scripts/rehearse-coach-athletes-ui.mjs"],
      { cwd: root, stdio: "inherit" },
    );
    const rosterExit = await new Promise((resolve, reject) => {
      rosterCheck.once("error", reject);
      rosterCheck.once("close", resolve);
    });
    assert.equal(rosterExit, 0, "Unified My athletes rehearsal");
    record(
      "unified My athletes uses its maintained actual-route roster/recovery rehearsal",
    );
  }

  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  record("no unexpected mutation requests or browser errors");
  success = true;
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    const closed = new Promise((r) => server.once("exit", r));
    server.kill("SIGTERM");
    await closed;
  }
  await rm(checkout, { recursive: true, force: true });
  await writeFile(path.join(output, "server.log"), log);
  await writeFile(
    path.join(output, "results.json"),
    JSON.stringify(
      {
        success,
        checks,
        errors,
        writes,
        clientWrites,
        ownedCheckoutRemoved: true,
        noDatabaseOrHostedAuth: true,
      },
      null,
      2,
    ),
  );
}

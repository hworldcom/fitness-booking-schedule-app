// MOV-303: all fixtures exist only in the caller's owned disposable source/Auth/SQL stack.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";

export async function prepareAssistantIntegration({
  checkout,
  database,
  dbUrl,
  appEnv,
  secrets,
  base,
  stageOne = false,
  voice = false,
}) {
  assert.equal(new URL(dbUrl).port, "55422");
  assert.equal(base, "http://localhost:3169");
  const password = randomUUID(),
    controlSecret = randomUUID(),
    typeId = randomUUID(),
    policy = randomUUID(),
    scopeKey = Buffer.alloc(32, 9).toString("base64");
  secrets.push(
    password,
    controlSecret,
    scopeKey,
    "fixture-never-real-openai-key",
  );
  await database.unsafe(
    `create role qa_budget login password '${password}' nosuperuser nocreatedb nocreaterole nobypassrls inherit in role app_ai_budget_worker`,
  );
  const worker = new URL(dbUrl);
  worker.username = "qa_budget";
  worker.password = password;
  const [control] = await database`select * from app.ai_budget_control`;
  const basis = {
    enabled: true,
    environment: "local",
    provider: "openai",
    model: "gpt-6-luna",
    tier: "standard",
    currency: "USD",
    features: "text-tokens",
    inputPerMillion: 1,
    outputPerMillion: 1,
    eurPerCurrencyUnit: 1,
    extrasMultiplierPpm: 1000000,
    fixedNanoeur: 0,
    monthlyOverheadNanoeur: 0,
    validUntil: new Date(Date.now() + 23 * 3600000).toISOString(),
    reviewReference: "fictional-only-no-real-price",
    fxReference: "fixture-fx-bound",
    extrasReference: "fixture-all-extras",
    fundingReference: "fixture-no-funding",
    topologyReference: "fixture-one-owned-stack",
  };
  await database`select app.set_ai_budget_policy(${policy}::uuid,0,${database.json(basis)}::jsonb)`;
  let audioPolicy;
  if (voice) {
    audioPolicy = randomUUID();
    const terms = {
      enabled: true,
      textPolicyId: policy,
      provider: "openai",
      model: "gpt-transcribe",
      tier: "standard",
      currency: "USD",
      features: "transcription-duration",
      pricePerMinute: 0.0045,
      fixedNanoeur: 0,
      validUntil: basis.validUntil,
      reviewReference: "MOV-305 fictional audio pricing only",
    };
    await database`select app.set_ai_audio_policy(${audioPolicy}::uuid,0,${database.json(terms)}::jsonb)`;
    Object.assign(appEnv, {
      MOVX_ASSISTANT_VOICE_ENABLED: "true",
      MOVX_ASSISTANT_AUDIO_POLICY_ID: audioPolicy,
    });
  }
  Object.assign(appEnv, {
    MOVX_ASSISTANT_ENABLED: "true",
    MOVX_ASSISTANT_PROVIDER: "openai",
    MOVX_ASSISTANT_MODEL: "gpt-6-luna",
    MOVX_ASSISTANT_PROFILES: randomUUID(),
    MOVX_ASSISTANT_SCOPE_KEY: scopeKey,
    MOVX_ASSISTANT_ENVIRONMENT: "local",
    MOVX_ASSISTANT_AUTHORITY_ID: control.authority_id,
    MOVX_ASSISTANT_POLICY_ID: policy,
    AI_BUDGET_WORKER_DATABASE_URL: worker.href,
    OPENAI_API_KEY: "fixture-never-real-openai-key",
    MOVX_ASSISTANT_ACTIVATION_REVIEW: "fixture-review",
    MOVX_ASSISTANT_DATA_REVIEW: "fixture-data-review",
  });
  await database.unsafe(`create function app._qa_assistant_receipt(operation uuid) returns jsonb language plpgsql security definer set search_path='' as $$
  declare answer jsonb; begin
   if not app.authorized_actor_context_valid(null,null,null) then raise exception 'denied' using errcode='42501';end if;
   select result into answer from app.coach_session_type_commands where command_id=operation and run_id=current_setting('app.current_run_id')::uuid and coach_profile_id=current_setting('app.current_profile_id')::uuid;return answer;
  end $$;alter function app._qa_assistant_receipt(uuid) owner to app_owner;revoke all on function app._qa_assistant_receipt(uuid) from public;grant execute on function app._qa_assistant_receipt(uuid) to app_runtime;`);
  const files = {
    "src/server/db/assistant/qa-receipt.ts": `import "server-only";import {sql} from "drizzle-orm";import {withAuthorizedActor} from "@/server/authorization/service";
export async function receipt(operation:string){const r=await withAuthorizedActor(tx=>tx.execute<{value:unknown}>(sql\`select app._qa_assistant_receipt(\${operation}::uuid) value\`));return r.status==="authorized"?r.value[0]?.value:null;}`,
    "src/server/assistant/qa-fixture.ts": `import "server-only";import {coachSessionTypes} from "@/server/coaches/session-type-service";import {receipt} from "@/server/db/assistant/qa-receipt";import type {AssistantTool} from "./contracts";import {createLocationAddressLookup} from "@/server/location-addresses";import {createLocationAddressSearch} from "@/server/location-address-search";
const root=globalThis as typeof globalThis&{__qaAssistant?:{mode:string;calls:number;lost:boolean;addressMode?:string;addressCalls?:number;addressSearchMode?:string;addressSearchCalls?:number;tool?:{name:string;args:Record<string,unknown>};tools?:{name:string;args:Record<string,unknown>}[]}};
export const qa=root.__qaAssistant??=( {mode:"read",calls:0,lost:false} );
export const qaLocationAddresses=createLocationAddressLookup({key:()=>qa.addressMode==="unconfigured"?undefined:"fixture_geoapify_key_"+(qa.addressMode??"ok"),transport:async(input)=>{qa.addressCalls=(qa.addressCalls??0)+1;const u=new URL(String(input));if(u.origin!=="https://api.geoapify.com"||u.pathname!=="/v1/geocode/reverse")throw Error("Unexpected address endpoint");if(qa.addressMode==="unavailable"||(qa.addressMode==="partial"&&qa.addressCalls===2))return new Response(null,{status:429});if(qa.addressMode==="empty"||(qa.addressMode==="partial"&&qa.addressCalls>2))return Response.json({results:[]});return Response.json({results:[{lat:Number(u.searchParams.get("lat")),lon:Number(u.searchParams.get("lon")),street:"Fictional QA Street",housenumber:qa.addressMode==="nohouse"?undefined:"12",city:"Berlin",country:"Germany",result_type:qa.addressMode==="nohouse"?"street":"building"}]});}});
export const qaLocationAddressSearch=createLocationAddressSearch({key:()=>qa.addressSearchMode==="unconfigured"?undefined:"fixture_forward_geoapify_key",transport:async(input)=>{qa.addressSearchCalls=(qa.addressSearchCalls??0)+1;const u=new URL(String(input));if(u.origin!=="https://api.geoapify.com"||u.pathname!=="/v1/geocode/search")throw Error("Unexpected forward endpoint");if(qa.addressSearchMode==="unavailable")return new Response(null,{status:429});if(qa.addressSearchMode==="empty")return Response.json({features:[]});const other=u.searchParams.get("text")?.includes("Prenzlauer");const point=other?[13.42,52.53]:[13.41,52.52];const feature=(alternate=false)=>({type:"Feature",geometry:{type:"Point",coordinates:alternate?[point[0]+0.001,point[1]]:point},properties:{place_id:alternate?"alternate":"selected",formatted:other?"Prenzlauer Allee 11, 10405 Berlin, Germany":alternate?"Spandauer Straße 14, 10178 Berlin, Germany":"Spandauer Straße 4, 10178 Berlin, Germany",street:other?"Prenzlauer Allee":"Spandauer Straße",city:"Berlin",country_code:"de",result_type:"building"}});return Response.json({features:qa.addressSearchMode==="ambiguous"?[feature(),feature(true)]:[feature()]});}});
export const qaTools:readonly AssistantTool[]=[{definition:{name:"qa_session_type",description:"Owned fixture session type",parameters:{type:"object",properties:{},required:[],additionalProperties:false}},mutation:true,parse:v=>JSON.stringify(v)==="{}"?{}:null,allowed:r=>["Create fixture type","Edit fixture type"].includes(r.messages.at(-1)?.text??""),
bind:async(_p,_a,operationId)=>{const editing=qa.mode==="lost";const r=await coachSessionTypes({commandId:operationId,action:"save",id:${JSON.stringify(typeId)},expectedRevision:editing?1:-1,format:"private",name:editing?"Assistant QA edited":"Assistant QA created",description:"Disposable assistant fixture only",color:"#123456",durationMinutes:60,defaultLocationId:null,bookable:false});
if(r.status!=="saved")return {state:r.status==="conflict"?"conflict":"unknown",operationId};const t=r.types.find(t=>t.id===${JSON.stringify(typeId)});if(!t)return {state:"unknown",operationId};if(editing&&!qa.lost){qa.lost=true;throw Error("fixture committed response lost");}return {state:"committed",operationId,target:t.id,revision:t.revision};},
recover:async(_p,_a,operationId)=>{const r=await receipt(operationId);if(!Array.isArray(r)||!r[0])return {state:"unknown",operationId};const t=r[0] as {id:string;revision:number};return {state:"committed",operationId,target:t.id,revision:t.revision};},execute:async()=>{throw Error("fixture binding already executed atomically");}}];`,
    "src/server/assistant/providers/qa-wire.ts": `import "server-only";import {qa} from "../qa-fixture";
export const qaFetch:typeof fetch=async(_url,init)=>{if(String(_url)==="https://api.openai.com/v1/responses/input_tokens")return Response.json({object:"response.input_tokens",input_tokens:4096});if(!String(init?.body).includes('"store":false'))throw Error("fixture retention contract");qa.calls++;if(qa.mode==="unknown")return new Response('data: {"type":"response.output_text.delta","delta":"draft"}\\n\\n',{headers:{"content-type":"text/event-stream"}});
const prepared=qa.tool??qa.tools?.shift();qa.tool=undefined;const write=["write","lost"].includes(qa.mode);const output=prepared?[{type:"function_call",status:"completed",call_id:"call_"+qa.calls,name:prepared.name,arguments:JSON.stringify(prepared.args)}]:write?[{type:"function_call",status:"completed",call_id:"call_"+qa.calls,name:"qa_session_type",arguments:"{}"}]:[];
const data={type:"response.completed",response:{id:"resp_"+qa.calls,model:"gpt-6-luna",service_tier:"default",status:"completed",usage:{input_tokens:10,output_tokens:5},output}};return new Response("data: "+JSON.stringify(data)+"\\n\\n",{headers:{"content-type":"text/event-stream"}});};`,
    "src/app/api/qa-assistant/route.ts": `import {qa,qaTools} from "@/server/assistant/qa-fixture";import {assistantConfig} from "@/server/assistant/config";import {assistantDependencies${stageOne ? ",qaResetPressure" : ""}} from "@/server/assistant/service";import {verifyAssistantTool} from "@/server/assistant/runtime";import {assistantUuid} from "@/domain/assistant";
export const dynamic="force-dynamic";export async function GET(r:Request){return r.headers.get("x-qa-assistant")===${JSON.stringify(controlSecret)}?Response.json({calls:qa.calls,mode:qa.mode,addressCalls:qa.addressCalls??0,addressSearchCalls:qa.addressSearchCalls??0}):new Response(null,{status:404});}
export async function POST(r:Request){if(r.headers.get("x-qa-assistant")!==${JSON.stringify(controlSecret)})return new Response(null,{status:404});const b=await r.json();if(["ok","ambiguous","empty","unconfigured","unavailable"].includes(b.addressSearchMode)){qa.addressSearchMode=b.addressSearchMode;qa.addressSearchCalls=0;}if(["ok","partial","empty","unavailable","unconfigured","nohouse"].includes(b.addressMode)){qa.addressMode=b.addressMode;qa.addressCalls=0;}if(b.profile&&assistantUuid(b.profile))process.env.MOVX_ASSISTANT_PROFILES=b.profile;if(b.mode&&["read","write","lost","unknown"].includes(b.mode)){qa.mode=b.mode;qa.lost=false;}if(b.policy&&assistantUuid(b.policy))process.env.MOVX_ASSISTANT_POLICY_ID=b.policy;
${stageOne ? 'if(b.tool&&typeof b.tool.name==="string"&&b.tool.args){qa.tool=b.tool;qa.tools=undefined;qaResetPressure();}' : ""}
${stageOne ? "if(Array.isArray(b.tools)&&b.tools.length>0&&b.tools.length<=3){qa.tools=b.tools;qa.tool=undefined;qaResetPressure();}" : ""}
if(b.action){try{const config=assistantConfig()!;const deps=assistantDependencies(config);const principal=await deps.authorize(b.scope);const value=b.action==="verify"?await verifyAssistantTool({scope:b.scope,tool:"qa_session_type",operationId:b.operationId,args:{}},deps,r.signal):await qaTools[0].bind!(principal,{},b.operationId);return Response.json(value);}catch{return new Response(null,{status:403});}}
return Response.json({ready:true});}`,
  };
  if (voice) {
    files["src/server/assistant/providers/qa-audio-wire.ts"] =
      `import "server-only";
const root=globalThis as typeof globalThis&{__qaAudio?:{calls:number;mode:string;text:string}};
export const qaAudio=root.__qaAudio??={calls:0,mode:"ready",text:"Show my working hours"};
export const qaAudioFetch:typeof fetch=async(url,init)=>{
 if(String(url)!=="https://api.openai.com/v1/audio/transcriptions"||!(init?.body instanceof FormData)||init.body.get("model")!=="gpt-transcribe")throw Error("Unexpected audio wire");
 const file=init.body.get("file");if(!(file instanceof Blob)||file.type!=="audio/wav"||file.size>960044)throw Error("Unexpected recording");
 qaAudio.calls++;if(qaAudio.mode==="unavailable")return new Response(null,{status:503});
 return Response.json({text:qaAudio.text,...(qaAudio.mode==="unknown"?{}:{usage:{type:"duration",seconds:1}})},{headers:{"x-request-id":"qa_audio_"+qaAudio.calls}});
};`;
    files["src/app/api/qa-assistant/route.ts"] =
      'import {qaAudio} from "@/server/assistant/providers/qa-audio-wire";\n' +
      files["src/app/api/qa-assistant/route.ts"]
        .replace(
          "calls:qa.calls,mode:qa.mode",
          "calls:qa.calls,audioCalls:qaAudio.calls,mode:qa.mode",
        )
        .replace(
          "const b=await r.json();",
          'const b=await r.json();if(["ready","unknown","unavailable"].includes(b.audioMode))qaAudio.mode=b.audioMode;if(typeof b.audioText==="string")qaAudio.text=b.audioText;',
        );
    const voicePath = path.join(
      checkout,
      "src/server/assistant/voice-service.ts",
    );
    let source = await readFile(voicePath, "utf8");
    assert.ok(
      source.includes("transcribe: openAITranscription(config.assistant.key)"),
    );
    source =
      'import {qaAudioFetch} from "./providers/qa-audio-wire";\n' +
      source.replace(
        "transcribe: openAITranscription(config.assistant.key)",
        "transcribe: openAITranscription(config.assistant.key,qaAudioFetch)",
      );
    await writeFile(voicePath, source);
  }
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(checkout, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  const servicePath = path.join(checkout, "src/server/assistant/service.ts");
  let service = await readFile(servicePath, "utf8");
  assert.ok(service.includes("provider: () => openAIProvider(config.key)"));
  assert.ok(service.includes("tools: stageOneTools()"));
  service =
    (stageOne
      ? 'import {qaFetch} from "./providers/qa-wire";import {qaLocationAddresses,qaLocationAddressSearch} from "./qa-fixture";\n'
      : 'import {qaTools} from "./qa-fixture";import {qaFetch} from "./providers/qa-wire";\n') +
    service
      .replace(
        "provider: () => openAIProvider(config.key)",
        "provider: () => openAIProvider(config.key,qaFetch)",
      )
      .replace(
        "tools: stageOneTools()",
        stageOne
          ? "tools: stageOneTools({locationAddresses:qaLocationAddresses,locationAddressSearch:qaLocationAddressSearch})"
          : "tools: qaTools",
      );
  if (stageOne)
    service += "\nexport function qaResetPressure(){active.clear();}\n";
  else
    service = service.replace(
      'import { stageOneTools } from "./stage-one";',
      "",
    );
  await writeFile(servicePath, service);
  execFileSync(
    path.join(checkout, "node_modules/.bin/prettier"),
    [
      "--write",
      servicePath,
      ...(voice
        ? [path.join(checkout, "src/server/assistant/voice-service.ts")]
        : []),
      ...Object.keys(files).map((name) => path.join(checkout, name)),
    ],
    { encoding: "utf8" },
  );
  return { controlSecret, typeId, basis, voice, audioPolicy };
}

export async function rehearseAssistantIntegration({
  base,
  browser,
  database,
  coach,
  athlete,
  stranger,
  pass,
  fixture,
}) {
  const control = async (body) => {
    const r = await coach.context.request.post(base + "/api/qa-assistant", {
      headers: { "x-qa-assistant": fixture.controlSecret },
      data: body,
    });
    assert.equal(r.status(), 200);
    return r.json();
  };
  const calls = async () => {
    const r = await coach.context.request.get(base + "/api/qa-assistant", {
      headers: { "x-qa-assistant": fixture.controlSecret },
    });
    return (await r.json()).calls;
  };
  const state = async (person, workspace) =>
    await (
      await person.context.request.get(
        base + "/api/assistant" + (workspace ? "?workspace=" + workspace : ""),
      )
    ).json();
  const post = async (person, input, origin = base) =>
    person.context.request.post(base + "/api/assistant", {
      headers: { origin },
      data: input,
    });
  const events = async (response) => {
    assert.equal(response.status(), 200);
    assert.match(response.headers()["cache-control"], /no-store/);
    return (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  };
  await control({ profile: coach.profileId });
  const ready = await state(coach);
  assert.equal(ready.state, "ready");
  assert.ok(Number.isFinite(Date.parse(ready.resetsAt)));
  assert.match(ready.scope, /^[a-f0-9]{64}$/);
  const athleteReady = await state(athlete, "athlete");
  assert.equal(athleteReady.state, "ready");
  assert.equal((await state(athlete, "coach")).state, "denied");
  assert.equal((await state(stranger, "athlete")).state, "ready");
  assert.notEqual(athleteReady.scope, ready.scope);
  const input = {
    turnId: randomUUID(),
    scope: ready.scope,
    channel: "chat",
    view: "coach",
    context: "general",
    messages: [{ role: "user", text: "Explain setup" }],
  };
  assert.equal((await post(athlete, input)).status(), 403);
  assert.equal((await post(coach, input, "https://other.test")).status(), 400);
  assert.equal(
    (await post(coach, { ...input, scope: "b".repeat(64) })).status(),
    403,
  );
  assert.equal(
    (await post(coach, { ...input, profileId: athlete.profileId })).status(),
    400,
  );
  assert.equal(await calls(), 0);
  const first = await events(await post(coach, input));
  assert.equal(first.at(-1).type, "done");
  assert.equal(await calls(), 1);
  assert.equal(
    (
      await events(
        await post(coach, {
          ...input,
          messages: [{ role: "user", text: "Different payload" }],
        }),
      )
    ).at(-1).code,
    "conflict",
  );
  assert.equal(await calls(), 1);
  const customerInput = {
    ...input,
    turnId: randomUUID(),
    scope: athleteReady.scope,
    view: "athlete",
  };
  assert.equal((await post(stranger, customerInput)).status(), 403);
  assert.equal(
    (await post(athlete, { ...customerInput, view: "coach" })).status(),
    403,
  );
  assert.equal(
    (
      await athlete.context.request.post(base + "/api/assistant/commands", {
        headers: { origin: base },
        data: {
          scope: athleteReady.scope,
          operationId: randomUUID(),
          action: "apply",
        },
      })
    ).status(),
    403,
  );
  const customerEvents = await events(await post(athlete, customerInput));
  assert.equal(customerEvents.at(-1).type, "done");
  assert.equal(
    customerEvents.some((event) => event.type === "tool"),
    false,
  );
  assert.equal(await calls(), 2);
  pass(
    "real non-Premium coach and customer Auth/API admission with foreign scopes and coach commands denied",
  );
  await control({ mode: "write" });
  const created = await events(
    await post(coach, {
      ...input,
      turnId: randomUUID(),
      messages: [{ role: "user", text: "Create fixture type" }],
    }),
  );
  assert.equal(
    created.find((e) => e.type === "tool").result.state,
    "committed",
  );
  await control({ mode: "lost" });
  const lost = await events(
    await post(coach, {
      ...input,
      turnId: randomUUID(),
      messages: [{ role: "user", text: "Edit fixture type" }],
    }),
  );
  const pending = lost.find((e) => e.type === "tool").result;
  assert.equal(pending.state, "unknown");
  assert.equal(lost.at(-1).code, "unknown");
  const verified = await control({
    action: "verify",
    scope: ready.scope,
    operationId: pending.operationId,
  });
  assert.equal(verified.state, "committed");
  assert.equal(verified.revision, 2);
  const retried = await control({
    action: "retry",
    scope: ready.scope,
    operationId: pending.operationId,
  });
  assert.equal(retried.state, "committed");
  assert.equal(retried.revision, 2);
  const stale = await control({
    action: "retry",
    scope: ready.scope,
    operationId: randomUUID(),
  });
  assert.equal(stale.state, "conflict");
  const [record] =
    await database`select revision from app.coach_session_types where id=${fixture.typeId}::uuid`;
  assert.equal(record.revision, 2);
  const [receipts] =
    await database`select count(*) n from app.coach_session_type_commands where coach_profile_id=${coach.profileId}::uuid and payload->>'id'=${fixture.typeId}`;
  assert.equal(receipts.n, "2");
  pass(
    "real Auth/API/canonical SQL mutation, committed response loss, owner receipt verification, exact retry and stale revision rejection without duplicate revision/command",
  );
  await control({ mode: "unknown" });
  assert.equal(
    (await events(await post(coach, { ...input, turnId: randomUUID() }))).at(-1)
      .code,
    "unknown",
  );
  const [unknown] =
    await database`select count(*) n from app.ai_budget_unknowns`;
  assert.equal(unknown.n, "1");
  const [month] =
    await database`select * from app.ai_budget_months where period=app.ai_budget_period(clock_timestamp())`;
  const overhead =
    5000000000 - Number(month.spent_nanoeur) - Number(month.reserved_nanoeur);
  const policy = randomUUID();
  await database`select app.set_ai_budget_policy(${policy}::uuid,1,${database.json({ ...fixture.basis, monthlyOverheadNanoeur: overhead })}::jsonb)`;
  await control({ policy });
  assert.equal((await state(coach)).state, "exhausted");
  assert.equal(
    (await events(await post(coach, { ...input, turnId: randomUUID() }))).at(-1)
      .code,
    "budget",
  );
  assert.equal(
    (await post(coach, { ...input, turnId: randomUUID() })).status(),
    429,
  );
  const ordinary = await coach.context.request.get(
    base + "/api/coach/session-types",
  );
  assert.equal(ordinary.status(), 200);
  assert.equal((await ordinary.json()).status, "ready");
  assert.equal(await calls(), 5);
  const guest = await browser.newContext();
  try {
    const denied = await guest.request.post(base + "/api/assistant", {
      headers: { origin: base },
      data: input,
    });
    assert.equal(denied.status(), 403);
  } finally {
    await guest.close();
  }
  pass(
    "unknown usage remains held, guests are denied, and budget exhaustion preserves ordinary editing",
  );
}

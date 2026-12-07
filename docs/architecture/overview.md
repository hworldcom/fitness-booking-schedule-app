# Architecture and task navigation

Use the relevant [feature-map entry](feature-map.md) to find a task's source, contracts and first checks. Read this overview when the architecture is unfamiliar. Verify the linked code, including whether the requested behavior already exists; neither this map nor an old ticket proves current runtime behavior.

The [MVP specification](../mvp-spec.md) owns product requirements; [AGENTS.md](../../AGENTS.md) owns contributor policy. Consult the task's specific spec sections and applicable [identity/data](../mvp-spec.md#8-identity-data-and-demo-integrity), [security](../mvp-spec.md#10-security-and-failure-invariants), [recovery](../mvp-spec.md#7-requests-booking-and-recovery) and [acceptance](../mvp-spec.md#13-acceptance-matrix) requirements. Expand discovery when dependencies cross capabilities.

## Source responsibilities

| Location                                                                         | Start here for                                                                                    |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [src/app](../../src/app/)                                                        | Next.js pages, route composition, Server Actions and API Route Handlers.                          |
| [src/features](../../src/features/)                                              | Capability screens, interactive state and presentation models.                                    |
| [src/components](../../src/components/)                                          | Shared interface components.                                                                      |
| [src/domain](../../src/domain/)                                                  | Framework-independent rules, commands and parsers.                                                |
| [src/server](../../src/server/)                                                  | Session/actor authorization and application services.                                             |
| [src/server/db](../../src/server/db/)                                            | PostgreSQL connections, actor transactions, schema mappings and repositories.                     |
| [src/auth](../../src/auth/), [server/auth](../../src/server/auth/)               | Application identity contracts/browser adapters and server credential verification.               |
| [src/location](../../src/location/), [server/storage](../../src/server/storage/) | Map/search and image-storage provider boundaries.                                                 |
| [supabase](../../supabase/)                                                      | Current migration chain, seed and SQL tests; operations in its [guide](../../supabase/README.md). |
| [tests](../../tests/), [scripts](../../scripts/)                                 | Unit/server/database/browser assertions and isolated rehearsals with their own prerequisites.     |

## Runtime paths

```mermaid
flowchart LR
  Page[Server Component] --> Service[Application service]
  UI[Client Component] --> Action[Server Action]
  UI --> API[API Route Handler]
  Action --> Service
  API --> Service
  Service --> Domain[Domain rules and parsers]
  Service --> Repo[Database repository]
  Repo --> SQL[PostgreSQL functions and constraints]
```

Pages can call services directly; server calls do not require an HTTP hop. For example, [coach workspace](../../src/app/coach/page.tsx) loads services and passes [Server Actions](../../src/app/coach/availability-actions.ts) to its editor. [Typed booking](../../src/features/session-types/public-booking.tsx) instead fetches a [Route Handler](../../src/app/api/coaches/[slug]/session-types/route.ts). Follow the actual imports for each flow.

## Trust and persistence

An actor combines verified account identity, application profile and dataset role. A dataset, called a `demo run` in existing identifiers, groups application records; it is neither a workout nor a login session. [Authorization services](../../src/server/authorization/service.ts) resolve that identity; [actor transactions](../../src/server/db/authorization/repository.ts) install and validate database context.

Services validate input and gate access. SQL functions and constraints own persistent lifecycle checks, owner/dataset permissions, concurrency, retries and scheduling conflicts. Inspect both layers: authenticated private-time reads deliberately use a separate public-availability projection after authorization, keeping owner overrides out of athlete availability. Some public group queries reconcile expired lifecycle state; a public query is not necessarily a side-effect-free SQL operation.

Drizzle schema mappings are not the complete database contract. Follow repository function names through [current migrations](../../supabase/migrations/) in order, including later replacements. The [migration archive](../../supabase/migration-history/README.md) supplies preserved history, not another live migration chain. Scheduling instants and timezone/full-duration fit ultimately follow SQL authority; client previews grant no permission.

Speech requests may borrow one runtime connection across their sequential identity/grant reads and actor transactions (MOV-353). `usingDatabaseConnection` leaves an explicit borrowed connection open; its fallback retains ordinary per-operation ownership. The speech route closes its runtime client and separate restricted budget-worker client in `finally`. Actor settings remain transaction-local, no transaction spans provider I/O, and no connection or verified identity is cached across requests. Existing `withDatabaseConnection` consumers keep their prior lifetime semantics. The source boundary test and speech access/ownership tests enforce this scoped exception to per-operation creation; it does not widen feature dependency permissions.

## Dependencies: enforced rules and current exceptions

[Boundary tests](../../tests/boundaries.test.ts) use a [TypeScript source graph](../../tests/helpers/dependency-graph.ts) and [dependency policy](../../tests/helpers/dependency-policy.ts). Existing Auth SDK, Storage adapter, database-package and availability-service checks remain enforced.

| Source                                                                                                    | Enforced dependency boundary                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/domain`                                                                                              | Domain source only; no external packages or imported assets. Standard language APIs remain available.                                                                                                                        |
| Neutral capability roots: `src/availability`, `src/calendar`, `src/events`, `src/coaches`, `src/training` | Domain or the same neutral capability; no frontend, server, framework/package or asset imports. These roots own shared code, not adapters.                                                                                   |
| `src/server`                                                                                              | No feature imports or re-exports, including type-only edges, except the exact temporary entries below.                                                                                                                       |
| Features and shared components                                                                            | No backend imports except runtime references to declared Server Actions. Shared components also cannot import features.                                                                                                      |
| Client runtime graph                                                                                      | Local runtime dependencies cannot reach `src/server` or a `server-only` module. Type-only edges do not execute; declared top-level `use server` modules stop the client walk, but their imports still undergo global checks. |

The [temporary exception manifest](../../tests/helpers/dependency-exceptions.ts) records exact source, target, type/runtime kind, reason and owning issue. One edge remains: [MOV-73](https://linear.app/movx/issue/MOV-73) owns the specifically guarded availability-action parser edge. Its extraction removes that entry. Missing, stale, duplicate or kind-changed exceptions fail; there is no wildcard allowance. Other page-to-feature composition is permitted.

[Events contracts](../../src/events/contracts.ts), [query encoding](../../src/events/queries.ts) and [payload/result parsers](../../src/events/parsers.ts) are shared by services and UI. Events services have no feature exceptions; formatting, draft conversion, map state and browser fetching stay in the feature modules.

[Calendar contracts](../../src/calendar/contracts.ts) own the shared data, result and loader types with domain-only type dependencies. Its service has no feature exception; actor UI gates, links, Berlin formatting and overlap layout stay in the feature model.

The [availability service](../../src/server/coaches/availability-editor-service.ts) already shares [neutral contracts](../../src/availability/contracts.ts) with its editor; its Berlin-date helper belongs to the [domain](../../src/domain/effective-availability.ts).

Public website [identity and group result types](../../src/coaches/public-website.ts) are shared by metadata/page composition and UI. [Bounded group loading](../../src/server/coaches/public-website-groups.ts) is server-only; [page orchestration](../../src/server/coaches/public-website-page.ts) supplies the existing public group-service reads. The [frontend model](../../src/features/coaches/website/public-website-model.ts) retains public review-response parsing. Website server modules have no feature exception.

The graph resolves the repository's `@/` alias, relative code, index barrels and JS-to-TypeScript extensions, including re-exports, literal dynamic imports, `require` and import types. Missing code imports/nonliteral module loads fail explicitly. Source-alias changes or inherited TypeScript configuration require updating the resolver/check. Assets and third-party package internals are not traversed. Next.js validates Server Action export legality; these static checks do not establish runtime authorization or complete security.

## Validation navigation

Use the feature map's focused checks first, then broaden according to the issue and [definition of done](../mvp-spec.md#11-definition-of-done). [README checks](../../README.md#checks), [package scripts](../../package.json) and [database operations](../../supabase/README.md#local-development-and-database-tests) provide setup and broader commands. Read a rehearsal's target, skip conditions and cleanup before running it. Existing assertions and fixture rehearsals do not establish real authorization, persistence or deployment proof.

Run `node --import tsx --test tests/boundaries.test.ts tests/dependency-graph.test.ts` for current-source rules and isolated positive/negative graph cases. [MOV-23](https://linear.app/movx/issue/MOV-23) separately owns root lint/typecheck isolation from ignored local evidence; dependency checks do not change those exclusions.

# Premium AI owner operations

MOV-317 provides an owner CLI for manual AI entitlement. It is independent of coach approval, staff/membership roles and the app-wide all-inclusive EUR5 AI allowance. There is no billing checkout or automatic signup/metadata grant. Source installation enables no inference. [Product contract](mvp-spec.md#24-ai-assistant), [SQL authority/recovery](../supabase/README.md#premium-ai-access).

## Target and identity

Set PREMIUM_AI_OPERATOR_DATABASE_URL explicitly in the operator process. Never put this owner credential in NEXT_PUBLIC variables or an application deployment, reuse the ordinary DATABASE_URL or load a hosted environment implicitly. The initial real target is only the reviewed local movx-club-local endpoint on55322/postgres. Hosted targets are refused; selected UAT setup is separate. The CLI also supports the exact isolated notification-harness project/ports solely for its owned rehearsal.

The command resolves one exact case-insensitive verified email, its original claimed user profile and one active public-dataset membership. Missing/unverified/deleted/banned/ambiguous identities fail closed. It never creates an account, resets credentials, fills metadata, approves a coach or repairs memberships. Supplied Auth/profile/dataset UUIDs must match the resolved target. Coach eligibility is displayed separately from premium; a verified athlete can receive premium without gaining coach access.

## Inspect, apply and recover

Generate one operation UUID and retain it for that exact command. Supply the desired boolean and non-sensitive reason/operator reference. Do not include email, passwords, prompts or contact details in audit notes. The default is a read-only transaction; no entitlement/audit row changes.

```sh
npm run premium-ai:manage -- \
  --environment local --target 127.0.0.1:55322/postgres \
  --email <verified-email> --enabled true \
  --operation-id <stable-v4-uuid> \
  --reason "Owner-authorized local premium pilot" --operator <reference>
```

Inspect the bounded JSON identity, actual cluster/database fingerprint, current premium/owner revision, intended transition and confirmation. The owner revision is the maximum retained audit revision; an absent current entitlement is not a revision reset. Keep every command field and add the exact resolved identity, expected revision and confirmation to apply:

```sh
# Repeat every original option above, then add:
--auth-id <resolved-auth-uuid> --profile-id <resolved-profile-uuid> \
--run-id <resolved-dataset-uuid> --expected-revision <owner-revision> \
--apply --confirm <dry-run-confirmation-digest>
```

The digest binds environment/endpoint/actual cluster+database, email/identity, operation, desired status, expected revision and audit fields. Apply re-resolves and locks Auth/verified email/profile/dataset/membership inside the same transaction as the canonical owner setter. Other accounts, stale revisions, changed payload or mismatched confirmations cannot write. Runtime cannot execute the owner setter or use this CLI as an owner.

To revoke, use enabled=false and a new operation UUID after inspecting the current owner revision. To recover a lost response, reuse the SAME operation and exact payload; do not generate another UUID. Recovered historicalOutcome is the original command result. current is the separately queried current entitlement, so an old successful grant replayed after a revoke does not re-enable access. Unknown errors retain operationId and require exact verification/retry; no raw SQL/connection/credential errors are printed. A new expected-state command is distinct from recovery. The CLI intentionally refuses unavailable or ambiguous current identities; use a reviewed account recovery process rather than inventing identity data.

## Local schema and evidence

MOV-320 installed only canonical20261128000100_premium_ai_access.sql in retained local PostgreSQL on28 November2026. It added no entitlement or provider configuration. It preserved original app/Auth/Storage rows, function authority, role credentials, Storage bytes and environment, after a private populated restore and actual-target SQL+ledger rollback rehearsal. Later budget/location migrations were excluded from this narrow installation.

The bounded npm run premium-ai:local-schema -- --check command reports exact local schema/history/source state without writes. For the reviewed pre-premium history only, --apply --confirm <check-digest> takes private backups, validates an owned populated restore and atomic rollback, then commits only315 SQL plus its verbatim ledger entry under bounded locks. It refuses unrelated/gapped history and an active local app on3100. Repeated checks of the exact installed315 history return already-installed with no changes. This is a specific installation tool, not a general pending-migration runner. [Retained setup/recovery](../supabase/README.md#premium-ai-access).

Private backups/evidence remain in ignored test-results/local-premium-install/<run-id>, mode0700 directories/0600 files. They include DB/Auth/role/environment data and Storage files; never commit or attach them publicly. Keep them for reviewed recovery. The recovery manifest names only the exact owned restore database, which normal completion removes. Never drop a retained database, restore over later user activity, rotate credentials or erase audit to recover a command. Source rollback leaves the unused schema and immutable operation receipts installed.

Run node --import tsx --test tests/premium-ai-operator.test.ts for parser/target/confirmation/import/error-redaction checks. npm run test:premium-ai-operator uses real disposable Supabase Auth/password/browser-cookie enrollment and SQL, with owner subprocesses and local Mailpit. It validates zero-write dry run, grant/revoke/exact historical recovery, current eligibility, stale/changed/unsafe/ambiguous/missing identities, runtime denial and audit revision after membership removal/recreation. Only tagged fixtures are modified; exact project/source/volumes cleanup and retained hashes must pass. Requires Node24, locked dependencies, Docker, Chrome, idle retained traffic and free55421/55422/55424/3169. It sends no provider requests or external email. Normal lint/type/format/build and source tests also apply.

MOV-317 records the verified first local account grant at revision1 on28 November2026. Coach eligibility was false at assignment; no coach profile, role, credential or original account data changed. A dry run or schema installation alone is not a grant. No entitlement is copied to UAT/production. Assistant UI/tools, coach approval, explicit pilot selection, provider/cost/data reviews and real paid activation remain independent gates.

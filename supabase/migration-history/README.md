# Preserved migration history

[20261223000200/manifest.json](20261223000200/manifest.json) records the exact 102-file canonical chain through Chunk 5, its committed source and each SQL checksum. It also records the checksum of the [current baseline](../migrations/20261223000300_baseline.sql) for a new database. Existing databases on that 102-file history continue from the archived originals and use subsequent forward migrations.

[20261016000100/manifest.json](20261016000100/manifest.json) preserves the 53 original SQL files combined in the earlier DEV0265 baseline. That [earlier baseline](20261223000200/20261016000100_baseline.sql) is the first file of the 102-file chain. Neither archive is read by Supabase's normal active migration scan.

See [database operations](../README.md#migration-baseline-and-history) for setup, reproducible comparison and existing-database migration commands. Keep archived sources immutable and put new SQL changes in `supabase/migrations/`. [MOV-481](https://linear.app/movx/issue/MOV-481) records the current consolidation.

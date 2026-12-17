# Database baseline (test database setup)

These files rebuild the database from nothing. They are **not** migrations and must **never** be run
against the production database (`qgmhugztrpiprnqmcyan`): every object in them already exists there,
so they would fail, and `test_seed.sql` would add fake records.

| File | What it is |
| --- | --- |
| `schema.sql` | The full `public` schema, read from production's catalog on 2026-12-17: 44 tables, every constraint and index, 2 views, row level security on every table, 10 policies, 5 functions, 6 triggers, and the view/table grants that differ from Supabase defaults. Structure only, no data. |
| `test_seed.sql` | Data for a test database: production's service setup copied with the same IDs (8 services, 24 prices, 27 maintenance plan prices, 12 add-ons, 33 checklist steps), plus fake records (3 customers with `@example.com` emails, 1 crew member who cannot sign in, discount code `TEST10`, 1 monthly maintenance plan) and the `job-media` storage bucket. |

## Where it is used

The Preview/test project `moon-auto-detailing-test` (`dmfmcbqdkxqtfspvpwdu`) was built from these two
files, in this order:

1. `schema.sql`
2. `test_seed.sql`

After building, the test project's catalog was compared with production's using the same query:
all 454 objects match.

## Keeping it current

`supabase/migrations/` is still where schema changes go. After a change is applied to production,
apply the same migration to the test project so the two stay in step.

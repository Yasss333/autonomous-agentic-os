# Company assignment demo

## Scope

The main sample is one database-backed CRM. Build with Zeta clarifies requests,
shows an approval plan, generates Python plus a JSON form, runs Docker QA, and
allows activation only for passing versions. The generated tool executes against
the same leads/tasks shown in the workspace. Expense and inventory are labelled
design previews. Voice is not present in the current navigation.

Custom app creates one record tracker per account. Its schema and records are
saved through authenticated endpoints to PostgreSQL. It supports additive field
changes, not arbitrary application code or integrations.

## Local startup

Start Docker Desktop, then from the project root:

```powershell
docker start agentic-os-local-pg
docker build -f infra/Dockerfile.qa -t agentic-os-qa:latest infra
.\.venv\Scripts\python.exe scripts/migrate.py
.\.venv\Scripts\python.exe -m uvicorn api.main:app --host 127.0.0.1 --port 8000
```

In another terminal run `.\.venv\Scripts\python.exe -m runner.worker`.
In `web`, run `npm run dev -- --host 127.0.0.1`.
Open http://127.0.0.1:5173/workspace and use an invited local account.

Ignored `.env` configuration:
- `CLERK_ISSUER=` and `web/.env.local` `VITE_CLERK_PUBLISHABLE_KEY=` select password login.
- `LOCAL_DEMO=1` with `APP_ENV=development` permits repeated owner-funded builds.
  Production retains the original allowance enforcement.
- `VELONA_API_KEY`, `VELONA_BASE_URL=https://velona.in/gateway/v1`,
  `VELONA_MODEL=openai/gpt-4.1`: primary native gateway.
- `STUDIO_OPENROUTER_API_KEY` / `OPENROUTER_API_KEY` and
  `DEMO_MODEL=nvidia/nemotron-3.5-lightning:free`: fallback.
- `RUNNER_FIXTURE` must be unset for live generation.

The worker loads the root `.env`. Restart API and worker after changing it.
When an owner-funded generation fails QA and an OpenRouter key is configured,
repair attempts use OpenRouter. Each run still stops after three attempts.
Never put these keys in Vite variables, generated bundles or committed files.

## Suggested walkthrough

1. Ask “Help me follow up with neglected leads.” Answer the clarifying questions.
2. Specify at least seven days since last contact; new/contacted/qualified stages;
   skip missing dates and open follow-up tasks; due tomorrow; optional lead selection.
3. Review the plan and choose Approve & build.
4. Inspect Python, Docker failures and repair steps. Three failures stop the run.
5. Activate a passing version, target one sample lead, then Run feature.
6. Open Tasks to see saved output. Repeat to verify duplicate prevention.
7. Ask to revise the same tool name, activate a new passing version, and restore
   a previous version. Version rollback does not undo previously saved records.
8. Open Custom app, add a record and reload to verify persistence.

## Validation

```powershell
.\.venv\Scripts\python.exe -m unittest api.test_demo api.test_studio api.test_clerk_auth runner.test_demo runner.test_acceptance
cd web
npm run build
```

The runner tests use labelled fixture model responses but real Docker containers.
They verify contract failures, populated-data probes, and a failed QA → repair →
pass cycle. Live builds appear separately in the application's run history.

## Limits

CRM actions are limited to follow-up task creation, activity notes, lead-stage
changes and read-only results. No email delivery, scheduling, external connectors
or arbitrary schema migrations. Generated tests improve confidence but are not a
proof of arbitrary business correctness. Review code/results before activation.
Cancellation prevents activation/results from being committed; an in-flight
provider call or sandbox may finish before its timeout. Sandbox jobs are bounded
and isolated; this is an invited local demo, not public multi-tenant hosting.

## Verified local walkthrough (2026-11-20)

The main follow-up workflow now freezes approved settings and supplies application-owned
metadata, form schema and nine independent Docker acceptance checks. The AI generates
Python; its own tests cannot replace these checks. Repairs preserve the original request,
use the preceding candidate and diagnostics, and stop after three attempts. Repeated
main builds reuse the active source. General features retain model-written tests.

The checks cover exact date boundaries, eligible stages, missing/invalid/future dates,
selected/unknown leads, open versus completed tasks, repeated execution, independent
inactivity/due-date inputs, empty data, upper input limits and the 50-task cap.

Version 4 is active with defaults of 14 inactivity days and 3 days until due. A live
build passed all nine checks on its first attempt. Selecting Ava Okafor by email
created exactly one task due 2026-11-23; repeating created zero. The task filter API
was corrected and verified against the saved task. A further live rebuild with 7/1
defaults also passed first attempt and remains available for review in history.

The picker supports name/email search, keyboard selection, clear selection, no-match
protection, loading/error states and retry. API outage/recovery was tested locally.
Approval bounds were checked in the UI; edited settings now update the build summary.

Validation: 34 tests passed together, then the updated API suite (11 tests) passed
with the additional task-filter regression: 35 distinct tests total. This includes
real Docker checks, deliberately broken implementations, and a QA-fail/repair/pass
cycle. Vite production build passed. Redis was not added or changed. No deployment
or Git commit was made. Live generation remains probabilistic: failing builds are
blocked and never replace the active feature.

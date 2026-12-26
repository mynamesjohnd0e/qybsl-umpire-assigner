# Quincy Youth Baseball - Umpire Scheduling

League app for Quincy Youth Baseball & Softball (QYBSL). It does one job: **umpire scheduling.** It imports the game schedule from SportsEngine, lets Farm student umpires sign up (with swaps and urgent openings), tracks the outside assignor's status on the patched divisions, sends reminders, confirms who worked, and runs biweekly payouts. The product owner is John Higgins (Director of Baseball Operations). He is not a developer: explain choices in plain language and keep the code simple to read.

> **Scope change (Dec 2026): refocused to umpire scheduling only.** The app briefly grew into full league operations (scores, standings, playoff brackets, pitch counts, Snack Shack). Those features are being **removed** to return the app to its one job. What stays, what goes, the decisions behind it, and the phased carve-out are in `docs/SPRINTS.md` ("Slim-down"). The parked league-ops vision is kept, clearly marked, in `docs/PLAN.md` so it can be revived later.

Read these before starting work:
- `docs/SPRINTS.md` – the slim-down plan and phases, the testing approach and the definition of done. Work happens in phase order.
- `docs/PLAN.md` – the current umpire-only scope and the five scope decisions, followed by the parked league-ops plan.
- `docs/UMPIRE_SPEC.md` – the original umpire scheduling requirements.
- `docs/FRONTEND.md` – the front-end requirements and screens.
- The living versions of the plan are in a Claude Doc: https://claude.ai/artifact/PXviRPquoZzbV8hhHMjSEb. If the two disagree, ask John which wins.

**Current work: the slim-down to umpire-only (Dec 2026).** Carving out scores, standings, brackets, pitch counts, player rosters, Snack Shack and the season simulator; dropping the coach role (the division director confirms umpires worked instead); trimming rainouts to a light "game off → take umpires off it & notify"; dropping umpire ratings for v1 (kept: payouts, division directors). Keep `npm test` green at every phase. See `docs/SPRINTS.md`.

## Stack and conventions

- Node.js + Express (`server.js`, `lib/`), vanilla HTML/CSS/JS front end (`public/`), no front-end framework, no build step.
- Firestore on Cloud Run. Every collection is prefixed `ump_` (see `lib/store.js`). Without `FIRESTORE_PROJECT_ID` the app uses a local JSON file, which is how tests and local runs work today.
- No key files in code or the repo. Google auth uses Application Default Credentials; secrets live in Secret Manager.
- Branding: navy `#1B3A6B`, red `#B22222`, white. Never gold.
- All league logic runs on Eastern time (`America/New_York`, see `lib/time.js`). Weeks run Monday–Sunday.
- Plain-language UI copy. Short sentences, no jargon, written for coaches, teenage umpires and parents on phones.
- Keep dependencies few. Prefer a small readable function over a library, except for test tooling.

## Repo map

| Path | What it is |
| --- | --- |
| `server.js` | All HTTP routes |
| `lib/games.js` | Umpire sign-up rules, swaps, urgent openings, admin assign |
| `lib/sync.js`, `lib/ical.js`, `lib/secsv.js` | Schedule import: iCal feed or SportsEngine HQ CSV export; moved/cancelled reconciliation |
| `lib/confirm.js` | Director (or admin) confirm-worked: marks who worked each student game, which drives payouts (was `lib/coach.js`; coach role and umpire ratings removed in the slim-down) |
| `lib/payouts.js` | Biweekly umpire payouts |
| `lib/jobs.js` | Timed jobs (reminders, alerts, reconfirm expiry) run by Cloud Scheduler |
| `lib/notify.js` | Email (Gmail/SMTP) and text (Twilio); every message logged to the outbox |
| `lib/auth.js`, `lib/people.js` | Email + PIN sign-in, umpire/coach lists |
| `public/` | The single-page web app |
| `test/` | Tests (`npm test`) |
| `test/fixtures/2026-farm-schedule-export.csv` | Real 2026 Farm schedule with real scores, coach names replaced. The standings answer key for Sprint 3 |
| `scripts/demo-seed.js` | Fills a local copy with fake data |

**Being removed in the slim-down** (modules, their routes, front-end and tests): `lib/scores.js`, `lib/standings.js`, `lib/brackets.js`, `lib/pitching.js`, `lib/pitchlog.js`, `lib/roster.js`, `lib/snackshack.js`, `lib/simulator.js`, and `public/js/{scores,standings,pitching,snack}.js`. `lib/closures.js` is trimmed to a light rainout (unassign umpires & notify), and `lib/coach.js` shrinks to director-run confirm-worked (now `lib/confirm.js`). Track progress in `docs/SPRINTS.md`.

## Commands

```bash
npm install
npm test                                   # must pass before any push
LOCAL_DB_FILE=./data/demo.json node scripts/demo-seed.js
LOCAL_DB_FILE=./data/demo.json ADMIN_EMAILS=john@demo.test NOTIFY_DRY=1 npm start   # http://localhost:3000
```

## Deploying (read before touching cloudbuild.yaml)

- GCP project `qybsl-scheduler`, region `us-east1`. Cloud Build trigger `umpire-deploy-on-push` deploys on every push to `main`.
- One push deploys two services from the same image:
  - `qybsl-umpire-assigner` – the real app, Firestore database `umpires`.
  - `qybsl-umpire-assigner-test` – the test copy, database `umpires-test`, `TEST_MODE=1`, only messages addresses matching `^higgins\.qyb`.
- **Pushing to `main` changes the live app.** Work on a branch and open a pull request; John merges.
- Scheduled jobs (Cloud Scheduler) call `/api/cron/sync` nightly and `/api/cron/tick` every 15 minutes with the `X-Cron-Key` header (secret `ump-cron-key`).
- Cloud Run reserves URL paths ending in `z` (e.g. `/healthz`); use `/health`.

## Testing standard (non-negotiable)

John's instruction: tests must functionally test the code, not be green checkboxes. Concretely:

1. **A test must fail when the rule it covers is broken.** If you can't name the bug a test would catch, don't write it.
2. **Boundaries, not one happy case.** Every numeric or date rule is tested on both sides of each edge (20/21 pitches, 23h59m/24h01m, Apr 30/May 1 birthdays, Sunday/Monday week line).
3. **Assert outcomes, not status codes.** Check what changed in the stored data and exactly who was messaged (and who was not), the way a real user would notice.
4. **Drive the app as real roles** through the HTTP API for scenario tests (umpire, home coach, away coach, other team's coach, division director, other division's director, admin, signed out).
5. **Pure rules get table tests and property-based tests** (`fast-check`): invariants of the umpire rules — e.g. a worked spot is paid exactly once, an umpire never holds two slots in the same game, only a plate-qualified umpire can take the plate.
6. **Real data as an oracle:** the 2026 Farm schedule fixture must import to exactly the right games and umpire slots.
7. **Time comes from one injectable clock** (`lib/clock.js`). Never call `new Date()`/`Date.now()` directly in `lib/`.
8. **Concurrency is tested against the Firestore emulator**, not only the local JSON store (e.g. two umpires claiming the last slot at once — exactly one wins).
9. **Mutation testing (Stryker) is the gate:** ≥ 85% mutation score for rules code (umpire sign-up/swap/urgent rules, payout calculation), ≥ 70% elsewhere. Surviving mutants get tests, not exclusions, unless John agrees.
10. **Every bug gets a failing test before the fix.**

The full definition of done is at the end of `docs/SPRINTS.md`. A sprint is not done until every item holds.

## Umpire rules quick reference (details in docs/PLAN.md)

- **Two tracks.** Farm games use two student umpires who sign up themselves (swaps, urgent openings, admin assign). Minors/Majors/Babe Ruth are "patched": an outside assignor staffs them and the app tracks the status (Not requested / Requested / Confirmed).
- **Sign-up rules** (in `lib/games.js`): only a plate-qualified umpire can take the plate; one umpire holds at most one slot per game; an umpire can't take a game that overlaps one they already hold.
- **Confirm worked → biweekly payouts.** The division director confirms who worked; a worked spot is paid exactly once, a no-show is never paid.
- **Rainouts (light).** When a game is off, assigned umpires come off it and are notified (with parents copied); there's no pay for it. No field-closure UI, no standings/score effects (those are gone).
- **Messaging:** email/text go to umpires; umpires' parents are copied on umpire messages (the one family exception, because umpires are minors doing paid work). No other family address is ever messaged; families hear through SportsEngine.
- **Removed in the slim-down** (kept parked in `docs/PLAN.md`): pitch counts & eligibility, standings & tiebreakers, playoff brackets, score entry, player rosters/league ages, Snack Shack.

## Data and privacy

- Store only what umpire scheduling needs: the umpire's contact, a parent's contact (for the message copy), and Venmo (for pay).
- No player data. Player rosters, birthdates and league ages leave with the pitch-count/standings features.
- Never commit real SportsEngine exports or lists with real names. Fixtures use made-up names.
- Umpire ratings are being dropped for v1 (they depended on coaches); the data stays admin-only until removed.

# Alpine Guard Server

NestJS/TypeScript API, PostgreSQL/Prisma persistence, and an independent Python
pose-analysis pipeline for the Alpine Guard operator dashboard. This repository
implements the backend; the separate Next.js dashboard connects to `/api/v1`.

The demo uses original, visibly labeled synthetic video. It runs on a CPU and
requires no model download. Real analysis requires reviewed local ONNX weights
and approved footage; no accuracy claim is made.

## Start the demo

### Docker Compose

Install Docker with Compose v2, then run from this directory:

```sh
npm run env:init
npm run demo
```

`env:init` creates `.env` with random local database, operator, and viewer
passwords. It preserves an existing `.env`. Alternatively copy `.env.example`
to `.env` and replace all password placeholders. Use URL-safe database passwords
or percent-encode them in `DATABASE_URL` when running outside Compose.

Compose generates the synthetic media, waits for PostgreSQL, applies migrations,
seeds the database, and starts the API at `http://localhost:3001/api/v1`.
Check `GET /api/v1/ready`. Re-running setup preserves operator actions and users.
`docker compose down` stops services and retains the database volume and media.

### Local demo without Docker

Verified locally with Node.js 24.18, Python 3.14, and portable PostgreSQL 17.
Node 22 is also the container target. Install dependencies from the root:

```sh
npm --prefix api ci
python -m venv .venv
```

On Windows PowerShell:

```powershell
.\.venv\Scripts\python.exe -m pip install -r cv/requirements.lock
.\.venv\Scripts\python.exe -m pip install --no-deps -e cv
npm run env:init
npm run build
npm run demo:local
```

On macOS/Linux, use `.venv/bin/python` in place of the Windows Python path.
The portable PostgreSQL runner must run as a regular user on Unix, not root.
It uses the loopback port in `.env` (5432 by default), stores its database in
`.local/demo-db`, and shuts down on Ctrl+C. If that port already belongs to a
database, use the existing PostgreSQL instructions below or select a free port
in `DATABASE_URL`. Do not change the database password for an initialized
cluster without also changing it in PostgreSQL.

On Windows, stop a running API before `npm run build`: Prisma cannot replace
its engine DLL while the API has it loaded. Restart with `npm run demo:local`
after the build; the seed preserves the existing database state.

For an existing local PostgreSQL database, configure `DATABASE_URL`, then run:

```powershell
.\.venv\Scripts\python.exe -m alpine_guard demo --root artifacts
npm run build
npm run db:migrate
npm run db:seed
npm start
```

## Demo walkthrough

1. Read `DEMO_OPERATOR_PASSWORD` locally from `.env`. Sign in with username
   `operator` using `POST /api/v1/auth/login`. All POST requests must include
   a configured trusted `Origin`, including command-line callers. Passwords
   and cookies must not be pasted into logs or committed.
2. `GET /auth/me` returns the signed-in user. Keep the returned HttpOnly
   `ag_session` cookie for subsequent requests.
3. `GET /cameras` returns Summit (online synthetic feed), Ridge, and Lodge
   (offline). Play Summit's `videoUrl` and request its pose frames using
   `/sessions/demo-session/pose?fromMs=0&toMs=10000`.
4. `GET /summary` initially reports three cameras, one available feed, three
   estimated tracks, two active incidents, and a 30-second average response.
   The track estimate is a recorded sample, not current slope occupancy.
5. Select `demo-session-fall-open` in `/incidents`. Its snapshot and video
   offset are aligned at 5000 ms. The other scenarios cover in-progress
   inactivity and a resolved fall. See [fixture details](fixtures/README.md).
6. POST `{"action":"ACKNOWLEDGE"}` to
   `/incidents/demo-session-fall-open/actions` with a new UUID in
   `Idempotency-Key`. Follow with `DISPATCH_PATROL`, then `RESOLVE`, each using
   a new key. Dispatch is a simulated timeline event and contacts no one.
7. Retry the same key and payload: the API replays its original response.
   Changed payloads and invalid transitions return 409. A viewer can inspect
   the same data but cannot perform actions.
8. Subscribe to `/events` using same-origin `EventSource`. On
   `incident.changed`, refetch affected data. Refetch after reconnect too;
   events are best-effort and persisted incident state is authoritative.
9. Download `/incidents/export?status=RESOLVED` for filtered CSV, then log out
   with `POST /auth/logout`.

All paths above are relative to `/api/v1` except where written in full. A
browser application on port 3000 should proxy `/api/v1` to port 3001 so cookies,
media, and SSE share one browser origin. No cross-origin CORS mode is enabled.
See [deployment and operations](docs/operations.md) and the
[Nginx example](docs/nginx.conf.example).

## Commands and checks

Generate demo media before API tests. The integration runner creates an
isolated PostgreSQL cluster and random credentials; it never resets the demo
database. Test clusters are left under ignored `.local/pg-test-*` for diagnosis.

```powershell
npm run build
npm run typecheck
npm run lint
npm --prefix api run format:check
npm test
npm run test:integration
.\.venv\Scripts\python.exe -m pytest cv/tests -q
.\.venv\Scripts\ruff.exe check cv
.\.venv\Scripts\ruff.exe format --check cv
npm run openapi
```

With the demo running, `npm run smoke` checks the live HTTP API without
changing incident states. It reads the local operator credentials from `.env`
and logs out after checking cameras, video ranges, pose frames, CSV, and SSE.

For CI with an externally provisioned **fresh test database**, set
`TEST_DATABASE_ISOLATED=true`, `NODE_ENV=test`, `DATABASE_URL`, both demo
passwords, and `MEDIA_ROOT`; generate media, migrate and seed, then run
`npm --prefix api run test:integration:external`. That test deliberately
changes fixture incidents and creates a temporary failure trigger.

The versioned API contract is [docs/openapi.json](docs/openapi.json), also
served to authenticated users at `/api/v1/openapi.json`. The TypeScript
contract generator is `api/src/openapi.ts`; regenerate the JSON when editing
the API. Migration source is in `api/prisma/migrations`.

See [analysis and evaluation](docs/detector-evaluation.md) for the CPU CLI,
weight provenance requirements, timing conventions, limitations, and which
inference steps were actually tested. See [verification](docs/verification.md)
for execution results and remaining environment limitations.

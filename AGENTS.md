# Alpine Guard Server Agent Guide

## Purpose and scope

This file guides work on the Alpine Guard MVP backend: a persistent incident
management API, a deterministic demo feed, and an offline ski-slope
pose-analysis pipeline. The frontend is a separate Next.js operator
dashboard with Overview, Live Monitoring, and Incident Center screens.

Follow the user's current request. This specification describes the target
system; it is not evidence that features already exist or an instruction to
implement the entire system during a documentation-only or narrow task.
Keep changes inside this repository unless the user requests otherwise.

## Start here

Inspect the repository and AGENTS.md first. Reuse compatible conventions.
Read any more-specific AGENTS.md before editing its directory. Inspect
existing source, manifests, lockfiles, and scripts before choosing commands.
Preserve unrelated user changes. Do not assume Git, Docker, a database,
model weights, or media assets are available; check what the task needs.

The repository contains a NestJS API under `api`, a Python CV package under
`cv`, PostgreSQL migrations, deterministic demo generation, and local/Compose
startup workflows. See `README.md` for commands and `docs/verification.md` for
executed checks and remaining limitations. Recheck the repository on each task.

For an empty repo, use NestJS + TypeScript strict mode, PostgreSQL + Prisma
for the API, and Python + OpenCV with a pluggable pose model for analysis.
Use Docker Compose for local API and PostgreSQL. Keep the CV pipeline
runnable independently. Do not require a GPU for the demo. Document model
weights, their source, and licensing before enabling real analysis.

## Repository layout

- `api/src/modules/{auth,cameras,sessions,incidents,summary,events}`
- `api/prisma` for schema, migrations, and seed
- `cv/alpine_guard` for decoding, pose inference, tracking, fall rules,
  export, and CLI
- `fixtures` for deterministic demo metadata and media manifests
- `docs` for local setup, API contract, and detector evaluation

Use equivalent existing folders if the repo already has them.

## Implementation conventions

- Keep transport validation and serialization in the API layer, business
  rules in services, and persistence in Prisma. Use explicit DTOs; do not
  expose database records or password hashes directly.
- Keep inference adapters, tracking, detection rules, and artifact import
  separate so deterministic fixtures can exercise the pipeline without
  downloading a model or requiring network access.
- Runtime-validate environment configuration at startup. Provide safe
  placeholders in `.env.example`; never commit credentials or session secrets.
  Ignore local footage, downloaded weights, and generated artifacts by
  default. Only include intentional test/demo fixtures with documented
  provenance and redistribution rights.
- Commit dependency lockfiles and database migrations. Document supported
  Node.js and Python versions once dependency compatibility is verified.
  Do not use destructive schema resets as routine setup or migration steps.
- Document runnable setup, format/lint, typecheck, test, migration, seed,
  demo, analysis, and import commands as they are implemented. Use the
  repository's actual scripts; do not report planned commands as working.

## Data and persistence

Model User, Camera, VideoSession, Incident, IncidentEvent, and
IdempotencyRecord. Store pose artifacts per video session, indexed or
partitioned into bounded time ranges. Index incident filters and lookups.
Use stable incident IDs and a stable source event ID scoped to each session.
Keep tracks scoped to a camera session. Use anonymous track IDs without
cross-camera identity matching. Store wall-clock timestamps in UTC and
media offsets as integer milliseconds.

Enforce `(sessionId, sourceEventId)` uniqueness for imported incidents and
database uniqueness for idempotency scope. Keep the source event ID stable
across retries of the same analysis artifact. Reject incompatible manifest
versions and validate referenced sessions, timestamp bounds, and artifacts
before accepting an import.

Serve approved MP4s, posters, and snapshots with correct content types,
video byte-range support, and access control. Media URLs must work in the
browser through the documented same-origin deployment. Resolve media from
known session records and validate local paths and manifests. This MVP
ingests approved local files via CLI, with an optional configured demo
asset URL for setup. Do not fetch arbitrary URLs submitted by clients.

Restrict resolved paths to the configured media root, including after
symlink resolution. Reject traversal and missing or mismatched artifacts.
Keep originals and generated files outside the public static directory;
authorize media requests through the same session as dashboard requests.

## Demo mode

Ship an idempotent seed using DEMO_OPERATOR_PASSWORD and optional
DEMO_VIEWER_PASSWORD. Provide several seeded cameras, at least one video
session with synchronized pose frames, and incidents covering OPEN,
IN_PROGRESS, and RESOLVED. Use stable IDs so frontend deep links are
repeatable. Include both FALL and PROLONGED_INACTIVITY scenarios.

Use a permitted clip supplied with the repo or explicitly configured by
the user. If no ski footage is available, generate an openly labeled
synthetic clip with matching pose annotations so the demo remains runnable.
Keep incident video offsets and snapshots aligned with the media. Demo
incident IDs and scores are fixture values. Ensure rerunning setup does
not reset operator actions unless the developer expressly requests a reset.

Use an explicit fixture clock and deterministic source event IDs. Keep
synthetic media visibly labeled in the video and metadata. Seed credentials
must come from configuration; do not ship a shared default password.

## CV analysis mode

Build a Python CLI that takes an approved local MP4 and produces a versioned
manifest, time-aligned pose frames, incident candidates, and snapshots.
Provide a separate validated import command to register artifacts with the
API and persist incidents. Keep demo and analysis source labels explicit.

Implement the following pipeline:

1. Read frames with OpenCV. Use media timestamps where reliable, document
   the fallback, and test offsets with a known-duration clip. If needed,
   require or normalize to constant frame rate and retain the exact
   normalized MP4 that the browser plays.
2. Run multi-person pose inference through a replaceable adapter. Use
   conservative sampled FPS and a configurable resolution. Track people
   across frames with stable session-scoped IDs and a defined lost-track
   timeout. Normalize coordinates to the original playback frame.
3. Implement a per-track fall candidate state machine using posture change,
   torso orientation, and sustained low posture. Evaluate cues only when
   enough keypoints are visible. Treat occlusion and lost tracks as unknown.
   Keep fall thresholds, confirmation duration, and cooldown configurable.
   Debounce detections and deduplicate re-imports.
4. Add a separate prolonged-inactivity rule that requires sustained visible
   tracking. Keep it medium severity by default. Include test scenarios for
   crouching, sitting, occlusion, and track loss as well as a sustained fall.
5. Export each detected incident with the same videoTimeMs used by pose
   frames and snapshots. Use null confidence when a probability is
   unavailable. If the UI displays a heuristic score, label it as a score
   rather than a calibrated probability. Document detector limitations on
   snowy slopes, small subjects, steep camera angles, and crowded scenes.

Record the manifest schema version, source mode, playback media dimensions,
duration, time origin, source and analysis frame rates, model identity and
version, and detector configuration. Preserve enough provenance to reproduce
the run. Analysis incident `detectedAt` must derive from an explicit session
start time plus `videoTimeMs`, not from the time the importer happens to run.
Store snapshots at their documented media offsets.

The adapter must support CPU execution and fail clearly when required
weights are absent. Do not silently substitute synthetic detections for
real analysis. Keep optional model dependencies separate from demo setup.

Do not report verified model accuracy without a labeled evaluation set.
Report which inference and import steps actually ran and on which footage.

## Operator workflow and concurrency

- ACKNOWLEDGE: OPEN -> IN_PROGRESS, records acknowledgedAt.
- DISPATCH_PATROL: appends PATROL_SIMULATED once for an IN_PROGRESS incident
  in DEMO mode. It never contacts an external service.
- RESOLVE: IN_PROGRESS -> RESOLVED, records resolvedAt.

Use a DB transaction for each action, including timeline append and
idempotency record. Protect changes with conditional updates or row locking.
Require `Idempotency-Key: UUID` on incident-action mutations. This requirement
does not apply to login or logout; CLI imports deduplicate by source event ID.
Scope the key to actor + incident and bind it to the validated request
payload, including the action and note. Replay the stored response for the same
key and payload. Return 409 for key reuse with a changed payload or invalid
transition. Prevent duplicate PATROL_SIMULATED events under concurrent
requests. Broadcast incident.changed after commit. On SSE reconnect,
the client will refetch persisted state. Document single-instance SSE
delivery for the MVP.

Authenticate and authorize before replaying a stored response. Resolve
concurrent attempts using database constraints and transactions, not
process-local locks. Replay must not append events or broadcast changes.
Reject `DISPATCH_PATROL` for analysis incidents. Never contact actual patrol
or emergency services. A repeated dispatch with a new key must not append
another event; return a documented 409 conflict.

## API contract

Base URL: /api/v1. Return the following shapes and share them through
OpenAPI. Runtime-validate inputs. Return errors as
{ error: { code, message } }.

```text
POST /auth/login { username, password } -> { user }
GET /auth/me -> { user }
POST /auth/logout -> 204
User: { id, displayName, role: "OPERATOR" | "VIEWER" }

GET /cameras -> { items: Camera[] }
GET /summary -> {
  onlineCameras, totalCameras, activeTracks, activeIncidents,
  avgResponseSeconds, counts: { open, inProgress, resolved }
}
GET /sessions/{sessionId}/pose?fromMs=0&toMs=10000 -> { frames: PoseFrame[] }
GET /incidents?status=&severity=&type=&cameraId=&from=&to=&page=1&pageSize=20
  -> { items: Incident[], total, page, pageSize }
GET /incidents/export -> CSV, with the same filters without pagination
GET /incidents/{id} -> Incident & { events: IncidentEvent[] }
POST /incidents/{id}/actions, with Idempotency-Key: UUID and
  { action: "ACKNOWLEDGE" | "DISPATCH_PATROL" | "RESOLVE", note?: string }
  -> Incident & { events: IncidentEvent[] }
GET /events -> SSE event "incident.changed" with JSON { incidentId }

Camera: {
  id, name, zone, status: "ONLINE" | "OFFLINE",
  sessionId: string | null, videoUrl: string | null,
  posterUrl: string | null, sourceMode: "DEMO" | "ANALYSIS",
  sourceFps: number | null, analysisFps: number | null
}
PoseFrame: { tMs, tracks: [{ trackId, bbox: [x,y,w,h],
  keypoints: [{ name,x,y,score }], posture: "UPRIGHT" | "FALLEN" | "UNKNOWN" }] }
Incident: {
  id, cameraId, sessionId, cameraName, zone, trackId,
  type: "FALL" | "PROLONGED_INACTIVITY",
  severity: "HIGH" | "MEDIUM",
  status: "OPEN" | "IN_PROGRESS" | "RESOLVED",
  confidence: number | null, sourceMode: "DEMO" | "ANALYSIS",
  detectedAt, videoTimeMs, acknowledgedAt: string | null,
  resolvedAt: string | null, snapshotUrl: string | null
}
IncidentEvent: { id, type: "DETECTED" | "ACKNOWLEDGED" |
  "PATROL_SIMULATED" | "RESOLVED", at, actorName: string | null,
  note: string | null }
```

Coordinates and scores use 0..1. IDs are strings. Dates use UTC ISO 8601.
Date filters use from inclusive, to exclusive. Sort incidents newest first
with a stable ID tie-breaker. Sort timeline events deterministically.
Cap page size and pose window size. Make CSV valid and neutralize spreadsheet
formula injection in text fields.

Use `fromMs` inclusive and `toMs` exclusive for pose windows. Reject invalid
or reversed intervals, negative offsets, malformed dates, unknown enum
values, and invalid pagination with 400 errors. Document concrete limits
and defaults in OpenAPI. Register `/incidents/export` so it cannot be
interpreted as an incident ID. Use 401 for missing or expired authentication,
403 for insufficient permissions, 404 for missing resources, and 409 for
workflow or idempotency conflicts. Do not leak internal exceptions.

Keep the contract aligned with the frontend. Document any additive fields
or required changes rather than silently changing field names, enum values,
nullability, or response wrappers. Heuristic scores must use a separately
documented field and must never populate `confidence` as a probability.

The summary's activeIncidents is OPEN + IN_PROGRESS. Average response is
detectedAt to first acknowledgment for acknowledged incidents, or null when
none exist. Compute activeTracks from a documented recent analysis window or
a fixed demo sample, and label it as an estimate. Camera status reflects
whether the configured feed is available, with sourceMode identifying it
as demo or recorded analysis.

## Authentication and operations

Use hashed passwords and an HttpOnly session cookie. Enforce authentication
for dashboard data, media, and SSE, and operator role for incident mutations.
Login must be accessible without a session; both roles can log out. Apply
same-origin checks to state-changing requests, Secure cookies in HTTPS
deployments, and explicit local-development configuration. Rate-limit
login. Do not log credentials, cookies, or raw video frames. Add health
and readiness endpoints and structured request logs. Document retention
and removal for local footage and derived artifacts.

Store sessions server-side with expiry, rotate session identifiers at login,
and invalidate them on logout. Configure cookie `SameSite`, path, and
`Secure` explicitly. Keep `HttpOnly` enabled in local development too.
Validate request origins against configured trusted origins, including
behind a documented reverse proxy; do not reflect arbitrary origins or use
wildcard credentialed CORS. Define a policy for clients without an Origin
header instead of silently bypassing protection.

Document one same-origin browser deployment that routes `/api/v1`, media,
and SSE to the API. Disable proxy buffering for SSE and clean up connections
on disconnect. Define liveness separately from database-backed readiness;
public health responses must not reveal secrets or internal diagnostics.
Retention must account for video, snapshots, pose artifacts, sessions, and
their database references so removal does not leave broken public records.

## Implementation order

1. Scaffold API, database, auth, migrations, and seed.
2. Implement camera media, pose windows, summary, filters, and CSV.
3. Implement transactional incident actions, role checks, and SSE.
4. Build deterministic fixtures and a runnable synthetic fallback.
5. Implement and test the OpenCV analysis CLI and artifact import.
6. Verify integration using the same authenticated REST, media, and SSE
   endpoints the frontend actually calls.

## Verification and completion

Match verification to the change. Documentation-only edits need consistency
and formatting review; they do not require scaffolding or running the system.
For implementation work, add focused tests for behavior and failure modes.

Test role enforcement, first and last pose frame offsets, media range
requests, action transition validity, simultaneous actions, idempotent
retry, SSE delivery after commit, filtered CSV, and repeated imports.
For a complete MVP delivery, run format/lint, typecheck, migrations, API
integration tests, Python tests, and a full demo smoke test. For smaller
changes, run the relevant subset. Run real analysis on a permitted clip when
weights and footage are available, and document the observed result.

Use a real isolated PostgreSQL database for transaction, migration,
concurrency, and idempotency integration tests. Mocks alone do not establish
these guarantees. Verify valid and unsatisfiable media ranges, unauthorized
media access, pose-window boundaries, and simultaneous distinct-key dispatch
attempts. Confirm a rolled-back action produces no SSE change event.

The demo smoke test should cover login, camera selection, authenticated
media playback, aligned pose retrieval, filtered incidents and CSV, the
acknowledge/dispatch/resolve workflow, idempotent retry, and SSE notification.
Repeat seed and import to verify operator changes and incident counts remain
stable. Keep real-model evaluation separate from deterministic demo tests.

For a complete MVP delivery, provide source code, Docker Compose,
`.env.example`, migration and seed
commands, a documented demo boot command, an OpenAPI contract, and a README
with the complete demo walkthrough. Report the checks that actually passed
and any dependencies that prevented verification.

In the final handoff, state what changed, which checks actually ran and
passed, which checks failed or were blocked, and the next runnable command
when applicable. Never claim measured model accuracy, successful migration,
end-to-end coverage, or real-footage analysis without supporting execution.

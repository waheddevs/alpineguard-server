# API and operations

## Contract and limits

The API validates bodies and query parameters with Zod. Unknown fields and
invalid enum values are rejected. Errors use `{ "error": { "code", "message" } }`.

| Setting | Behavior |
| --- | --- |
| Prefix | `/api/v1` |
| Incident pages | Default 1; maximum 100000 |
| Page size | Default 20; maximum 100 |
| Pose interval | `[fromMs, toMs)`, default `[0,10000)`, maximum 30000 ms; `fromMs` <= 21600000 and `toMs` <= 21630000 |
| Pose storage | JSON chunks covering 10000 ms each, indexed by session and start |
| Date filters | ISO 8601 with timezone; `from` inclusive, `to` exclusive |
| Incident ordering | `detectedAt DESC, id DESC` |
| Timeline ordering | `at ASC, id ASC` |
| Request JSON | Maximum 16 KiB |
| Action note | Maximum 1000 characters |
| Manifest | Version 1, maximum 128 MiB; maximum six-hour recording |
| Tracks per frame | Maximum 100 |
| Analysis FPS | Maximum 30; cannot exceed playback FPS |
| Session lifetime | `SESSION_HOURS`, default 12, range 1–168 |
| Login limiter | 10 attempts/minute per direct peer IP; single-instance memory |
| SSE | Single instance, 15-second heartbeat; session rechecked at heartbeat |

CSV ignores pagination and streams matching incidents in batches of 500. It
quotes text and prefixes formula-leading values with an apostrophe. Export
reflects persisted state while streaming; it is not a long-lived database
snapshot if operators make concurrent changes.

`activeIncidents` counts OPEN and IN_PROGRESS. `avgResponseSeconds` is the
mean from detection to first acknowledgment, or null if no incident has been
acknowledged. `activeTracks` sums the first demo sample or last analysis sample
of each available camera's latest registered session. The UI must label this
as a recorded estimate. ONLINE means the configured local video is available,
not that a physical camera is currently connected.

## Security and deployment

Passwords use salted scrypt. Random session tokens are stored only as SHA-256
hashes in PostgreSQL. Login rotates an existing browser session; logout deletes
it. Cookies are HttpOnly, SameSite=Strict, and restricted to `/api/v1`.
Set `COOKIE_SECURE=true` for HTTPS. Production mode rejects insecure cookies
or non-HTTPS trusted origins.

Set `TRUSTED_ORIGINS` to exact browser origins, separated by commas. State
changes without Origin are rejected, including CLI requests. Do not put
credentials in URLs. The API does not trust forwarded IP headers by default;
behind a proxy, its login limit applies to the proxy's IP. Add an edge login
limit per client IP and review proxy trust before a multi-user deployment.

Use the same-origin [proxy configuration](nginx.conf.example) for the Next.js
frontend, REST, media, and SSE. Proxy buffering is disabled for SSE. Do not
expose the media directory as an unauthenticated static location. Only
database-known paths are served, after canonical root containment checks.
Media supports HEAD and one standard/suffix byte range; invalid ranges return
416 with `Content-Range: bytes */size`.

GET `/health` is liveness. GET `/ready` checks PostgreSQL and returns 503 on
failure. Startup fails when configuration or the database is unavailable.
JSON request logs contain method, path, status, and duration, not credentials,
cookies, query strings, request bodies, or video frames. An internal failure
logs its error class and returns a generic message.

The Compose setup is local development: ports bind to loopback, credentials
come from `.env`, and no TLS termination is included. Use HTTPS, externally
managed secrets, backups, and an explicit retention policy for deployment.
Run exactly one API instance for MVP SSE; multiple instances require a shared
event bus. An API crash after commit but before broadcast can lose a
notification; clients must refetch on reconnect. CLI imports are offline
maintenance operations and do not broadcast into another API process.

## Transactions and imports

Incident actions acquire a PostgreSQL row lock, then check the actor/incident/key
idempotency record and workflow. State, timeline, and response record commit
together. Unique event constraints prevent duplicate patrol events. Replays
return the historical response, even if the incident has since advanced;
refetch details when the current state is needed.

Import is an administrative CLI operation, not a public upload endpoint:

```sh
npm run import -- /absolute/path/to/artifacts/session-id/manifest.json
```

Use an absolute manifest path because npm executes the API script from `api`.
Artifact paths inside the manifest are relative to `MEDIA_ROOT`. Every video,
poster, and snapshot must exist within that canonical root and match its
SHA-256 checksum and media signature. Frame timestamps, coordinates, track IDs,
manifest version, and incident-to-frame alignment are validated before the
database transaction. The importer trusts recording dimensions/duration from
the reviewed CLI manifest; it does not independently decode videos in Node.

Imports serialize by session ID with a PostgreSQL advisory lock. An identical
manifest is a no-op. A changed manifest with the same session ID is rejected;
use a new session ID for a new analysis run. Camera/session registration, pose
chunks, incidents, and initial events are committed together. Existing actions
are never overwritten by seed or import.

## Retention and removal

No footage or incident is automatically deleted in the MVP. The operator must
set a retention period appropriate to the deployment. Originals, normalized
playback MP4s, posters, incident snapshots, pose JSON, manifests, model weights,
database backups, and logs each need an explicit storage owner and expiry.

To retire a session, stop imports and place the API in a maintenance window.
Back up the relevant records if retention permits. Record its artifact paths,
then use a database transaction to delete its incidents (cascading timelines
and idempotency records), followed by its VideoSession (cascading pose chunks).
Keep the Camera unless it too is retired. After commit, remove only the
recorded files under the configured media root after checking that no retained
session or incident references them. Never recursively delete an arbitrary
manifest-supplied directory. Remove approved source footage separately from
its original location. Resume the API and verify camera availability and 404s
for retired media. Account for copies in backups according to the same policy.

Expired login sessions are rejected immediately and pruned on subsequent
successful logins. A scheduled database maintenance job may delete expired
AuthSession rows during otherwise idle periods. Changing a seed password in
`.env` does not reset an existing account; rotate its password hash and revoke
its AuthSession rows using an explicit administrative maintenance procedure.

# Verification record

Verified on December 1, 2026 (Asia/Seoul), in the Windows workspace.

| Check | Observed result |
| --- | --- |
| Dependency installation | API lockfile installed; Python virtual environment installed from the local package |
| API build | Prisma Client generated; strict TypeScript compilation passed |
| Typecheck | `npm run typecheck` passed |
| API lint/format | ESLint and Prettier checks passed |
| API unit tests | 6 passed |
| PostgreSQL integration | 9 scenarios passed, plus the enclosing test (10 reported by Node) |
| Database migration | Initial migration applied to fresh real PostgreSQL 17 clusters |
| Seed/import | Initial seed, repeated seed/import, concurrent new imports, and tamper/conflict rejection passed |
| CV tests | 12 passed |
| CV lint/format | Ruff check and format check passed |
| Demo media | Generated 192 H.264 frames, 48 pose samples, 3 incident snapshots; poster visually inspected |
| Local demo | Persistent PostgreSQL initialized, migrated and seeded; actual HTTP smoke passed |
| HTTP smoke | Login, availability, video byte range, pose retrieval, summary, incidents, CSV, SSE connection and logout passed |
| OpenAPI | Generated `docs/openapi.json` from the TypeScript contract |
| Dependency audit | Online npm audit reported zero vulnerabilities |
| Compose/CI YAML | Parsed successfully; five Compose services present |

The integration suite exercised authentication, viewer write denial, trusted
origins, invalid and oversized JSON, pose window boundaries, 206/416/HEAD media
requests, filtering, CSV, concurrent same-key retries, distinct-key patrol
dispatches, stale-response replay, database rollback, post-commit SSE, logout,
repeat imports, and conflicting/tampered manifests. The rollback test injects
a temporary database trigger failure; its generic internal-error log is
expected and the test verifies that no partial state or event escapes.

The CV tests decoded the generated clip with OpenCV and compared snapshots
against the exact playback frames. A test-only adapter also ran the complete
normalization/tracking/rules/export pipeline on that synthetic clip. This is
not evidence of real pose-model inference or ski-slope detection accuracy.

Initial test runs found a PostgreSQL advisory-lock return-type issue, strict
TypeScript issues, and Windows process-shutdown/engine-file-lock issues. These
were corrected and the final build and test suite passed. The local test
runner now falls back to PostgreSQL's own shutdown tool on restricted Windows
hosts. Diagnostic test clusters remain in ignored `.local/pg-test-*` folders;
their database processes were stopped after verification.

## Real client browser verification

On December 1, 2026, Chromium tested the sibling `alpineguard-client` on
`http://localhost:3000` against the running API on `http://localhost:3001`
and persistent PostgreSQL. The client used `NEXT_PUBLIC_MOCK_MODE=false` and
`API_UPSTREAM_URL=http://localhost:3001`; no HTTP responses were mocked.

Result: **6 browser checks passed, 4 failed. The full user workflow failed.**

| Browser check | Observed result |
| --- | --- |
| Operator login | Failed: 403 `UNTRUSTED_ORIGIN` |
| Dashboard and camera switching | Passed with a diagnostic backend-issued session |
| Video playback and seek | Failed: video request returned 404; playback/seek not reached |
| Poster and incident snapshot | Failed: both requests returned 404 |
| Pose window through client proxy | Passed: 30 frames in the first 10 seconds, first offset 0 |
| Incident filter, CSV, reload persistence | Passed |
| SSE connection | Passed; browser notification after mutation not exercised |
| Mobile layout and incident deep link | Passed at 390 x 844 with no horizontal overflow |
| Viewer controls | Passed: all three incident action buttons disabled |
| Logout | Failed: 403 |

Because frontend login failed, downstream checks used real sessions issued
directly by the backend. These diagnostic passes do not establish a working
login-to-logout journey. The browser acknowledge/dispatch/resolve flow and
video/pose visual synchronization remain blocked. No live incident records
were mutated, and diagnostic sessions were revoked after the checks.

The client proxy drops `Origin` on POST requests and excludes video, poster,
and snapshot routes from its allowlist. These explain the observed failures.
It also omits Range forwarding and HEAD support, which need verification
after media routing is corrected. Application code was not changed in this
test pass.

The backend's 6 unit tests, 9 isolated PostgreSQL integration scenarios
(10 tests including the enclosing suite), and 12 CV tests were rerun and
passed. Backend integration independently covers incident transitions and
post-commit SSE; that does not replace browser workflow verification.

Repeat the browser check with both services running and the sibling client's
Playwright Chromium installed:

```powershell
node tests/e2e/live-client.cjs
```

The script exits nonzero on failures. Machine-readable results and failure
screenshots are stored in ignored `.local/e2e-live/`. `CLIENT_ROOT`,
`E2E_CLIENT_URL`, and `E2E_API_URL` can override the default local paths/URLs.

## Not executed here

- Docker image builds and `docker compose up`: Docker is not installed on
  this host. Compose/YAML parsing does not establish container runtime success.
- GitHub Actions execution: the workflow is supplied but no remote repository
  or CI run was created.
- Real ONNX model inference and labeled evaluation: no approved model weights,
  model license review, or real ski footage were supplied. The adapter is
  implemented but model compatibility and detection quality remain unverified.
- Production HTTPS/proxy/load behavior: local validation used HTTP and one
  API instance; review the deployment notes before production use.

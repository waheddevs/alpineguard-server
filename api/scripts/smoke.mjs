import assert from "node:assert/strict";
import { config } from "dotenv";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
config({ path: resolve(root, ".env") });
const origin =
  process.env.SMOKE_ORIGIN ?? `http://localhost:${process.env.PORT ?? 3001}`;
const base = `${origin}/api/v1`;
const health = await fetch(`${base}/ready`);
assert.equal(health.status, 200);
const login = await fetch(`${base}/auth/login`, {
  method: "POST",
  headers: { Origin: origin, "Content-Type": "application/json" },
  body: JSON.stringify({
    username: "operator",
    password: process.env.DEMO_OPERATOR_PASSWORD,
  }),
});
assert.equal(
  login.status,
  200,
  "Operator login failed; check .env credentials",
);
const cookie = login.headers.get("set-cookie").split(";")[0];
const request = (path, options = {}) =>
  fetch(`${origin}${path}`, {
    ...options,
    headers: { Cookie: cookie, Origin: origin, ...options.headers },
  });
try {
  const cameras = await (await request("/api/v1/cameras")).json();
  const camera = cameras.items.find((c) => c.status === "ONLINE");
  assert.ok(camera);
  const video = await request(camera.videoUrl, {
    headers: { Range: "bytes=0-31" },
  });
  assert.equal(video.status, 206);
  assert.equal((await video.arrayBuffer()).byteLength, 32);
  const pose = await (
    await request(
      `/api/v1/sessions/${camera.sessionId}/pose?fromMs=0&toMs=10000`,
    )
  ).json();
  assert.ok(pose.frames.length);
  const summary = await (await request("/api/v1/summary")).json();
  const incidents = await (await request("/api/v1/incidents")).json();
  assert.ok(incidents.total);
  const csv = await request("/api/v1/incidents/export");
  assert.equal(csv.status, 200);
  await csv.text();
  const abort = new AbortController();
  const events = await request("/api/v1/events", { signal: abort.signal });
  assert.match(events.headers.get("content-type"), /text\/event-stream/);
  const reader = events.body.getReader();
  await reader.read();
  abort.abort();
  await reader.cancel().catch(() => {});
  console.log(
    JSON.stringify({
      smoke: "passed",
      cameras: cameras.items.length,
      poseFrames: pose.frames.length,
      incidents: incidents.total,
      summary,
    }),
  );
} finally {
  const logout = await request("/api/v1/auth/logout", { method: "POST" });
  assert.equal(logout.status, 204);
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { INestApplication } from "@nestjs/common";
import { createApp } from "../src/app";
import { Db } from "../src/db";
import { projectRoot, readConfig } from "../src/config";
import { seed } from "../prisma/seed";
import { importManifest } from "../src/artifacts/import";
import { Events } from "../src/modules/events/events";

test(
  "authenticated API, media, concurrency, SSE, imports and demo smoke",
  { timeout: 60000 },
  async (t) => {
    assert.equal(
      process.env.TEST_DATABASE_ISOLATED,
      "true",
      "Use the isolated runner, or explicitly opt in with a fresh test database",
    );
    let app: INestApplication | undefined;
    try {
      app = await createApp();
      await app.listen(0, "127.0.0.1");
      const base = `${await app.getUrl()}/api/v1`;
      const origin = readConfig().origins[0];
      const db = app.get(Db);
      const emitted: string[] = [];
      const subscription = app
        .get(Events)
        .changes.subscribe((id) => emitted.push(id));
      const request = (path: string, cookie = "", options: RequestInit = {}) =>
        fetch(`${base}${path}`, {
          ...options,
          headers: {
            Origin: origin,
            ...(cookie ? { Cookie: cookie } : {}),
            ...options.headers,
          },
        });
      const login = async (username: string, password: string) => {
        const res = await request("/auth/login", "", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password }),
        });
        assert.equal(res.status, 200);
        return res.headers.get("set-cookie")!.split(";")[0];
      };
      const cookie = await login(
        "operator",
        process.env.DEMO_OPERATOR_PASSWORD!,
      );
      const viewer = await login("viewer", process.env.DEMO_VIEWER_PASSWORD!);
      const incident = "demo-session-fall-open";
      const action = (
        name: string,
        key = randomUUID(),
        auth = cookie,
        note?: string,
      ) =>
        request(`/incidents/${incident}/actions`, auth, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": key,
          },
          body: JSON.stringify({
            action: name,
            ...(note === undefined ? {} : { note }),
          }),
        });
      await t.test(
        "health, authentication, Origin and role checks",
        async () => {
          assert.equal((await request("/health")).status, 200);
          assert.equal((await request("/ready")).status, 200);
          for (const path of [
            "/cameras",
            "/events",
            "/sessions/demo-session/video",
            "/incidents",
          ])
            assert.equal((await request(path)).status, 401);
          assert.equal(
            (await action("ACKNOWLEDGE", randomUUID(), viewer)).status,
            403,
          );
          assert.equal(
            (
              await fetch(`${base}/auth/logout`, {
                method: "POST",
                headers: { Cookie: viewer },
              })
            ).status,
            403,
          );
          assert.equal((await request("/auth/me", cookie)).status, 200);
          assert.equal((await action("RESOLVE")).status, 409);
          assert.equal(emitted.length, 0);
        },
      );
      await t.test(
        "camera availability, summary and pose boundaries",
        async () => {
          const cameras = await (await request("/cameras", cookie)).json();
          assert.equal(cameras.items.length, 3);
          assert.equal(
            cameras.items.filter(
              (c: { status: string }) => c.status === "ONLINE",
            ).length,
            1,
          );
          const summary = await (await request("/summary", cookie)).json();
          assert.deepEqual(summary.counts, {
            open: 1,
            inProgress: 1,
            resolved: 1,
          });
          assert.equal(summary.activeTracks, 3);
          assert.equal(summary.avgResponseSeconds, 30);
          const first = await (
            await request("/sessions/demo-session/pose?fromMs=0&toMs=1", cookie)
          ).json();
          assert.equal(first.frames.length, 1);
          assert.equal(first.frames[0].tMs, 0);
          const last = await (
            await request(
              "/sessions/demo-session/pose?fromMs=15667&toMs=16000",
              cookie,
            )
          ).json();
          assert.equal(last.frames.length, 1);
          assert.equal(last.frames[0].tMs, 15667);
          assert.equal(
            (
              await request(
                "/sessions/demo-session/pose?fromMs=999999999999&toMs=1000000000000",
                cookie,
              )
            ).status,
            400,
          );
          assert.equal(
            (
              await request(
                "/sessions/demo-session/pose?fromMs=0&toMs=30001",
                cookie,
              )
            ).status,
            400,
          );
          assert.equal(
            (await request("/sessions/missing/pose", cookie)).status,
            404,
          );
        },
      );
      await t.test(
        "authenticated media, HEAD, suffix ranges and 416",
        async () => {
          const response = await request(
            "/sessions/demo-session/video",
            cookie,
            { headers: { Range: "bytes=0-31" } },
          );
          assert.equal(response.status, 206);
          assert.equal((await response.arrayBuffer()).byteLength, 32);
          assert.match(response.headers.get("content-range")!, /^bytes 0-31\//);
          const head = await request("/sessions/demo-session/video", cookie, {
            method: "HEAD",
          });
          assert.equal(head.status, 200);
          assert.equal((await head.text()).length, 0);
          const suffix = await request("/sessions/demo-session/video", cookie, {
            headers: { Range: "bytes=-20" },
          });
          assert.equal(suffix.status, 206);
          assert.equal((await suffix.arrayBuffer()).byteLength, 20);
          const invalid = await request(
            "/sessions/demo-session/video",
            cookie,
            { headers: { Range: "bytes=999999999-" } },
          );
          assert.equal(invalid.status, 416);
          assert.match(invalid.headers.get("content-range")!, /^bytes \*\//);
          assert.equal(
            (
              await request(`/incidents/${incident}/snapshot`, cookie)
            ).headers.get("content-type"),
            "image/jpeg",
          );
        },
      );
      await t.test("filters, pagination, CSV and validation", async () => {
        const malformed = await request(
          "/incidents/demo-session-fall-open/actions",
          cookie,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{broken",
          },
        );
        assert.equal(malformed.status, 400);
        assert.ok((await malformed.json()).error.code);
        const oversized = await request(
          "/incidents/demo-session-fall-open/actions",
          cookie,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ note: "x".repeat(20000) }),
          },
        );
        assert.equal(oversized.status, 413);
        const list = await (
          await request("/incidents?status=OPEN&pageSize=1", cookie)
        ).json();
        assert.equal(list.total, 1);
        assert.equal(list.items[0].id, incident);
        const csv = await request("/incidents/export?status=OPEN", cookie);
        assert.equal(csv.status, 200);
        const text = await csv.text();
        assert.ok(text.includes(incident));
        assert.ok(!text.includes("fall-resolved"));
        assert.equal(
          (await request("/incidents?severity=WRONG", cookie)).status,
          400,
        );
        assert.equal(
          (await request("/incidents?pageSize=101", cookie)).status,
          400,
        );
        assert.equal((await request("/openapi.json", cookie)).status, 200);
      });
      await t.test(
        "database rollback leaves no action, idempotency record, or event",
        async () => {
          await db.$executeRawUnsafe(
            `CREATE FUNCTION test_reject_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.note = 'simulate-failure' THEN RAISE EXCEPTION 'test rollback'; END IF; RETURN NEW; END $$`,
          );
          await db.$executeRawUnsafe(
            `CREATE TRIGGER test_reject_event BEFORE INSERT ON "IncidentEvent" FOR EACH ROW EXECUTE FUNCTION test_reject_event()`,
          );
          const key = randomUUID();
          try {
            const response = await action(
              "ACKNOWLEDGE",
              key,
              cookie,
              "simulate-failure",
            );
            assert.equal(response.status, 500);
            assert.equal((await response.json()).error.code, "INTERNAL_ERROR");
            assert.equal(
              (await db.incident.findUniqueOrThrow({ where: { id: incident } }))
                .status,
              "OPEN",
            );
            assert.equal(
              await db.idempotencyRecord.count({ where: { key } }),
              0,
            );
            assert.equal(emitted.length, 0);
          } finally {
            await db.$executeRawUnsafe(
              `DROP TRIGGER test_reject_event ON "IncidentEvent"`,
            );
            await db.$executeRawUnsafe(`DROP FUNCTION test_reject_event()`);
          }
        },
      );
      await t.test(
        "concurrent retries, post-commit SSE and rollback silence",
        async () => {
          const controller = new AbortController();
          const stream = await request("/events", cookie, {
            signal: controller.signal,
          });
          const reader = stream.body!.getReader();
          await reader.read(); // Initial comment proves the subscription is ready.
          const key = randomUUID();
          const responses = await Promise.all([
            action("ACKNOWLEDGE", key),
            action("ACKNOWLEDGE", key),
          ]);
          assert.deepEqual(
            responses.map((r) => r.status),
            [200, 200],
          );
          const bodies = await Promise.all(responses.map((r) => r.json()));
          assert.deepEqual(bodies[0], bodies[1]);
          assert.equal(emitted.length, 1);
          const event = await Promise.race([
            reader.read(),
            new Promise<never>((_, reject) =>
              setTimeout(
                () => reject(new Error("SSE timed out")),
                3000,
              ).unref(),
            ),
          ]);
          assert.match(
            new TextDecoder().decode(event.value),
            /event: incident.changed/,
          );
          assert.equal(
            (await db.incident.findUniqueOrThrow({ where: { id: incident } }))
              .status,
            "IN_PROGRESS",
          );
          controller.abort();
          await reader.cancel().catch(() => {});
          assert.equal(
            (await action("ACKNOWLEDGE", key, cookie, "changed")).status,
            409,
          );
          assert.equal((await action("ACKNOWLEDGE")).status, 409);
          assert.equal(emitted.length, 1);
          const dispatches = await Promise.all([
            action("DISPATCH_PATROL"),
            action("DISPATCH_PATROL"),
          ]);
          assert.deepEqual(dispatches.map((r) => r.status).sort(), [200, 409]);
          assert.equal(
            await db.incidentEvent.count({
              where: { incidentId: incident, type: "PATROL_SIMULATED" },
            }),
            1,
          );
          assert.equal(emitted.length, 2);
          assert.equal((await action("RESOLVE")).status, 200);
          const old = await (await action("ACKNOWLEDGE", key)).json();
          assert.equal(old.status, "IN_PROGRESS");
          assert.equal(emitted.length, 3);
          assert.equal(
            (await (await request(`/incidents/${incident}`, cookie)).json())
              .status,
            "RESOLVED",
          );
        },
      );
      await t.test(
        "repeat seed/import preserve actions and reject malformed artifacts",
        async () => {
          const before = await db.incidentEvent.count();
          await seed(db);
          const results = await Promise.all([
            importManifest(
              db,
              readConfig().mediaRoot,
              resolve(readConfig().mediaRoot, "demo/manifest.json"),
            ),
            importManifest(
              db,
              readConfig().mediaRoot,
              resolve(readConfig().mediaRoot, "demo/manifest.json"),
            ),
          ]);
          assert.ok(results.every((r) => !r.imported));
          assert.equal(await db.incidentEvent.count(), before);
          assert.equal(await db.incident.count(), 3);
          assert.equal(
            (await db.incident.findUniqueOrThrow({ where: { id: incident } }))
              .status,
            "RESOLVED",
          );
          await assert.rejects(
            importManifest(
              db,
              projectRoot,
              resolve(readConfig().mediaRoot, "demo/manifest.json"),
            ),
          );
        },
      );
      await t.test(
        "new concurrent imports deduplicate and changed/tampered manifests fail",
        async () => {
          await mkdir(resolve(projectRoot, ".local"), { recursive: true });
          const dir = await mkdtemp(
            resolve(projectRoot, ".local/import-test-"),
          );
          const path = resolve(dir, "manifest.json");
          const manifest = JSON.parse(
            await readFile(
              resolve(readConfig().mediaRoot, "demo/manifest.json"),
              "utf8",
            ),
          );
          manifest.sessionId = "concurrent-import";
          await writeFile(path, JSON.stringify(manifest));
          const results = await Promise.all([
            importManifest(db, readConfig().mediaRoot, path),
            importManifest(db, readConfig().mediaRoot, path),
          ]);
          assert.deepEqual(results.map((r) => r.imported).sort(), [
            false,
            true,
          ]);
          assert.equal(
            await db.incident.count({
              where: { sessionId: "concurrent-import" },
            }),
            3,
          );
          manifest.camera.name = "Changed";
          await writeFile(path, JSON.stringify(manifest));
          await assert.rejects(
            importManifest(db, readConfig().mediaRoot, path),
            /different artifacts/,
          );
          manifest.sessionId = "tampered-import";
          manifest.video.sha256 = "0".repeat(64);
          await writeFile(path, JSON.stringify(manifest));
          await assert.rejects(
            importManifest(db, readConfig().mediaRoot, path),
            /checksum mismatch/,
          );
          assert.equal(
            await db.videoSession.count({ where: { id: "tampered-import" } }),
            0,
          );
        },
      );
      await t.test(
        "logout invalidates persisted cookie and viewer can log out",
        async () => {
          assert.equal(
            (await request("/auth/logout", viewer, { method: "POST" })).status,
            204,
          );
          assert.equal((await request("/auth/me", viewer)).status, 401);
          assert.equal(
            (await request("/auth/logout", cookie, { method: "POST" })).status,
            204,
          );
          assert.equal((await request("/auth/me", cookie)).status, 401);
        },
      );
      subscription.unsubscribe();
    } finally {
      await app?.close();
    }
  },
);

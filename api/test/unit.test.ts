import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { byteRange, safePath } from "../src/modules/sessions/media.service";
import { csvCell, filters } from "../src/modules/incidents/incidents.service";
import { hashPassword, verifyPassword } from "../src/modules/auth/password";
import { manifestSchema } from "../src/artifacts/schema";
import { readFile } from "node:fs/promises";
import { projectRoot } from "../src/config";

test("range semantics: bounded, open, suffix, clamped, and invalid", () => {
  assert.deepEqual(byteRange("bytes=0-9", 100), { start: 0, end: 9 });
  assert.deepEqual(byteRange("bytes=90-", 100), { start: 90, end: 99 });
  assert.deepEqual(byteRange("bytes=-10", 100), { start: 90, end: 99 });
  assert.deepEqual(byteRange("bytes=0-1000", 100), { start: 0, end: 99 });
  for (const range of [
    "bytes=-0",
    "bytes=100-",
    "bytes=2-1",
    "bytes=0-1,4-5",
    "bytes=-",
    "garbage",
  ])
    assert.throws(() => byteRange(range, 100));
});
test("CSV quotes correctly and neutralizes formulas behind whitespace", () => {
  assert.equal(csvCell('hello,"world"'), '"hello,""world"""');
  for (const value of [
    "=1+1",
    "+CMD",
    "-3",
    "@SUM(A1)",
    '  =HYPERLINK("x")',
    "\tdata",
    "\n=1",
  ])
    assert.ok(csvCell(value).startsWith("\"'"));
  assert.equal(csvCell(null), '""');
});
test("filters reject unbounded, reversed, or malformed requests", () => {
  for (const query of [
    { pageSize: 101 },
    { page: 0 },
    { status: "BAD" },
    { from: "yesterday" },
    { from: "2026-01-02T00:00:00Z", to: "2026-01-01T00:00:00Z" },
  ])
    assert.equal(filters.safeParse(query).success, false);
});
test("password hashes are salted and checked", async () => {
  const a = await hashPassword("test-password-123");
  const b = await hashPassword("test-password-123");
  assert.notEqual(a, b);
  assert.equal(await verifyPassword("test-password-123", a), true);
  assert.equal(await verifyPassword("wrong", a), false);
});
test("media paths cannot traverse outside the configured root", async () => {
  const parent = resolve(projectRoot, ".local");
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(resolve(parent, "path-test-"));
  await writeFile(resolve(root, "ok.jpg"), "fixture");
  assert.equal(await safePath(root, "ok.jpg"), resolve(root, "ok.jpg"));
  await assert.rejects(safePath(root, "../../AGENTS.md"));
  await assert.rejects(safePath(root, resolve(projectRoot, "AGENTS.md")));
});
test("manifest rejects unaligned events, unknown versions, and duplicate tracks", async () => {
  const base = JSON.parse(
    await readFile(
      resolve(projectRoot, "artifacts/demo/manifest.json"),
      "utf8",
    ),
  );
  assert.equal(manifestSchema.safeParse(base).success, true);
  assert.equal(
    manifestSchema.safeParse({ ...base, schemaVersion: 2 }).success,
    false,
  );
  const unaligned = structuredClone(base);
  unaligned.incidents[0].videoTimeMs = 1;
  assert.equal(manifestSchema.safeParse(unaligned).success, false);
  const duplicate = structuredClone(base);
  duplicate.frames[0].tracks.push(duplicate.frames[0].tracks[0]);
  assert.equal(manifestSchema.safeParse(duplicate).success, false);
});

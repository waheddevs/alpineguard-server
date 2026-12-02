import EmbeddedPostgres from "embedded-postgres";
import { config } from "dotenv";
import { access, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer } from "node:net";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
config({ path: resolve(root, ".env") });
const url = new URL(process.env.DATABASE_URL ?? "");
if (!["localhost", "127.0.0.1"].includes(url.hostname))
  throw new Error("Local demo requires a loopback DATABASE_URL");
if (!/^[a-zA-Z0-9_]+$/.test(url.pathname.slice(1)))
  throw new Error("Use a simple local database name");
const port = Number(url.port || 5432);
const probe = createServer();
await new Promise((done, reject) => {
  probe.once("error", reject);
  probe.listen(port, "127.0.0.1", done);
});
await new Promise((done) => probe.close(done));
const directory = resolve(root, ".local/demo-db");
await mkdir(directory, { recursive: true });
const pg = new EmbeddedPostgres({
  databaseDir: directory,
  port,
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  persistent: true,
  authMethod: "scram-sha-256",
  autoRehydrateSymlinks: true,
  postgresFlags: ["-h", "127.0.0.1"],
  onLog: () => {},
  onError: () => {},
});
const env = { ...process.env, PROJECT_ROOT: root };
let api;
function run(command, args, cwd = root) {
  return new Promise((done, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: "inherit",
      windowsHide: true,
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? done() : reject(new Error(`Setup failed (${code})`)),
    );
  });
}
let stopping;
async function shutdown() {
  if (stopping) return stopping;
  stopping = (async () => {
    if (api && api.exitCode === null) api.kill();
    if (process.platform === "win32") {
      const { pg_ctl } = await import("@embedded-postgres/windows-x64");
      const stop = pg.stop();
      const done = await Promise.race([
        stop.then(() => true),
        new Promise((r) => setTimeout(() => r(false), 1000)),
      ]);
      if (!done)
        await run(pg_ctl, ["-D", directory, "-m", "fast", "-w", "stop"]);
      await stop;
    } else await pg.stop();
  })();
  return stopping;
}
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
try {
  let initialized = true;
  try {
    await access(resolve(directory, "PG_VERSION"));
  } catch {
    initialized = false;
  }
  if (!initialized) await pg.initialise();
  await pg.start();
  const client = pg.getPgClient();
  await client.connect();
  const found = await client.query(
    "SELECT 1 FROM pg_database WHERE datname = $1",
    [url.pathname.slice(1)],
  );
  await client.end();
  if (!found.rowCount) await pg.createDatabase(url.pathname.slice(1));
  const python =
    process.env.PYTHON ??
    resolve(
      root,
      process.platform === "win32"
        ? ".venv/Scripts/python.exe"
        : ".venv/bin/python",
    );
  await run(python, [
    "-m",
    "alpine_guard",
    "demo",
    "--root",
    resolve(root, process.env.MEDIA_ROOT ?? "artifacts"),
  ]);
  await run(
    process.execPath,
    ["dist/src/cli.js", "migrate"],
    resolve(root, "api"),
  );
  await run(process.execPath, ["dist/prisma/seed.js"], resolve(root, "api"));
  api = spawn(process.execPath, ["dist/src/main.js"], {
    cwd: resolve(root, "api"),
    env,
    stdio: "inherit",
    windowsHide: true,
  });
  console.log(
    `Demo API starting at http://localhost:${process.env.PORT ?? 3001}/api/v1. Credentials are in .env. Press Ctrl+C to stop.`,
  );
  await new Promise((done, reject) => {
    api.on("exit", done);
    api.on("error", reject);
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await shutdown();
}

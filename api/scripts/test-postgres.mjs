import EmbeddedPostgres from "embedded-postgres";
import { mkdir, mkdtemp } from "node:fs/promises";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const api = resolve(fileURLToPath(new URL("..", import.meta.url)));
const root = resolve(api, "..");
await mkdir(resolve(root, ".local"), { recursive: true });
const directory = await mkdtemp(resolve(root, ".local/pg-test-"));
const probe = createServer();
await new Promise((r) => probe.listen(0, "127.0.0.1", r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const password = randomBytes(24).toString("hex");
const pg = new EmbeddedPostgres({
  databaseDir: directory,
  user: "alpine",
  password,
  port,
  persistent: true,
  authMethod: "scram-sha-256",
  autoRehydrateSymlinks: true,
  postgresFlags: ["-h", "127.0.0.1"],
  onLog: () => {},
  onError: () => {},
});
const env = {
  ...process.env,
  DATABASE_URL: `postgresql://alpine:${password}@127.0.0.1:${port}/alpineguard_test?schema=public`,
  NODE_ENV: "test",
  PROJECT_ROOT: root,
  MEDIA_ROOT: resolve(root, "artifacts"),
  TRUSTED_ORIGINS: "http://localhost:3001",
  COOKIE_SECURE: "false",
  DEMO_OPERATOR_PASSWORD: randomBytes(18).toString("hex"),
  DEMO_VIEWER_PASSWORD: randomBytes(18).toString("hex"),
  TEST_DATABASE_ISOLATED: "true",
};
function run(args) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: api,
      env,
      stdio: "inherit",
      windowsHide: true,
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolveRun() : reject(new Error(`Command failed (${code})`)),
    );
  });
}
try {
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("alpineguard_test");
  await run(["dist/src/cli.js", "migrate"]);
  await run(["dist/prisma/seed.js"]);
  await run([
    "--test",
    "--test-concurrency=1",
    "dist/test/integration.test.js",
  ]);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  const stopping = pg.stop();
  if (process.platform === "win32") {
    // Restricted Windows hosts may deny the library's taskkill command.
    // Fall back to PostgreSQL's own shutdown command for this exact cluster.
    const stopped = await Promise.race([
      stopping.then(() => true),
      new Promise((r) => setTimeout(() => r(false), 1000)),
    ]);
    if (!stopped) {
      const require = createRequire(import.meta.url);
      const pgCtl = resolve(
        require.resolve("@embedded-postgres/windows-x64"),
        "../../native/bin/pg_ctl.exe",
      );
      await new Promise((done, reject) => {
        const child = spawn(
          pgCtl,
          ["-D", directory, "-m", "fast", "-w", "stop"],
          { stdio: "inherit", windowsHide: true },
        );
        child.on("error", reject);
        child.on("exit", done);
      });
    }
  }
  await stopping;
}
// Keep the isolated cluster under ignored .local for diagnosis; never delete user databases.

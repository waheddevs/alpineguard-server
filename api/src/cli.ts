import { PrismaClient } from "@prisma/client";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { readConfig, projectRoot } from "./config";
import { importManifest } from "./artifacts/import";

async function main() {
  const config = readConfig();
  const command = process.argv[2];
  if (command === "migrate") {
    const cli = require.resolve("prisma/build/index.js");
    const result = spawnSync(
      process.execPath,
      [
        cli,
        "migrate",
        "deploy",
        "--schema",
        resolve(projectRoot, "api/prisma/schema.prisma"),
      ],
      { stdio: "inherit", env: process.env },
    );
    process.exitCode = result.status ?? 1;
    return;
  }
  if (command !== "import" || !process.argv[3])
    throw new Error("Usage: npm run import -- <manifest.json>");
  const db = new PrismaClient();
  try {
    console.log(
      JSON.stringify(
        await importManifest(db, config.mediaRoot, resolve(process.argv[3])),
      ),
    );
  } finally {
    await db.$disconnect();
  }
}
void main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

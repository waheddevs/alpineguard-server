import { PrismaClient } from "@prisma/client";
import { resolve } from "node:path";
import { z } from "zod";
import { readConfig } from "../src/config";
import { hashPassword } from "../src/modules/auth/password";
import { importManifest } from "../src/artifacts/import";

export async function seed(db: PrismaClient) {
  const config = readConfig();
  const password = z
    .string()
    .min(12)
    .max(256)
    .parse(process.env.DEMO_OPERATOR_PASSWORD);
  if (password.startsWith("replace-with-"))
    throw new Error("Set a real DEMO_OPERATOR_PASSWORD");
  const viewer = process.env.DEMO_VIEWER_PASSWORD;
  if (
    viewer &&
    (viewer.startsWith("replace-with-") ||
      viewer.length < 12 ||
      viewer.length > 256)
  )
    throw new Error("Set a real DEMO_VIEWER_PASSWORD or omit it");
  // Existing accounts and operator actions are intentionally never reset.
  await db.user.upsert({
    where: { username: "operator" },
    create: {
      id: "demo-operator",
      username: "operator",
      displayName: "Demo Operator",
      role: "OPERATOR",
      passwordHash: await hashPassword(password),
    },
    update: {},
  });
  if (viewer)
    await db.user.upsert({
      where: { username: "viewer" },
      create: {
        id: "demo-viewer",
        username: "viewer",
        displayName: "Demo Viewer",
        role: "VIEWER",
        passwordHash: await hashPassword(viewer),
      },
      update: {},
    });
  for (const camera of [
    { id: "ridge", name: "Ridge Watch", zone: "Upper Ridge" },
    { id: "lodge", name: "Lodge Approach", zone: "Base Area" },
  ])
    await db.camera.upsert({
      where: { id: camera.id },
      create: camera,
      update: {},
    });
  return importManifest(
    db,
    config.mediaRoot,
    resolve(config.mediaRoot, "demo", "manifest.json"),
  );
}
if (require.main === module) {
  const db = new PrismaClient();
  seed(db)
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
}

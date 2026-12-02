import { readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const password = randomBytes(24).toString("hex");
let template = await readFile(resolve(root, ".env.example"), "utf8");
template = template
  .replaceAll("local-development-only", password)
  .replace(
    "replace-with-at-least-12-characters",
    randomBytes(18).toString("hex"),
  )
  .replace(
    "replace-with-a-different-password",
    randomBytes(18).toString("hex"),
  );
try {
  await writeFile(resolve(root, ".env"), template, { flag: "wx", mode: 0o600 });
  console.log(
    "Created .env with random local credentials. Read it locally for the operator and viewer passwords.",
  );
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.log("Existing .env preserved.");
}

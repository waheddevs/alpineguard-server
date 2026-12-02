import { config as dotenv } from "dotenv";
import { basename, resolve } from "node:path";
import { z } from "zod";

export const projectRoot = resolve(
  process.env.PROJECT_ROOT ?? (basename(process.cwd()) === "api" ? ".." : "."),
);
dotenv({ path: resolve(projectRoot, ".env") });
const schema = z.object({
  DATABASE_URL: z
    .string()
    .url()
    .refine((v) => /^postgres(ql)?:/.test(v)),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  TRUSTED_ORIGINS: z
    .string()
    .default("http://localhost:3001,http://localhost:3000"),
  COOKIE_SECURE: z.enum(["true", "false"]).default("false"),
  SESSION_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  MEDIA_ROOT: z.string().default("./artifacts"),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
});
export function readConfig() {
  const env = schema.parse(process.env);
  const origins = env.TRUSTED_ORIGINS.split(",").map((v) => {
    const url = new URL(v.trim());
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      throw new Error(
        "TRUSTED_ORIGINS must contain HTTP(S) origins without paths or credentials",
      );
    }
    return url.origin;
  });
  if (
    env.NODE_ENV === "production" &&
    (env.COOKIE_SECURE !== "true" ||
      origins.some((v) => !v.startsWith("https:")))
  ) {
    throw new Error(
      "Production requires secure cookies and HTTPS trusted origins",
    );
  }
  return {
    ...env,
    origins,
    mediaRoot: resolve(projectRoot, env.MEDIA_ROOT),
    secure: env.COOKIE_SECURE === "true",
  };
}
export type Config = ReturnType<typeof readConfig>;
export const CONFIG = Symbol("CONFIG");

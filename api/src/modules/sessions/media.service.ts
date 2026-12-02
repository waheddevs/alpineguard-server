import { Inject, Injectable } from "@nestjs/common";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { Request, Response } from "express";
import { CONFIG, Config } from "../../config";
import { ApiError } from "../../http";

export async function safePath(root: string, name: string) {
  if (isAbsolute(name) || name.includes("\0"))
    throw new Error("Invalid relative artifact path");
  const canonicalRoot = await realpath(root);
  const candidate = await realpath(resolve(canonicalRoot, name));
  const rel = relative(canonicalRoot, candidate);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))
    throw new Error("Artifact outside media root");
  if (!(await stat(candidate)).isFile())
    throw new Error("Artifact is not a file");
  return candidate;
}
export function byteRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | undefined {
  if (!header) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2]) || size < 1)
    throw new ApiError(
      416,
      "INVALID_RANGE",
      "Requested range is not satisfiable",
    );
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start >= size ||
    end < start
  )
    throw new ApiError(
      416,
      "INVALID_RANGE",
      "Requested range is not satisfiable",
    );
  return { start, end };
}
@Injectable()
export class MediaService {
  constructor(@Inject(CONFIG) private config: Config) {}
  async available(path: string) {
    try {
      await safePath(this.config.mediaRoot, path);
      return true;
    } catch {
      return false;
    }
  }
  async send(name: string, contentType: string, req: Request, res: Response) {
    let path: string;
    try {
      path = await safePath(this.config.mediaRoot, name);
    } catch {
      throw new ApiError(404, "MEDIA_UNAVAILABLE", "Media is unavailable");
    }
    const { size } = await stat(path);
    res.set({
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    let range;
    try {
      range = byteRange(req.headers.range, size);
    } catch (error) {
      res.setHeader("Content-Range", `bytes */${size}`);
      throw error;
    }
    if (range) {
      res.status(206);
      res.setHeader(
        "Content-Range",
        `bytes ${range.start}-${range.end}/${size}`,
      );
    }
    res.setHeader("Content-Length", range ? range.end - range.start + 1 : size);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    try {
      await pipeline(createReadStream(path, range), res);
    } catch (error) {
      if (!res.destroyed) throw error;
    }
  }
}

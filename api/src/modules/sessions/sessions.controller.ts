import { Controller, Get, Param, Query, Req, Res } from "@nestjs/common";
import { Request, Response } from "express";
import { z } from "zod";
import { Db } from "../../db";
import { ApiError } from "../../http";
import { MediaService } from "./media.service";
import { poseFrameSchema } from "../../artifacts/schema";

@Controller("sessions")
export class SessionsController {
  constructor(
    private db: Db,
    private media: MediaService,
  ) {}
  @Get(":id/pose")
  async pose(@Param("id") sessionId: string, @Query() query: unknown) {
    const q = z
      .object({
        fromMs: z.coerce.number().int().min(0).max(21600000).default(0),
        toMs: z.coerce.number().int().min(1).max(21630000).default(10000),
      })
      .strict()
      .refine(
        (v) => v.toMs > v.fromMs && v.toMs - v.fromMs <= 30000,
        "Pose window must be between 1 and 30000 ms",
      )
      .parse(query);
    if (
      !(await this.db.videoSession.findUnique({
        where: { id: sessionId },
        select: { id: true },
      }))
    )
      throw new ApiError(404, "NOT_FOUND", "Session not found");
    const chunks = await this.db.poseChunk.findMany({
      where: {
        sessionId,
        startMs: { gte: Math.floor(q.fromMs / 10000) * 10000, lt: q.toMs },
      },
      orderBy: { startMs: "asc" },
    });
    const frames = chunks
      .flatMap((c) => z.array(poseFrameSchema).parse(c.frames))
      .filter((f) => f.tMs >= q.fromMs && f.tMs < q.toMs);
    return { frames };
  }
  @Get(":id/video")
  async video(
    @Param("id") id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.send(id, "video", req, res);
  }
  @Get(":id/poster")
  async poster(
    @Param("id") id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.send(id, "poster", req, res);
  }
  private async send(
    id: string,
    kind: "video" | "poster",
    req: Request,
    res: Response,
  ) {
    const session = await this.db.videoSession.findUnique({ where: { id } });
    if (!session) throw new ApiError(404, "NOT_FOUND", "Session not found");
    await this.media.send(
      kind === "video" ? session.videoPath : session.posterPath,
      kind === "video" ? "video/mp4" : "image/jpeg",
      req,
      res,
    );
  }
}

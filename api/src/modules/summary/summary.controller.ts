import { Controller, Get } from "@nestjs/common";
import { Db } from "../../db";
import { CamerasService } from "../cameras/cameras.controller";
import { poseFrameSchema } from "../../artifacts/schema";
import { z } from "zod";

@Controller("summary")
export class SummaryController {
  constructor(
    private db: Db,
    private cameras: CamerasService,
  ) {}
  @Get()
  async summary() {
    const cameras = await this.cameras.list();
    const [counts, average] = await this.db.$transaction([
      this.db.$queryRaw<
        { status: string; total: number }[]
      >`SELECT status, COUNT(*)::int AS total FROM "Incident" GROUP BY status`,
      this.db.$queryRaw<
        { value: number | null }[]
      >`SELECT AVG(EXTRACT(EPOCH FROM ("acknowledgedAt" - "detectedAt")))::float8 AS value FROM "Incident" WHERE "acknowledgedAt" IS NOT NULL`,
    ]);
    let activeTracks = 0;
    for (const camera of cameras.filter(
      (c) => c.status === "ONLINE" && c.sessionId,
    )) {
      const chunk = await this.db.poseChunk.findFirst({
        where: { sessionId: camera.sessionId! },
        orderBy: { startMs: camera.sourceMode === "DEMO" ? "asc" : "desc" },
      });
      if (chunk) {
        const frames = z.array(poseFrameSchema).parse(chunk.frames);
        activeTracks +=
          (camera.sourceMode === "DEMO" ? frames[0] : frames.at(-1))?.tracks
            .length ?? 0;
      }
    }
    const count = (s: string) => counts.find((c) => c.status === s)?.total ?? 0;
    return {
      onlineCameras: cameras.filter((c) => c.status === "ONLINE").length,
      totalCameras: cameras.length,
      activeTracks,
      activeIncidents: count("OPEN") + count("IN_PROGRESS"),
      avgResponseSeconds: average[0]?.value ?? null,
      counts: {
        open: count("OPEN"),
        inProgress: count("IN_PROGRESS"),
        resolved: count("RESOLVED"),
      },
    };
  }
}

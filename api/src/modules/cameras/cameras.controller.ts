import { Controller, Get, Injectable } from "@nestjs/common";
import { Db } from "../../db";
import { MediaService } from "../sessions/media.service";

@Injectable()
export class CamerasService {
  constructor(
    private db: Db,
    private media: MediaService,
  ) {}
  async list() {
    const cameras = await this.db.camera.findMany({
      orderBy: { id: "asc" },
      include: {
        sessions: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
      },
    });
    return Promise.all(
      cameras.map(async (c) => {
        const s = c.sessions[0];
        const available = s ? await this.media.available(s.videoPath) : false;
        return {
          id: c.id,
          name: c.name,
          zone: c.zone,
          status: available ? "ONLINE" : "OFFLINE",
          sessionId: s?.id ?? null,
          videoUrl: available
            ? `/api/v1/sessions/${encodeURIComponent(s.id)}/video`
            : null,
          posterUrl:
            s && (await this.media.available(s.posterPath))
              ? `/api/v1/sessions/${encodeURIComponent(s.id)}/poster`
              : null,
          sourceMode: s?.sourceMode ?? "DEMO",
          sourceFps: s?.sourceFps ?? null,
          analysisFps: s?.analysisFps ?? null,
        };
      }),
    );
  }
}
@Controller("cameras")
export class CamerasController {
  constructor(private cameras: CamerasService) {}
  @Get() async list() {
    return { items: await this.cameras.list() };
  }
}

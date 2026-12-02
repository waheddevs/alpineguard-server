import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { Response } from "express";
import { once } from "node:events";
import { AuthRequest, ApiError } from "../../http";
import { Db } from "../../db";
import { MediaService } from "../sessions/media.service";
import { filters, IncidentsService } from "./incidents.service";

@Controller("incidents")
export class IncidentsController {
  constructor(
    private service: IncidentsService,
    private db: Db,
    private media: MediaService,
  ) {}
  @Get() list(@Query() query: unknown) {
    return this.service.list(query);
  }
  @Get("export")
  async csv(@Query() query: unknown, @Res() res: Response) {
    filters.parse(query);
    res.set({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="incidents.csv"',
    });
    for await (const chunk of this.service.csv(query)) {
      if (res.destroyed) break;
      if (!res.write(chunk))
        await once(res, "drain", { signal: AbortSignal.timeout(30000) });
    }
    res.end();
  }
  @Get(":id/snapshot")
  async snapshot(
    @Param("id") id: string,
    @Req() req: AuthRequest,
    @Res() res: Response,
  ) {
    const incident = await this.db.incident.findUnique({ where: { id } });
    if (!incident?.snapshotPath)
      throw new ApiError(404, "NOT_FOUND", "Snapshot not found");
    await this.media.send(incident.snapshotPath, "image/jpeg", req, res);
  }
  @Get(":id") detail(@Param("id") id: string) {
    return this.service.detail(id);
  }
  @Post(":id/actions")
  @HttpCode(200)
  act(
    @Param("id") id: string,
    @Req() req: AuthRequest,
    @Headers("idempotency-key") key: unknown,
    @Body() body: unknown,
  ) {
    return this.service.act(id, req.actor, key, body);
  }
}

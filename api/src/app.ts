import "reflect-metadata";
import { Controller, Get, Module } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { json, Request, Response, NextFunction } from "express";
import { Db } from "./db";
import { CONFIG, readConfig } from "./config";
import { ApiError, Errors, Public } from "./http";
import { AuthGuard } from "./modules/auth/auth.guard";
import { AuthController } from "./modules/auth/auth.controller";
import {
  CamerasController,
  CamerasService,
} from "./modules/cameras/cameras.controller";
import { SessionsController } from "./modules/sessions/sessions.controller";
import { MediaService } from "./modules/sessions/media.service";
import { SummaryController } from "./modules/summary/summary.controller";
import { IncidentsController } from "./modules/incidents/incidents.controller";
import { IncidentsService } from "./modules/incidents/incidents.service";
import { Events, EventsController } from "./modules/events/events";
import { openapi } from "./openapi";

@Controller()
class SystemController {
  constructor(private db: Db) {}
  @Public() @Get("health") health() {
    return { status: "ok" };
  }
  @Public() @Get("ready") async ready() {
    try {
      await this.db.$queryRaw`SELECT 1`;
      return { status: "ready" };
    } catch {
      throw new ApiError(503, "NOT_READY", "Service is not ready");
    }
  }
  @Get("openapi.json") schema() {
    return openapi;
  }
}
@Module({
  controllers: [
    SystemController,
    AuthController,
    CamerasController,
    SessionsController,
    SummaryController,
    IncidentsController,
    EventsController,
  ],
  providers: [
    Db,
    CamerasService,
    MediaService,
    IncidentsService,
    Events,
    { provide: CONFIG, useFactory: readConfig },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
class AppModule {}
export async function createApp() {
  const app = await NestFactory.create(AppModule, {
    bodyParser: false,
    logger: ["error", "warn"],
  });
  app.setGlobalPrefix("api/v1");
  app.use(helmet(), cookieParser());
  app.use((req: Request, res: Response, next: NextFunction) => {
    const started = Date.now();
    res.on("finish", () => {
      if (process.env.NODE_ENV !== "test")
        console.log(
          JSON.stringify({
            event: "http",
            method: req.method,
            path: req.path,
            status: res.statusCode,
            durationMs: Date.now() - started,
          }),
        );
    });
    next();
  });
  app.use(json({ limit: "16kb" }));
  app.useGlobalFilters(new Errors());
  app.enableShutdownHooks();
  await app.init();
  return app;
}

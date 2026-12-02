import { Controller, Get, Injectable, Req, Res } from "@nestjs/common";
import { Response } from "express";
import { Subject } from "rxjs";
import { Db } from "../../db";
import { AuthRequest } from "../../http";

@Injectable()
export class Events {
  readonly changes = new Subject<string>();
  changed(id: string) {
    this.changes.next(id);
  }
}
@Controller("events")
export class EventsController {
  constructor(
    private events: Events,
    private db: Db,
  ) {}
  @Get()
  stream(@Req() req: AuthRequest, @Res() res: Response) {
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    res.write(": connected\n\n");
    const subscription = this.events.changes.subscribe((incidentId) => {
      if (
        !res.write(
          `event: incident.changed\ndata: ${JSON.stringify({ incidentId })}\n\n`,
        )
      )
        res.end();
    });
    const timer = setInterval(() => {
      void this.db.authSession
        .findUnique({ where: { tokenHash: req.tokenHash } })
        .then((session) => {
          if (!session || session.expiresAt <= new Date()) res.end();
          else if (!res.write(": heartbeat\n\n")) res.end();
        })
        .catch(() => res.end());
    }, 15000);
    const expiry = setTimeout(
      () => res.end(),
      Math.max(0, req.sessionExpiresAt.getTime() - Date.now()),
    );
    res.on("close", () => {
      clearInterval(timer);
      clearTimeout(expiry);
      subscription.unsubscribe();
    });
  }
}

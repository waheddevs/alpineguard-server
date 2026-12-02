import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { Db } from "../../db";
import { Actor, ApiError } from "../../http";
import { digest } from "../auth/password";
import { Events } from "../events/events";

export const filters = z
  .object({
    status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED"]).optional(),
    severity: z.enum(["HIGH", "MEDIUM"]).optional(),
    type: z.enum(["FALL", "PROLONGED_INACTIVITY"]).optional(),
    cameraId: z.string().min(1).max(100).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict()
  .refine(
    (v) => !v.from || !v.to || Date.parse(v.from) < Date.parse(v.to),
    "from must precede to",
  );
export const actionSchema = z
  .object({
    action: z.enum(["ACKNOWLEDGE", "DISPATCH_PATROL", "RESOLVE"]),
    note: z.string().max(1000).optional(),
  })
  .strict();
const include = {
  camera: true,
  events: { orderBy: [{ at: "asc" as const }, { id: "asc" as const }] },
};
type FullIncident = Prisma.IncidentGetPayload<{ include: typeof include }>;
export function incidentDto(i: FullIncident, detail = false) {
  return {
    id: i.id,
    cameraId: i.cameraId,
    sessionId: i.sessionId,
    cameraName: i.camera.name,
    zone: i.camera.zone,
    trackId: i.trackId,
    type: i.type,
    severity: i.severity,
    status: i.status,
    confidence: i.confidence,
    sourceMode: i.sourceMode,
    detectedAt: i.detectedAt.toISOString(),
    videoTimeMs: i.videoTimeMs,
    acknowledgedAt: i.acknowledgedAt?.toISOString() ?? null,
    resolvedAt: i.resolvedAt?.toISOString() ?? null,
    snapshotUrl: i.snapshotPath
      ? `/api/v1/incidents/${encodeURIComponent(i.id)}/snapshot`
      : null,
    ...(detail
      ? {
          events: i.events.map((e) => ({
            id: e.id,
            type: e.type,
            at: e.at.toISOString(),
            actorName: e.actorName,
            note: e.note,
          })),
        }
      : {}),
  };
}
export function whereFilter(
  input: z.infer<typeof filters>,
): Prisma.IncidentWhereInput {
  return {
    status: input.status,
    severity: input.severity,
    type: input.type,
    cameraId: input.cameraId,
    detectedAt: {
      gte: input.from ? new Date(input.from) : undefined,
      lt: input.to ? new Date(input.to) : undefined,
    },
  };
}
export function csvCell(value: unknown) {
  let text = value === null || value === undefined ? "" : String(value);
  // eslint-disable-next-line no-control-regex -- Neutralize formulas hidden behind CSV control characters.
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text))
    text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
@Injectable()
export class IncidentsService {
  constructor(
    private db: Db,
    private events: Events,
  ) {}
  async list(query: unknown) {
    const input = filters.parse(query);
    const where = whereFilter(input);
    const [rows, total] = await this.db.$transaction(
      [
        this.db.incident.findMany({
          where,
          include,
          orderBy: [{ detectedAt: "desc" }, { id: "desc" }],
          skip: (input.page - 1) * input.pageSize,
          take: input.pageSize,
        }),
        this.db.incident.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return {
      items: rows.map((i) => incidentDto(i)),
      total,
      page: input.page,
      pageSize: input.pageSize,
    };
  }
  async detail(id: string) {
    const row = await this.db.incident.findUnique({ where: { id }, include });
    if (!row) throw new ApiError(404, "NOT_FOUND", "Incident not found");
    return incidentDto(row, true);
  }
  async *csv(query: unknown) {
    const input = filters.parse(query);
    const columns = [
      "id",
      "cameraName",
      "zone",
      "type",
      "severity",
      "status",
      "sourceMode",
      "detectedAt",
      "videoTimeMs",
      "acknowledgedAt",
      "resolvedAt",
    ] as const;
    yield columns.map(csvCell).join(",") + "\r\n";
    let cursor: string | undefined;
    while (true) {
      const rows: FullIncident[] = await this.db.incident.findMany({
        where: whereFilter(input),
        include,
        orderBy: [{ detectedAt: "desc" }, { id: "desc" }],
        take: 500,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (!rows.length) break;
      for (const row of rows) {
        const dto = incidentDto(row);
        yield columns.map((key) => csvCell(dto[key])).join(",") + "\r\n";
      }
      cursor = rows[rows.length - 1].id;
    }
  }
  async act(id: string, actor: Actor, key: unknown, body: unknown) {
    if (actor.role !== "OPERATOR")
      throw new ApiError(403, "FORBIDDEN", "Operator role required");
    const validKey = z.string().uuid().parse(key);
    const input = actionSchema.parse(body);
    const payloadHash = digest(
      JSON.stringify({ action: input.action, note: input.note ?? null }),
    );
    const result = await this.db.$transaction(async (tx) => {
      // Every action on this incident serializes through the same database row.
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "Incident" WHERE id = ${id} FOR UPDATE`;
      if (!locked.length)
        throw new ApiError(404, "NOT_FOUND", "Incident not found");
      const prior = await tx.idempotencyRecord.findUnique({
        where: {
          actorId_incidentId_key: {
            actorId: actor.id,
            incidentId: id,
            key: validKey,
          },
        },
      });
      if (prior) {
        if (prior.payloadHash !== payloadHash)
          throw new ApiError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Key already used with another payload",
          );
        return { replay: true, response: prior.response };
      }
      const incident = await tx.incident.findUniqueOrThrow({
        where: { id },
        include,
      });
      const now = new Date(
        Math.max(Date.now(), (incident.events.at(-1)?.at.getTime() ?? 0) + 1),
      );
      let type: "ACKNOWLEDGED" | "PATROL_SIMULATED" | "RESOLVED";
      let data: Prisma.IncidentUpdateInput = {};
      if (input.action === "ACKNOWLEDGE" && incident.status === "OPEN") {
        type = "ACKNOWLEDGED";
        data = { status: "IN_PROGRESS", acknowledgedAt: now };
      } else if (
        input.action === "RESOLVE" &&
        incident.status === "IN_PROGRESS"
      ) {
        type = "RESOLVED";
        data = { status: "RESOLVED", resolvedAt: now };
      } else if (
        input.action === "DISPATCH_PATROL" &&
        incident.status === "IN_PROGRESS" &&
        incident.sourceMode === "DEMO" &&
        !incident.events.some((e) => e.type === "PATROL_SIMULATED")
      ) {
        type = "PATROL_SIMULATED";
      } else
        throw new ApiError(
          409,
          "INVALID_TRANSITION",
          "Action is not available for this incident",
        );
      await tx.incident.update({ where: { id }, data });
      await tx.incidentEvent.create({
        data: {
          incidentId: id,
          type,
          at: now,
          actorName: actor.displayName,
          note: input.note ?? null,
        },
      });
      const response = incidentDto(
        await tx.incident.findUniqueOrThrow({ where: { id }, include }),
        true,
      );
      await tx.idempotencyRecord.create({
        data: {
          actorId: actor.id,
          incidentId: id,
          key: validKey,
          payloadHash,
          response: response as Prisma.InputJsonValue,
        },
      });
      return { replay: false, response };
    });
    if (!result.replay) this.events.changed(id);
    return result.response;
  }
}

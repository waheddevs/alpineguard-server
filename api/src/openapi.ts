import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { projectRoot } from "./config";

type Schema = Record<string, unknown>;
const str: Schema = { type: "string" };
const num: Schema = { type: "number" };
const integer: Schema = { type: "integer" };
const date: Schema = { type: "string", format: "date-time" };
const nullable = (s: Schema): Schema => ({ ...s, nullable: true });
const enumeration = (...values: string[]): Schema => ({
  type: "string",
  enum: values,
});
const ref = (name: string): Schema => ({
  $ref: `#/components/schemas/${name}`,
});
const array = (items: Schema): Schema => ({ type: "array", items });
const object = (
  properties: Record<string, Schema>,
  required = Object.keys(properties),
): Schema => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const mode = enumeration("DEMO", "ANALYSIS");
const status = enumeration("OPEN", "IN_PROGRESS", "RESOLVED");
const severity = enumeration("HIGH", "MEDIUM");
const kind = enumeration("FALL", "PROLONGED_INACTIVITY");
const incident = {
  id: str,
  cameraId: str,
  sessionId: str,
  cameraName: str,
  zone: str,
  trackId: str,
  type: kind,
  severity,
  status,
  confidence: nullable({ ...num, minimum: 0, maximum: 1 }),
  sourceMode: mode,
  detectedAt: date,
  videoTimeMs: { ...integer, minimum: 0 },
  acknowledgedAt: nullable(date),
  resolvedAt: nullable(date),
  snapshotUrl: nullable(str),
};
const schemas = {
  Error: object({ error: object({ code: str, message: str }) }),
  User: object({
    id: str,
    displayName: str,
    role: enumeration("OPERATOR", "VIEWER"),
  }),
  Camera: object({
    id: str,
    name: str,
    zone: str,
    status: enumeration("ONLINE", "OFFLINE"),
    sessionId: nullable(str),
    videoUrl: nullable(str),
    posterUrl: nullable(str),
    sourceMode: mode,
    sourceFps: nullable(num),
    analysisFps: nullable(num),
  }),
  PoseFrame: object({
    tMs: integer,
    tracks: array(
      object({
        trackId: str,
        bbox: {
          type: "array",
          items: { ...num, minimum: 0, maximum: 1 },
          minItems: 4,
          maxItems: 4,
        },
        keypoints: array(object({ name: str, x: num, y: num, score: num })),
        posture: enumeration("UPRIGHT", "FALLEN", "UNKNOWN"),
      }),
    ),
  }),
  Incident: object(incident),
  IncidentEvent: object({
    id: str,
    type: enumeration(
      "DETECTED",
      "ACKNOWLEDGED",
      "PATROL_SIMULATED",
      "RESOLVED",
    ),
    at: date,
    actorName: nullable(str),
    note: nullable(str),
  }),
  IncidentDetail: object({ ...incident, events: array(ref("IncidentEvent")) }),
  Summary: object({
    onlineCameras: integer,
    totalCameras: integer,
    activeTracks: {
      ...integer,
      description:
        "Estimate from the first demo pose frame or last recorded analysis pose frame of available cameras; not a live occupancy count.",
    },
    activeIncidents: integer,
    avgResponseSeconds: nullable(num),
    counts: object({ open: integer, inProgress: integer, resolved: integer }),
  }),
};
const response = (
  schema: Schema,
  description = "Success",
  media = "application/json",
) => ({ description, content: { [media]: { schema } } });
const errors = Object.fromEntries(
  [400, 401, 403, 404, 409, 429, 500].map((code) => [
    String(code),
    response(ref("Error"), "Request error"),
  ]),
);
const param = (
  name: string,
  schema: Schema,
  location = "query",
  required = false,
) => ({ name, in: location, required, schema });
const idParam = param("id", str, "path", true);
const filterParams = [
  param("status", status),
  param("severity", severity),
  param("type", kind),
  param("cameraId", str),
  param("from", { ...date, description: "Inclusive" }),
  param("to", { ...date, description: "Exclusive" }),
];
function get(summary: string, schema: Schema, parameters: unknown[] = []) {
  return {
    summary,
    parameters,
    responses: { "200": response(schema), ...errors },
  };
}
const body = (schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const binary = { type: "string", format: "binary" };
const media = (mime: string) => ({
  summary: "Authenticated media; supports HEAD and a single byte range",
  parameters: [idParam, param("Range", str, "header")],
  responses: {
    "200": response(binary, "Complete file", mime),
    "206": response(
      binary,
      "Partial content; Content-Range and Accept-Ranges headers",
      mime,
    ),
    "416": response(
      ref("Error"),
      "Unsatisfiable range; Content-Range: bytes */size",
    ),
    ...errors,
  },
});
export const openapi = {
  openapi: "3.0.3",
  info: {
    title: "Alpine Guard API",
    version: "0.1.0",
    description:
      "Recorded analysis and synthetic demo incident management. All mutations require a configured trusted Origin header. SSE is single-instance, best-effort delivery; refetch persisted state on reconnect.",
  },
  servers: [{ url: "/api/v1" }],
  security: [{ sessionCookie: [] }],
  components: {
    securitySchemes: {
      sessionCookie: { type: "apiKey", in: "cookie", name: "ag_session" },
    },
    schemas,
  },
  paths: {
    "/health": {
      get: { ...get("Liveness", object({ status: str })), security: [] },
    },
    "/ready": {
      get: {
        ...get("Database readiness", object({ status: str })),
        security: [],
        responses: {
          "200": response(object({ status: str })),
          "503": response(ref("Error"), "Unavailable"),
        },
      },
    },
    "/auth/login": {
      post: {
        summary: "Sign in; limit 10 attempts per minute per IP",
        security: [],
        requestBody: body(
          object({
            username: { ...str, minLength: 1, maxLength: 100 },
            password: { ...str, minLength: 1, maxLength: 256 },
          }),
        ),
        responses: {
          "200": response(object({ user: ref("User") })),
          ...errors,
        },
      },
    },
    "/auth/me": { get: get("Current user", object({ user: ref("User") })) },
    "/auth/logout": {
      post: {
        summary: "Invalidate session",
        responses: { "204": { description: "Signed out" }, ...errors },
      },
    },
    "/cameras": {
      get: get(
        "Cameras with available recorded feeds",
        object({ items: array(ref("Camera")) }),
      ),
    },
    "/summary": { get: get("Operational summary", ref("Summary")) },
    "/sessions/{id}/pose": {
      get: get(
        "Pose frames in [fromMs, toMs); maximum 30000 ms",
        object({ frames: array(ref("PoseFrame")) }),
        [
          idParam,
          param("fromMs", {
            ...integer,
            minimum: 0,
            maximum: 21600000,
            default: 0,
          }),
          param("toMs", {
            ...integer,
            minimum: 1,
            maximum: 21630000,
            default: 10000,
          }),
        ],
      ),
    },
    "/sessions/{id}/video": {
      get: media("video/mp4"),
      head: media("video/mp4"),
    },
    "/sessions/{id}/poster": {
      get: media("image/jpeg"),
      head: media("image/jpeg"),
    },
    "/incidents": {
      get: get(
        "Incidents sorted by detectedAt DESC, id DESC",
        object({
          items: array(ref("Incident")),
          total: integer,
          page: integer,
          pageSize: integer,
        }),
        [
          ...filterParams,
          param("page", {
            ...integer,
            minimum: 1,
            maximum: 100000,
            default: 1,
          }),
          param("pageSize", {
            ...integer,
            minimum: 1,
            maximum: 100,
            default: 20,
          }),
        ],
      ),
    },
    "/incidents/export": {
      get: {
        summary:
          "Filtered CSV without pagination; formula-leading text is neutralized",
        parameters: filterParams,
        responses: {
          "200": response(str, "CSV attachment", "text/csv"),
          ...errors,
        },
      },
    },
    "/incidents/{id}": {
      get: get("Incident and deterministic timeline", ref("IncidentDetail"), [
        idParam,
      ]),
    },
    "/incidents/{id}/snapshot": {
      get: media("image/jpeg"),
      head: media("image/jpeg"),
    },
    "/incidents/{id}/actions": {
      post: {
        summary:
          "Operator-only transactional action; retries replay the original response",
        parameters: [
          idParam,
          param(
            "Idempotency-Key",
            { type: "string", format: "uuid" },
            "header",
            true,
          ),
        ],
        requestBody: body(
          object(
            {
              action: enumeration("ACKNOWLEDGE", "DISPATCH_PATROL", "RESOLVE"),
              note: { ...str, maxLength: 1000 },
            },
            ["action"],
          ),
        ),
        responses: { "200": response(ref("IncidentDetail")), ...errors },
      },
    },
    "/events": {
      get: {
        summary:
          "SSE event incident.changed with JSON {incidentId}; heartbeats every 15 seconds",
        responses: {
          "200": response(str, "SSE stream", "text/event-stream"),
          ...errors,
        },
      },
    },
    "/openapi.json": { get: get("This OpenAPI contract", { type: "object" }) },
  },
};
if (require.main === module) {
  mkdirSync(resolve(projectRoot, "docs"), { recursive: true });
  writeFileSync(
    resolve(projectRoot, "docs/openapi.json"),
    JSON.stringify(openapi, null, 2) + "\n",
  );
}

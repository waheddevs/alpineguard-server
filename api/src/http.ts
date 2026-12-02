import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  SetMetadata,
} from "@nestjs/common";
import { Request, Response } from "express";
import { Role } from "@prisma/client";
import { ZodError } from "zod";

export type Actor = { id: string; displayName: string; role: Role };
export interface AuthRequest extends Request {
  actor: Actor;
  tokenHash: string;
  sessionExpiresAt: Date;
}
export const Public = () => SetMetadata("public", true);
export class ApiError extends HttpException {
  constructor(status: number, code: string, message: string) {
    super({ error: { code, message } }, status);
  }
}
@Catch()
export class Errors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (response.headersSent) {
      response.end();
      return;
    }
    if (error instanceof ApiError) {
      response.status(error.getStatus()).json(error.getResponse());
      return;
    }
    if (error instanceof ZodError) {
      response.status(400).json({
        error: {
          code: "INVALID_INPUT",
          message: error.issues
            .map((v) => `${v.path.join(".")}: ${v.message}`)
            .join("; "),
        },
      });
      return;
    }
    const parserType =
      error && typeof error === "object" && "type" in error
        ? error.type
        : undefined;
    const status =
      error instanceof HttpException
        ? error.getStatus()
        : parserType === "entity.parse.failed"
          ? 400
          : parserType === "entity.too.large"
            ? 413
            : 500;
    response.status(status).json({
      error: {
        code: status === 500 ? "INTERNAL_ERROR" : `HTTP_${status}`,
        message:
          status === 500
            ? "Internal server error"
            : "Request could not be processed",
      },
    });
    if (status === 500)
      console.error(
        JSON.stringify({
          level: "error",
          event: "request.failed",
          errorType: error instanceof Error ? error.name : "Unknown",
        }),
      );
  }
}

import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Db } from "../../db";
import { CONFIG, Config } from "../../config";
import { ApiError, AuthRequest } from "../../http";
import { digest } from "./password";

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private db: Db,
    private reflector: Reflector,
    @Inject(CONFIG) private config: Config,
  ) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      // CLI callers must send an explicitly trusted Origin too.
      if (
        !req.headers.origin ||
        !this.config.origins.includes(req.headers.origin)
      )
        throw new ApiError(
          403,
          "UNTRUSTED_ORIGIN",
          "A trusted Origin header is required",
        );
    }
    if (
      this.reflector.getAllAndOverride<boolean>("public", [
        context.getHandler(),
        context.getClass(),
      ])
    )
      return true;
    const token: unknown = req.cookies?.ag_session;
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
      throw new ApiError(401, "UNAUTHENTICATED", "Sign in to continue");
    const tokenHash = digest(token);
    const session = await this.db.authSession.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!session || session.expiresAt <= new Date())
      throw new ApiError(401, "UNAUTHENTICATED", "Session expired");
    req.actor = {
      id: session.user.id,
      displayName: session.user.displayName,
      role: session.user.role,
    };
    req.tokenHash = tokenHash;
    req.sessionExpiresAt = session.expiresAt;
    return true;
  }
}

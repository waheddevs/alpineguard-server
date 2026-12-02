import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { Request, Response } from "express";
import { z } from "zod";
import { Db } from "../../db";
import { CONFIG, Config } from "../../config";
import { ApiError, AuthRequest, Public } from "../../http";
import { digest, hashPassword, verifyPassword } from "./password";

@Controller("auth")
export class AuthController {
  private attempts = new Map<string, { count: number; until: number }>();
  private dummy = hashPassword(randomBytes(24).toString("hex"));
  constructor(
    private db: Db,
    @Inject(CONFIG) private config: Config,
  ) {}
  private cookie() {
    return {
      httpOnly: true,
      secure: this.config.secure,
      sameSite: "strict" as const,
      path: "/api/v1",
    };
  }
  @Public()
  @Post("login")
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const now = Date.now();
    for (const [key, value] of this.attempts)
      if (value.until <= now) this.attempts.delete(key);
    const key = req.ip ?? "unknown";
    const entry = this.attempts.get(key) ?? { count: 0, until: now + 60_000 };
    if (entry.count >= 10 || this.attempts.size > 10000) {
      res.setHeader("Retry-After", "60");
      throw new ApiError(429, "RATE_LIMITED", "Try again in a minute");
    }
    entry.count++;
    this.attempts.set(key, entry);
    const input = z
      .object({
        username: z.string().min(1).max(100),
        password: z.string().min(1).max(256),
      })
      .strict()
      .parse(body);
    const user = await this.db.user.findUnique({
      where: { username: input.username },
    });
    const valid = await verifyPassword(
      input.password,
      user?.passwordHash ?? (await this.dummy),
    );
    if (!user || !valid)
      throw new ApiError(
        401,
        "INVALID_CREDENTIALS",
        "Invalid username or password",
      );
    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(now + this.config.SESSION_HOURS * 3600_000);
    const old: unknown = req.cookies?.ag_session;
    await this.db.$transaction(async (tx) => {
      if (typeof old === "string")
        await tx.authSession.deleteMany({ where: { tokenHash: digest(old) } });
      await tx.authSession.deleteMany({
        where: { expiresAt: { lte: new Date() } },
      });
      await tx.authSession.create({
        data: { tokenHash: digest(token), userId: user.id, expiresAt },
      });
    });
    res.cookie("ag_session", token, { ...this.cookie(), expires: expiresAt });
    return {
      user: { id: user.id, displayName: user.displayName, role: user.role },
    };
  }
  @Get("me") me(@Req() req: AuthRequest) {
    return { user: req.actor };
  }
  @Post("logout")
  @HttpCode(204)
  async logout(
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.db.authSession.deleteMany({
      where: { tokenHash: req.tokenHash },
    });
    res.clearCookie("ag_session", this.cookie());
  }
}

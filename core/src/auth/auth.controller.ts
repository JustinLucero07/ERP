import { Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, Public, TenantLevel, ValidBody } from '../platform/http/decorators.js';
import { APP_CONFIG, type AppConfig } from '../platform/config.js';
import { DomainError } from '@erp/kernel';
import { AuthService, type ClientMeta, type Session } from './auth.service.js';
import { PasswordSchema } from './password.js';

export const REFRESH_COOKIE = 'erp_rt';
const COOKIE_PATH = '/api/v1/auth';

interface HttpReq { ip?: string; headers: Record<string, string | string[] | undefined>; cookies?: Record<string, string> }
interface HttpRes {
  cookie(name: string, value: string, opts: Record<string, unknown>): void;
  clearCookie(name: string, opts: Record<string, unknown>): void;
}

const LoginBody = z.object({ email: z.email().max(200), password: z.string().min(1).max(200), companyId: z.uuid().optional() });
const MfaVerifyBody = z.object({ mfaToken: z.string().min(10), code: z.string().regex(/^\d{6}$/) });
const RefreshBody = z.object({ refreshToken: z.string().optional() }).optional();
const SwitchBody = z.object({ companyId: z.uuid() });
const CodeBody = z.object({ code: z.string().regex(/^\d{6}$/) });
const DisableMfaBody = z.object({ code: z.string().regex(/^\d{6}$/), password: z.string().min(1) });
const ChangePasswordBody = z.object({ currentPassword: z.string().min(1), newPassword: PasswordSchema });
const ProfileBody = z.object({ fullName: z.string().trim().min(3).max(120) });
const ForgotBody = z.object({ email: z.email().max(200) });
const ResetBody = z.object({ token: z.string().min(20).max(200), password: PasswordSchema });

/** Simple in-memory limiter (per IP) on top of the per-account lockout. */
class AttemptLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly max: number, private readonly windowMs: number) {}
  check(key: string): boolean {
    const now = Date.now();
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 10_000) this.hits.clear();
    return list.length <= this.max;
  }
}

@ApiTags('auth')
@Controller()
export class AuthController {
  private readonly limiter = new AttemptLimiter(30, 5 * 60_000);

  constructor(private readonly auth: AuthService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  @Input({ body: LoginBody })
  async login(@ValidBody() body: z.infer<typeof LoginBody>, @Req() req: HttpReq, @Res({ passthrough: true }) res: HttpRes) {
    this.rateLimit(req);
    const result = await this.auth.login(body.email, body.password, body.companyId, meta(req));
    if (result.kind === 'mfa') return { mfaRequired: true, mfaToken: result.mfaToken };
    return this.sessionResponse(result.session, res);
  }

  @Public()
  @Post('auth/password/forgot')
  @HttpCode(200)
  @Input({ body: ForgotBody })
  async forgot(@ValidBody() body: z.infer<typeof ForgotBody>, @Req() req: HttpReq) {
    this.rateLimit(req);
    await this.auth.requestPasswordReset(body.email, meta(req).ip ?? null);
    return { ok: true, message: 'Si el correo está registrado, recibirá un enlace para restablecer su contraseña.' };
  }

  @Public()
  @Post('auth/password/reset')
  @HttpCode(200)
  @Input({ body: ResetBody })
  async reset(@ValidBody() body: z.infer<typeof ResetBody>, @Req() req: HttpReq) {
    this.rateLimit(req);
    await this.auth.resetPassword(body.token, body.password);
    return { ok: true };
  }

  @Public()
  @Post('auth/mfa/verify')
  @HttpCode(200)
  @Input({ body: MfaVerifyBody })
  async verifyMfa(@ValidBody() body: z.infer<typeof MfaVerifyBody>, @Req() req: HttpReq, @Res({ passthrough: true }) res: HttpRes) {
    this.rateLimit(req);
    return this.sessionResponse(await this.auth.verifyMfa(body.mfaToken, body.code, meta(req)), res);
  }

  /** Browser clients use the httpOnly cookie; other clients (mobile) may send the token in the body. */
  @Public()
  @Post('auth/refresh')
  @HttpCode(200)
  @Input({ body: RefreshBody })
  async refresh(@ValidBody() body: z.infer<typeof RefreshBody>, @Req() req: HttpReq, @Res({ passthrough: true }) res: HttpRes) {
    const raw = body?.refreshToken ?? req.cookies?.[REFRESH_COOKIE];
    if (!raw) return this.unauthorized();
    return this.sessionResponse(await this.auth.refresh(raw, meta(req)), res);
  }

  @Public()
  @Post('auth/logout')
  @HttpCode(204)
  @Input({ body: RefreshBody })
  async logout(@ValidBody() body: z.infer<typeof RefreshBody>, @Req() req: HttpReq, @Res({ passthrough: true }) res: HttpRes) {
    await this.auth.logout(body?.refreshToken ?? req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
  }

  @TenantLevel()
  @Post('auth/switch-company')
  @HttpCode(200)
  @Input({ body: SwitchBody })
  switchCompany(@ValidBody() body: z.infer<typeof SwitchBody>, @Req() req: HttpReq) {
    return this.auth.switchCompany(body.companyId, req.cookies?.[REFRESH_COOKIE]);
  }

  @TenantLevel()
  @Get('me')
  me() {
    return this.auth.me();
  }

  @TenantLevel()
  @Post('me/password')
  @HttpCode(204)
  @Input({ body: ChangePasswordBody })
  async changePassword(@ValidBody() body: z.infer<typeof ChangePasswordBody>) {
    await this.auth.changePassword(body.currentPassword, body.newPassword);
  }

  @TenantLevel()
  @Patch('me')
  @HttpCode(204)
  @Input({ body: ProfileBody })
  async updateProfile(@ValidBody() body: z.infer<typeof ProfileBody>) {
    await this.auth.updateProfile(body);
  }

  @TenantLevel()
  @Get('auth/sessions')
  sessions(@Req() req: HttpReq) {
    return this.auth.sessions(req.cookies?.[REFRESH_COOKIE]);
  }

  @TenantLevel()
  @Delete('auth/sessions')
  async revokeOthers(@Req() req: HttpReq) {
    return { closed: await this.auth.revokeOtherSessions(req.cookies?.[REFRESH_COOKIE]) };
  }

  @TenantLevel()
  @Delete('auth/sessions/:id')
  @HttpCode(204)
  async revokeSession(@Param('id', ParseUUIDPipe) id: string) {
    await this.auth.revokeSession(id);
  }

  @TenantLevel()
  @Post('auth/mfa/enroll')
  @HttpCode(200)
  enrollMfa() {
    return this.auth.enrollMfa();
  }

  @TenantLevel()
  @Post('auth/mfa/activate')
  @HttpCode(204)
  @Input({ body: CodeBody })
  async activateMfa(@ValidBody() body: z.infer<typeof CodeBody>) {
    await this.auth.activateMfa(body.code);
  }

  @TenantLevel()
  @Post('auth/mfa/disable')
  @HttpCode(204)
  @Input({ body: DisableMfaBody })
  async disableMfa(@ValidBody() body: z.infer<typeof DisableMfaBody>) {
    await this.auth.disableMfa(body.code, body.password);
  }

  private sessionResponse(session: Session, res: HttpRes) {
    res.cookie(REFRESH_COOKIE, session.refreshToken, {
      httpOnly: true, secure: this.config.COOKIE_SECURE, sameSite: 'strict', path: COOKIE_PATH,
      expires: new Date(session.refreshExpiresAt),
    });
    return {
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      companyId: session.companyId,
      // returned for non-browser clients; browsers should rely on the httpOnly cookie
      refreshToken: session.refreshToken,
    };
  }

  private rateLimit(req: HttpReq) {
    if (!this.limiter.check(req.ip ?? 'unknown')) {
      throw new DomainError('TOO_MANY_ATTEMPTS', 'Demasiados intentos. Espere unos minutos.', 'unauthorized');
    }
  }

  private unauthorized(): never {
    throw new DomainError('INVALID_TOKEN', 'Sesión inválida o expirada', 'unauthorized');
  }
}

const meta = (req: HttpReq): ClientMeta => ({
  ip: req.ip,
  userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
});

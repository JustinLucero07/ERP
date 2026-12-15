import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { DomainError, newId } from '@erp/kernel';
import { APP_CONFIG, type AppConfig } from '../platform/config.js';
import { systemContext } from '../platform/context.js';
import { DbService } from '../platform/db/db.service.js';
import { company, notification, passwordReset, refreshToken, userAccount, userCompany } from '../platform/db/schema.js';
import { deviceLabel } from './device.js';
import { MailService } from '../metadata/mail.service.js';
import { ModuleActivationService } from '../platform/modules/module-activation.service.js';
import { PermissionService } from '../platform/security/permission.service.js';
import { TokenService } from '../platform/security/tokens.js';
import { fakeVerify, hashPassword, verifyPassword } from './password.js';
import { generateTotpSecret, otpauthUrl, verifyTotp } from './totp.js';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
/** A refresh token presented again within this window after rotation is treated as a race (two tabs), not theft. */
const ROTATION_GRACE_SECONDS = 20;

type User = typeof userAccount.$inferSelect;

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

export interface Session {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshExpiresAt: string;
  companyId: string | null;
}

export type LoginResult = { kind: 'session'; session: Session } | { kind: 'mfa'; mfaToken: string };

const invalidCredentials = () => new DomainError('INVALID_CREDENTIALS', 'Correo o contraseña incorrectos', 'unauthorized');
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const escapeHtml = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    private readonly tokens: TokenService,
    private readonly permissions: PermissionService,
    private readonly activation: ModuleActivationService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly mail: MailService,
  ) {}

  async login(email: string, password: string, requestedCompanyId: string | undefined, meta: ClientMeta): Promise<LoginResult> {
    const user = await this.db.system(async () => {
      const [u] = await this.db.q.select().from(userAccount).where(sql`lower(${userAccount.email}) = lower(${email})`);
      return u;
    });
    if (!user || user.status !== 'active') {
      await fakeVerify(password);
      throw invalidCredentials();
    }
    if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
      throw new DomainError('ACCOUNT_LOCKED', 'Cuenta bloqueada temporalmente por intentos fallidos', 'unauthorized', { lockedUntil: user.lockedUntil });
    }
    if (!(await verifyPassword(user.passwordHash, password))) {
      await this.recordFailedLogin(user);
      throw invalidCredentials();
    }
    await this.db.system(() =>
      this.db.q.update(userAccount).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date().toISOString() })
        .where(eq(userAccount.id, user.id)));

    if (user.mfaEnabled) return { kind: 'mfa', mfaToken: await this.tokens.signMfa(user.id) };
    return { kind: 'session', session: await this.createSession(user, requestedCompanyId, meta) };
  }

  async verifyMfa(mfaToken: string, code: string, meta: ClientMeta): Promise<Session> {
    const userId = await this.tokens.verifyMfa(mfaToken);
    const user = await this.findUser(userId);
    if (!user.mfaSecret || !verifyTotp(user.mfaSecret, code)) {
      await this.recordFailedLogin(user);
      throw new DomainError('INVALID_MFA_CODE', 'Código de verificación incorrecto', 'unauthorized');
    }
    return this.createSession(user, undefined, meta);
  }

  async refresh(rawToken: string, meta: ClientMeta): Promise<Session> {
    return this.db.system(async () => {
      const [row] = await this.db.q.select().from(refreshToken).where(eq(refreshToken.tokenHash, sha256(rawToken))).for('update');
      if (!row) throw new DomainError('INVALID_TOKEN', 'Sesión inválida o expirada', 'unauthorized');
      if (row.revokedAt) {
        const secondsSinceRevoke = (Date.now() - new Date(row.revokedAt).getTime()) / 1000;
        if (row.replacedBy && secondsSinceRevoke < ROTATION_GRACE_SECONDS) {
          throw new DomainError('TOKEN_ROTATED', 'La sesión ya fue renovada', 'unauthorized');
        }
        // Reuse of an old token: possible theft -> kill the whole session family (committed even though we throw).
        await this.db.runIsolated(systemContext('auth'), () => this.revokeFamily(row.familyId));
        throw new DomainError('TOKEN_REUSED', 'Sesión revocada por seguridad. Inicie sesión nuevamente.', 'unauthorized');
      }
      if (new Date(row.expiresAt) < new Date()) throw new DomainError('INVALID_TOKEN', 'Sesión expirada', 'unauthorized');
      const user = await this.findUser(row.userId);
      if (user.status !== 'active') throw new DomainError('INVALID_TOKEN', 'Usuario deshabilitado', 'unauthorized');

      const companyId = await this.resolveCompany(user, row.companyId ?? undefined, false);
      const session = await this.issue(user, companyId, meta, row.familyId);
      await this.db.q.update(refreshToken).set({ revokedAt: new Date().toISOString(), replacedBy: session.tokenId })
        .where(eq(refreshToken.id, row.id));
      return session.session;
    });
  }

  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    await this.db.system(async () => {
      const [row] = await this.db.q.select({ familyId: refreshToken.familyId }).from(refreshToken).where(eq(refreshToken.tokenHash, sha256(rawToken)));
      if (row) await this.revokeFamily(row.familyId);
    });
  }

  /** Issues a new access token for another company and remembers it in the refresh token. */
  async switchCompany(companyId: string, rawRefreshToken: string | undefined): Promise<{ accessToken: string; expiresIn: number; companyId: string }> {
    const user = await this.findUser(this.requireUserId());
    const resolved = (await this.resolveCompany(user, companyId, true))!;
    if (rawRefreshToken) {
      await this.db.system(() => this.db.q.update(refreshToken).set({ companyId: resolved })
        .where(and(eq(refreshToken.tokenHash, sha256(rawRefreshToken)), isNull(refreshToken.revokedAt), eq(refreshToken.userId, user.id))));
    }
    const accessToken = await this.tokens.signAccess({ sub: user.id, tid: user.tenantId, cid: resolved, adm: user.isTenantAdmin });
    return { accessToken, expiresIn: this.tokens.accessTtl, companyId: resolved };
  }

  async me() {
    const ctx = this.db.ctx;
    const user = await this.findUser(this.requireUserId());
    const companies = await this.accessibleCompanies(user);
    const active = companies.find((c) => c.id === ctx.companyId) ?? null;
    const grants = ctx.companyId ? await this.permissions.grants() : [];
    const modules = ctx.companyId ? [...(await this.activation.enabledModules(ctx.companyId))] : [];
    return {
      user: { id: user.id, email: user.email, fullName: user.fullName, locale: user.locale, isTenantAdmin: user.isTenantAdmin, mfaEnabled: user.mfaEnabled },
      activeCompany: active,
      companies,
      grants,
      modules,
    };
  }

  async changePassword(current: string, next: string): Promise<void> {
    const user = await this.findUser(this.requireUserId());
    if (!(await verifyPassword(user.passwordHash, current))) throw invalidCredentials();
    await this.db.q.update(userAccount).set({ passwordHash: await hashPassword(next), updatedAt: new Date().toISOString(), updatedBy: user.id })
      .where(eq(userAccount.id, user.id));
  }

  /**
   * Sends a single-use link (30 minutes) to reset the password. Always answers the same way, whether the e-mail
   * exists or not, so the form cannot be used to discover accounts.
   */
  async requestPasswordReset(email: string, ip: string | null): Promise<void> {
    const user = await this.db.system(async () => (await this.db.q.select().from(userAccount).where(eq(userAccount.email, email.trim().toLowerCase())))[0]);
    if (!user || user.status !== 'active') return;
    const raw = randomBytes(32).toString('base64url');
    await this.db.system(async () => {
      // at most 3 links per hour and user
      const [recent] = await this.db.q.select({ n: sql<number>`count(*)::int` }).from(passwordReset)
        .where(and(eq(passwordReset.userId, user.id), sql`${passwordReset.createdAt} > now() - interval '1 hour'`));
      if ((recent?.n ?? 0) >= 3) return;
      await this.db.q.insert(passwordReset).values({ id: newId(), userId: user.id, tokenHash: sha256(raw), expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(), requestedIp: ip });
      const base = this.config.CORS_ORIGIN.split(',')[0]!.trim().replace(/\/+$/, '');
      const link = `${base}/reset-password?token=${raw}`;
      await this.mail.send({
        to: user.email, subject: 'Restablecer su contraseña',
        text: `Hola ${user.fullName}:\n\nRecibimos una solicitud para restablecer su contraseña. Ingrese a este enlace (válido 30 minutos, un solo uso):\n\n${link}\n\nSi usted no lo pidió, ignore este correo: su contraseña no cambia.`,
        html: `<p>Hola ${escapeHtml(user.fullName)}:</p><p>Recibimos una solicitud para restablecer su contraseña.</p><p><a href="${link}" style="display:inline-block;padding:10px 16px;background:#0e5a6b;color:#fff;border-radius:6px;text-decoration:none">Restablecer contraseña</a></p><p style="color:#555">El enlace vale 30 minutos y se usa una sola vez. Si usted no lo pidió, ignore este correo.</p>`,
      });
    });
  }

  /** Sets a new password from a reset link; closes every open session of the user. */
  async resetPassword(rawToken: string, password: string): Promise<void> {
    await this.db.system(async () => {
      const [row] = await this.db.q.select().from(passwordReset).where(eq(passwordReset.tokenHash, sha256(rawToken))).for('update');
      if (!row || row.usedAt || new Date(row.expiresAt).getTime() < Date.now()) {
        throw new DomainError('RESET_LINK_INVALID', 'El enlace no es válido o ya venció; solicite uno nuevo', 'validation');
      }
      const now = new Date().toISOString();
      await this.db.q.update(passwordReset).set({ usedAt: now }).where(eq(passwordReset.id, row.id));
      await this.db.q.update(userAccount).set({ passwordHash: await hashPassword(password), failedLogins: 0, lockedUntil: null, updatedAt: now, updatedBy: row.userId })
        .where(eq(userAccount.id, row.userId));
      await this.db.q.update(refreshToken).set({ revokedAt: now }).where(and(eq(refreshToken.userId, row.userId), isNull(refreshToken.revokedAt)));
    });
  }

  async enrollMfa(): Promise<{ secret: string; otpauthUrl: string }> {
    const user = await this.findUser(this.requireUserId());
    const secret = generateTotpSecret();
    await this.db.q.update(userAccount).set({ mfaPendingSecret: secret }).where(eq(userAccount.id, user.id));
    return { secret, otpauthUrl: otpauthUrl(secret, user.email, 'ERP') };
  }

  async activateMfa(code: string): Promise<void> {
    const user = await this.findUser(this.requireUserId());
    if (!user.mfaPendingSecret || !verifyTotp(user.mfaPendingSecret, code)) {
      throw new DomainError('INVALID_MFA_CODE', 'Código de verificación incorrecto', 'validation');
    }
    await this.db.q.update(userAccount).set({ mfaEnabled: true, mfaSecret: user.mfaPendingSecret, mfaPendingSecret: null })
      .where(eq(userAccount.id, user.id));
  }

  async disableMfa(code: string, password: string): Promise<void> {
    const user = await this.findUser(this.requireUserId());
    const ok = user.mfaSecret && verifyTotp(user.mfaSecret, code) && (await verifyPassword(user.passwordHash, password));
    if (!ok) throw new DomainError('INVALID_MFA_CODE', 'Código o contraseña incorrectos', 'validation');
    await this.db.q.update(userAccount).set({ mfaEnabled: false, mfaSecret: null }).where(eq(userAccount.id, user.id));
  }

  /** Companies the user can work in (tenant admins: every company of the tenant). */
  async accessibleCompanies(user: Pick<User, 'id' | 'tenantId' | 'isTenantAdmin'>) {
    return this.db.system(async () => {
      const cols = {
        id: company.id, legalName: company.legalName, tradeName: company.tradeName, taxId: company.taxId,
        countryCode: company.countryCode, localizationCode: company.localizationCode, baseCurrency: company.baseCurrency,
        timezone: company.timezone, status: company.status, isDefault: sql<boolean>`coalesce(${userCompany.isDefault}, false)`,
        brandColor: sql<string | null>`${company.settings}->'brand'->>'color'`,
      };
      const base = this.db.q.select(cols).from(company)
        .leftJoin(userCompany, and(eq(userCompany.companyId, company.id), eq(userCompany.userId, user.id)));
      const where = user.isTenantAdmin
        ? eq(company.tenantId, user.tenantId)
        : and(eq(company.tenantId, user.tenantId), sql`${userCompany.userId} is not null`, eq(company.status, 'active'));
      return base.where(where).orderBy(desc(sql`coalesce(${userCompany.isDefault}, false)`), asc(company.legalName));
    });
  }

  // ---------------------------------------------------------------------------------------------

  private async createSession(user: User, requestedCompanyId: string | undefined, meta: ClientMeta): Promise<Session> {
    const companyId = await this.resolveCompany(user, requestedCompanyId, requestedCompanyId !== undefined);
    const known = await this.db.system(() => this.knownDevice(user.id, meta.userAgent));
    const session = await this.db.system(async () => (await this.issue(user, companyId, meta, newId())).session);
    if (!known) await this.alertNewDevice(user, companyId, meta).catch(() => undefined);
    return session;
  }

  /** True when the user signed in from the same kind of device in the last 180 days, or never signed in before. */
  private async knownDevice(userId: string, ua: string | undefined): Promise<boolean> {
    const rows = await this.db.q.selectDistinct({ ua: refreshToken.userAgent }).from(refreshToken)
      .where(and(eq(refreshToken.userId, userId), sql`${refreshToken.createdAt} > now() - interval '180 days'`)).limit(200);
    if (!rows.length) return true;
    const label = deviceLabel(ua);
    return rows.some((r) => deviceLabel(r.ua) === label);
  }

  /** Sign-in from a new kind of device: e-mail and in-app notice, so a stolen password is noticed. */
  private async alertNewDevice(user: User, companyId: string | null, meta: ClientMeta): Promise<void> {
    const device = deviceLabel(meta.userAgent);
    const when = new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' });
    const body = `Se inició sesión desde ${device}${meta.ip ? ` (IP ${meta.ip})` : ''} el ${when}. Si no fue usted, cambie su contraseña y cierre esa sesión en Mi cuenta.`;
    if (companyId) {
      await this.db.runIsolated(systemContext('auth'), () => this.db.q.insert(notification).values({
        id: newId(), companyId, userId: user.id, kind: 'security.new_device', title: 'Nuevo inicio de sesión', body, link: '/account',
      }).then(() => undefined));
    }
    await this.mail.send({ to: user.email, subject: 'Nuevo inicio de sesión en su cuenta', text: body, html: `<p>${escapeHtml(body)}</p>` });
  }

  /** Open sessions of the current user (one per sign-in; refreshing keeps the same session). */
  async sessions(currentRawToken: string | undefined) {
    const userId = this.requireUserId();
    const current = currentRawToken ? sha256(currentRawToken) : null;
    return this.db.system(async () => {
      const rows = await this.db.q.select().from(refreshToken)
        .where(and(eq(refreshToken.userId, userId), isNull(refreshToken.revokedAt), sql`${refreshToken.expiresAt} > now()`))
        .orderBy(desc(refreshToken.createdAt));
      const firsts = await this.db.q.select({ familyId: refreshToken.familyId, first: sql<string>`min(${refreshToken.createdAt})` }).from(refreshToken)
        .where(eq(refreshToken.userId, userId)).groupBy(refreshToken.familyId);
      const started = new Map(firsts.map((f) => [f.familyId, f.first]));
      const seen = new Set<string>();
      return rows.filter((r) => (seen.has(r.familyId) ? false : (seen.add(r.familyId), true))).map((r) => ({
        id: r.familyId, device: deviceLabel(r.userAgent), ip: r.ip, lastUsedAt: r.createdAt, startedAt: started.get(r.familyId) ?? r.createdAt,
        current: current !== null && r.tokenHash === current,
      }));
    });
  }

  async revokeSession(familyId: string): Promise<void> {
    const userId = this.requireUserId();
    await this.db.system(async () => {
      const [row] = await this.db.q.select({ id: refreshToken.id }).from(refreshToken).where(and(eq(refreshToken.familyId, familyId), eq(refreshToken.userId, userId))).limit(1);
      if (!row) throw new DomainError('NOT_FOUND', 'Sesión no encontrada', 'not_found');
      await this.revokeFamily(familyId);
    });
  }

  /** Signs out every other device of the current user; returns how many sessions were closed. */
  async revokeOtherSessions(currentRawToken: string | undefined): Promise<number> {
    const userId = this.requireUserId();
    // without knowing which session is this one, "the others" would include it: refuse instead
    if (!currentRawToken) throw new DomainError('SESSION_UNKNOWN', 'No se pudo identificar esta sesión; vuelva a ingresar e intente de nuevo', 'business_rule');
    const current = sha256(currentRawToken);
    return this.db.system(async () => {
      const [mine] = await this.db.q.select({ familyId: refreshToken.familyId }).from(refreshToken).where(and(eq(refreshToken.tokenHash, current), eq(refreshToken.userId, userId)));
      if (!mine) throw new DomainError('SESSION_UNKNOWN', 'No se pudo identificar esta sesión; vuelva a ingresar e intente de nuevo', 'business_rule');
      const rows = await this.db.q.selectDistinct({ familyId: refreshToken.familyId }).from(refreshToken)
        .where(and(eq(refreshToken.userId, userId), isNull(refreshToken.revokedAt), sql`${refreshToken.expiresAt} > now()`));
      const others = rows.filter((r) => r.familyId !== mine.familyId);
      for (const r of others) await this.revokeFamily(r.familyId);
      return others.length;
    });
  }

  async updateProfile(input: { fullName: string }): Promise<void> {
    const userId = this.requireUserId();
    await this.db.system(() => this.db.q.update(userAccount).set({ fullName: input.fullName.trim(), updatedAt: new Date().toISOString(), updatedBy: userId })
      .where(eq(userAccount.id, userId)));
  }

  private async issue(user: User, companyId: string | null, meta: ClientMeta, familyId: string) {
    const raw = randomBytes(32).toString('base64url');
    const tokenId = newId();
    const expiresAt = new Date(Date.now() + this.config.REFRESH_TOKEN_TTL_DAYS * 86_400_000).toISOString();
    await this.db.q.insert(refreshToken).values({
      id: tokenId, userId: user.id, familyId, tokenHash: sha256(raw), companyId, expiresAt,
      userAgent: meta.userAgent?.slice(0, 300) ?? null, ip: meta.ip ?? null,
    });
    const accessToken = await this.tokens.signAccess({ sub: user.id, tid: user.tenantId, cid: companyId, adm: user.isTenantAdmin });
    return { tokenId, session: { accessToken, expiresIn: this.tokens.accessTtl, refreshToken: raw, refreshExpiresAt: expiresAt, companyId } };
  }

  /** Requested company if allowed; otherwise the default/first accessible one (null if the user has none). */
  private async resolveCompany(user: User, requested: string | undefined, strict: boolean): Promise<string | null> {
    const companies = await this.accessibleCompanies(user);
    if (requested) {
      const found = companies.find((c) => c.id === requested && c.status === 'active');
      if (found) return found.id;
      if (strict) throw new DomainError('COMPANY_NOT_ALLOWED', 'No tiene acceso a esa empresa', 'forbidden');
    }
    return companies.find((c) => c.status === 'active')?.id ?? null;
  }

  private async recordFailedLogin(user: User): Promise<void> {
    const failed = user.failedLogins + 1;
    const lock = failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null;
    await this.db.runIsolated(systemContext('auth'), () =>
      this.db.q.update(userAccount).set({ failedLogins: lock ? 0 : failed, lockedUntil: lock }).where(eq(userAccount.id, user.id)));
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.db.q.update(refreshToken).set({ revokedAt: new Date().toISOString() })
      .where(and(eq(refreshToken.familyId, familyId), isNull(refreshToken.revokedAt)));
  }

  private async findUser(id: string): Promise<User> {
    const [u] = await this.db.system(() => this.db.q.select().from(userAccount).where(eq(userAccount.id, id)));
    if (!u) throw new DomainError('INVALID_TOKEN', 'Usuario no encontrado', 'unauthorized');
    return u;
  }

  private requireUserId(): string {
    const id = this.db.ctx.userId;
    if (!id) throw new DomainError('UNAUTHENTICATED', 'Debe iniciar sesión', 'unauthorized');
    return id;
  }
}

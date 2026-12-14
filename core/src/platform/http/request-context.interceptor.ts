import { randomUUID } from 'node:crypto';
import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { DomainError } from '@erp/kernel';
import { anonymousContext, type RequestContext } from '../context.js';
import { DbService } from '../db/db.service.js';
import { ModuleActivationService } from '../modules/module-activation.service.js';
import { PermissionService } from '../security/permission.service.js';
import type { AccessClaims } from '../security/tokens.js';
import type { ApiKeyIdentity } from './auth.guard.js';
import { INPUT_SCHEMAS, type InputSchemas, IS_PUBLIC, LONG_RUNNING, MODULE_CODE, REQUIRED_PERMISSION, TENANT_LEVEL } from './decorators.js';

interface Req {
  auth?: AccessClaims;
  apiKey?: ApiKeyIdentity;
  body?: unknown;
  query?: unknown;
  headers: Record<string, string | string[] | undefined>;
  validated?: { body?: unknown; query?: unknown };
}
interface Res { setHeader(name: string, value: string): void }

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

/**
 * One HTTP request = one unit of work:
 *   validate input -> open transaction with RLS context -> check module enabled & permission -> run handler -> commit.
 */
@Injectable()
export class RequestContextInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: DbService,
    private readonly permissions: PermissionService,
    private readonly activation: ModuleActivationService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const http = context.switchToHttp();
    const req = http.getRequest<Req>();
    const res = http.getResponse<Res>();
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets) ?? false;
    const tenantLevel = this.reflector.getAllAndOverride<boolean>(TENANT_LEVEL, targets) ?? false;
    const permission = this.reflector.getAllAndOverride<string | undefined>(REQUIRED_PERMISSION, targets);
    const moduleCode = this.reflector.getAllAndOverride<string | undefined>(MODULE_CODE, targets);
    const schemas = this.reflector.get<InputSchemas | undefined>(INPUT_SCHEMAS, context.getHandler());

    const headerId = req.headers['x-request-id'];
    const requestId = typeof headerId === 'string' && REQUEST_ID_RE.test(headerId) ? headerId : randomUUID();
    res.setHeader('x-request-id', requestId);

    req.validated = {
      body: schemas?.body ? parse(schemas.body, req.body ?? {}, 'body') : req.body,
      query: schemas?.query ? parse(schemas.query, req.query ?? {}, 'query') : req.query,
    };

    const auth = req.auth;
    const key = req.apiKey;
    const ctx: RequestContext = key
      ? {
          tenantId: key.tenantId, userId: null, companyId: key.companyId, isTenantAdmin: false, system: false,
          requestId: `apikey:${key.prefix}:${requestId}`, apiKey: { id: key.id, prefix: key.prefix, permissions: key.permissions },
        }
      : auth
        ? { tenantId: auth.tid, userId: auth.sub, companyId: auth.cid, isTenantAdmin: auth.adm, requestId, system: false }
        : anonymousContext(requestId);

    const checks = async () => {
      if (auth && !isPublic && !tenantLevel && !ctx.companyId) {
        throw new DomainError('COMPANY_REQUIRED', 'Seleccione una empresa activa', 'validation');
      }
      if (moduleCode && ctx.companyId && !(await this.activation.isEnabled(ctx.companyId, moduleCode))) {
        throw new DomainError('MODULE_DISABLED', `El módulo ${moduleCode} no está activo para esta empresa`, 'forbidden', { module: moduleCode });
      }
      if (permission) await this.permissions.assertCan(permission);
    };
    if (this.reflector.getAllAndOverride<boolean>(LONG_RUNNING, targets)) {
      (req as Req & { erpContext?: RequestContext }).erpContext = ctx;
      return from((async () => {
        await this.db.run(ctx, checks);
        return lastValueFrom(next.handle(), { defaultValue: undefined });
      })());
    }

    return from(this.db.run(ctx, async () => {
      if (auth && !isPublic && !tenantLevel && !ctx.companyId) {
        throw new DomainError('COMPANY_REQUIRED', 'Seleccione una empresa activa', 'validation');
      }
      if (moduleCode && ctx.companyId && !(await this.activation.isEnabled(ctx.companyId, moduleCode))) {
        throw new DomainError('MODULE_DISABLED', `El módulo ${moduleCode} no está activo para esta empresa`, 'forbidden', { module: moduleCode });
      }
      if (permission) await this.permissions.assertCan(permission);
      return lastValueFrom(next.handle(), { defaultValue: undefined });
    }));
  }
}

function parse(schema: NonNullable<InputSchemas['body']>, value: unknown, where: 'body' | 'query'): unknown {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new DomainError('VALIDATION', 'Datos inválidos', 'validation', {
    in: where,
    issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message, code: i.code })),
  });
}

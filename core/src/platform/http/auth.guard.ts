import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';
import { DomainError } from '@erp/kernel';
import { type AccessClaims, TokenService } from '../security/tokens.js';
import { IS_PUBLIC } from './decorators.js';

export interface ApiKeyIdentity {
  id: string;
  prefix: string;
  companyId: string;
  tenantId: string;
  permissions: string[];
}

/** Implemented by core's ApiKeysService; resolved lazily so the platform does not depend on it. */
export interface ApiKeyVerifier {
  verify(token: string): Promise<ApiKeyIdentity | null>;
}
export const API_KEY_VERIFIER = 'erp:ApiKeyVerifier';

export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  auth?: AccessClaims;
  apiKey?: ApiKeyIdentity;
}

/**
 * Verifies the credentials: a user's bearer access token, or an integration API key
 * (`X-API-Key: erp_…` or `Authorization: Bearer erp_…`). Authorization happens in RequestContextInterceptor.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly tokens: TokenService, private readonly moduleRef: ModuleRef) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = req.headers.authorization;
    const xApiKey = req.headers['x-api-key'];
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : typeof xApiKey === 'string' ? xApiKey : undefined;
    if (token?.startsWith('erp_')) {
      const verifier = this.moduleRef.get<ApiKeyVerifier>(API_KEY_VERIFIER, { strict: false });
      const key = await verifier.verify(token);
      if (!key) throw new DomainError('INVALID_API_KEY', 'API key inválida, revocada o expirada', 'unauthorized');
      req.apiKey = key;
      return true;
    }
    if (!token) {
      if (isPublic) return true;
      throw new DomainError('UNAUTHENTICATED', 'Debe iniciar sesión', 'unauthorized');
    }
    try {
      req.auth = await this.tokens.verifyAccess(token);
    } catch (e) {
      if (!isPublic) throw e;
    }
    return true;
  }
}

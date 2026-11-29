import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DomainError } from '@erp/kernel';
import { type AccessClaims, TokenService } from '../security/tokens.js';
import { IS_PUBLIC } from './decorators.js';

export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  auth?: AccessClaims;
}

/** Verifies the bearer access token. Authorization (permissions) happens in RequestContextInterceptor. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly tokens: TokenService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = req.headers.authorization;
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : undefined;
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

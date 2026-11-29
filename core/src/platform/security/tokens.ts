import { jwtVerify, SignJWT } from 'jose';
import { DomainError } from '@erp/kernel';

export interface AccessClaims {
  sub: string;
  tid: string;
  cid: string | null;
  adm: boolean;
}

const ISSUER = 'erp';
const AUDIENCE = 'erp-api';

/** Short-lived signed tokens (HS256). Access token = identity + active company; MFA token = login step 2. */
export class TokenService {
  private readonly key: Uint8Array;

  constructor(secret: string, private readonly accessTtlSeconds: number) {
    this.key = new TextEncoder().encode(secret);
  }

  get accessTtl(): number {
    return this.accessTtlSeconds;
  }

  signAccess(claims: AccessClaims): Promise<string> {
    return new SignJWT({ tid: claims.tid, cid: claims.cid, adm: claims.adm, typ: 'access' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.sub).setIssuer(ISSUER).setAudience(AUDIENCE)
      .setIssuedAt().setExpirationTime(`${this.accessTtlSeconds}s`)
      .sign(this.key);
  }

  async verifyAccess(token: string): Promise<AccessClaims> {
    const payload = await this.verify(token, 'access');
    return { sub: payload.sub as string, tid: payload.tid as string, cid: (payload.cid as string | null) ?? null, adm: payload.adm === true };
  }

  signMfa(userId: string): Promise<string> {
    return new SignJWT({ typ: 'mfa' }).setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId).setIssuer(ISSUER).setAudience(AUDIENCE).setIssuedAt().setExpirationTime('5m').sign(this.key);
  }

  async verifyMfa(token: string): Promise<string> {
    return (await this.verify(token, 'mfa')).sub as string;
  }

  private async verify(token: string, typ: string) {
    try {
      const { payload } = await jwtVerify(token, this.key, { issuer: ISSUER, audience: AUDIENCE, algorithms: ['HS256'] });
      if (payload.typ !== typ || typeof payload.sub !== 'string') throw new Error('wrong token type');
      return payload;
    } catch {
      throw new DomainError('INVALID_TOKEN', 'Sesión inválida o expirada', 'unauthorized');
    }
  }
}

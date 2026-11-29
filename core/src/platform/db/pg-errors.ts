import { DomainError } from '@erp/kernel';

interface PgLikeError { code?: string; constraint?: string; detail?: string; message?: string; cause?: unknown }

/** Finds the underlying node-postgres error (drizzle wraps it in DrizzleQueryError.cause). */
export function findPgError(err: unknown): PgLikeError | undefined {
  let e: unknown = err;
  for (let i = 0; i < 5 && e; i++) {
    const c = e as PgLikeError;
    if (typeof c.code === 'string' && /^[0-9A-Z]{5}$/.test(c.code)) return c;
    e = c.cause;
  }
  return undefined;
}

/** Maps well-known Postgres errors to domain errors with stable codes. Returns undefined if unknown. */
export function mapPgError(err: unknown): DomainError | undefined {
  const pg = findPgError(err);
  if (!pg) return undefined;
  const details = { constraint: pg.constraint, detail: pg.detail };
  switch (pg.code) {
    case '23505': return new DomainError('DUPLICATE', 'Ya existe un registro con esos datos', 'conflict', details);
    case '23503': return new DomainError('INVALID_REFERENCE', 'El registro referenciado no existe o está en uso', 'conflict', details);
    case '23P01': return new DomainError('OVERLAP', 'El rango de vigencia se superpone con otro registro', 'conflict', details);
    case '23514': return new DomainError('CHECK_VIOLATION', 'Los datos no cumplen una restricción', 'validation', details);
    case '42501': return new DomainError('FORBIDDEN', 'Acceso denegado a los datos solicitados', 'forbidden', details);
    case '40001':
    case '40P01': return new DomainError('CONCURRENCY_RETRY', 'Conflicto de concurrencia, intente nuevamente', 'conflict', details);
    case '22P02': return new DomainError('INVALID_INPUT', 'Formato de dato inválido', 'validation', details);
    case '55000': return new DomainError('DOCUMENT_LOCKED', pg.message ?? 'Documento contabilizado: no se puede modificar', 'conflict', details);
    default: return undefined;
  }
}

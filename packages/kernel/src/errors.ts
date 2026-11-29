export type ErrorKind =
  | 'validation'
  | 'not_found'
  | 'conflict'
  | 'forbidden'
  | 'unauthorized'
  | 'business_rule';

/**
 * Error raised by domain/application code. `code` is stable and machine readable (used by the UI for i18n);
 * `message` is a default Spanish message for logs and API consumers without translations.
 */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly kind: ErrorKind = 'business_rule',
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export const notFound = (entity: string, id?: string) =>
  new DomainError('NOT_FOUND', `${entity} no encontrado${id ? ` (${id})` : ''}`, 'not_found', { entity, id });

export const forbidden = (message = 'No tiene permiso para realizar esta acción', details?: Record<string, unknown>) =>
  new DomainError('FORBIDDEN', message, 'forbidden', details);

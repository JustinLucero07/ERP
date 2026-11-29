import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { DomainError, type ErrorKind } from '@erp/kernel';
import { mapPgError } from '../db/pg-errors.js';

const STATUS: Record<ErrorKind, number> = {
  validation: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  business_rule: 422,
};

interface Res {
  status(code: number): Res;
  json(body: unknown): void;
  headersSent?: boolean;
}

/** Uniform error body: { error: { code, message, details? } } */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('ApiException');

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;
    const res = host.switchToHttp().getResponse<Res>();
    if (res.headersSent) return;
    const domain = exception instanceof DomainError ? exception : mapPgError(exception);
    if (domain) {
      res.status(STATUS[domain.kind]).json({ error: { code: domain.code, message: domain.message, details: domain.details } });
      return;
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      res.status(status).json({ error: { code: `HTTP_${status}`, message: exception.message } });
      return;
    }
    this.logger.error(exception instanceof Error ? exception.stack ?? exception.message : String(exception));
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Error interno del servidor' } });
  }
}

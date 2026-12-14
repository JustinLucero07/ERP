import { applyDecorators, createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiQuery } from '@nestjs/swagger';
import { z } from 'zod';

export const IS_PUBLIC = 'erp:public';
export const TENANT_LEVEL = 'erp:tenant-level';
export const REQUIRED_PERMISSION = 'erp:permission';
export const MODULE_CODE = 'erp:module';
export const LONG_RUNNING = 'erp:long-running';
export const INPUT_SCHEMAS = 'erp:input';

/** No authentication required. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Authenticated, but does not need an active company (e.g. list my companies, create a company). */
export const TenantLevel = () => SetMetadata(TENANT_LEVEL, true);

/** Requires `module.resource.action` in the active company (route-level: any branch/warehouse scope counts). */
export const RequirePermission = (permission: string) =>
  applyDecorators(SetMetadata(REQUIRED_PERMISSION, permission), ApiBearerAuth());

/** Marks a controller as belonging to a module: requests fail with MODULE_DISABLED when it is off for the company. */
export const ModuleCode = (code: string) => SetMetadata(MODULE_CODE, code);
/**
 * The handler is not wrapped in a database transaction (e.g. a streamed AI answer that lasts minutes): authentication,
 * module and permission checks still run in a short transaction first; the handler gets the context with @ReqContext()
 * and opens its own short transactions (DbService.runIsolated) for each step.
 */
export const LongRunning = () => SetMetadata(LONG_RUNNING, true);

export interface InputSchemas {
  body?: z.ZodType;
  query?: z.ZodType;
}

export function zodToOpenApi(schema: z.ZodType): Record<string, unknown> {
  try {
    const json = z.toJSONSchema(schema, { target: 'openapi-3.0', io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
    delete json.$schema;
    return json;
  } catch {
    return { type: 'object' };
  }
}

/**
 * Declares the zod schemas of a route. The request-context interceptor validates the input with them and the
 * same schemas feed the OpenAPI document — a single source of truth for validation and docs.
 * Read the parsed values with @ValidBody() / @ValidQuery().
 */
export function Input(schemas: InputSchemas) {
  const decorators: Array<MethodDecorator> = [SetMetadata(INPUT_SCHEMAS, schemas)];
  if (schemas.body) decorators.push(ApiBody({ schema: zodToOpenApi(schemas.body) as never }));
  if (schemas.query) {
    const json = zodToOpenApi(schemas.query) as { properties?: Record<string, object>; required?: string[] };
    for (const [name, prop] of Object.entries(json.properties ?? {})) {
      decorators.push(ApiQuery({ name, required: json.required?.includes(name) ?? false, schema: prop as never }));
    }
  }
  return applyDecorators(...decorators);
}

interface ValidatedRequest { validated?: { body?: unknown; query?: unknown }; erpContext?: unknown }

export const ValidBody = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  ctx.switchToHttp().getRequest<ValidatedRequest>().validated?.body);

/** RequestContext of the current call (for @LongRunning() handlers). */
export const ReqContext = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<ValidatedRequest>().erpContext);

export const ValidQuery = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  ctx.switchToHttp().getRequest<ValidatedRequest>().validated?.query ?? {});

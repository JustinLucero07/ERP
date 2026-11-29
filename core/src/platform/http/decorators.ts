import { applyDecorators, createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiQuery } from '@nestjs/swagger';
import { z } from 'zod';

export const IS_PUBLIC = 'erp:public';
export const TENANT_LEVEL = 'erp:tenant-level';
export const REQUIRED_PERMISSION = 'erp:permission';
export const MODULE_CODE = 'erp:module';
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

interface ValidatedRequest { validated?: { body?: unknown; query?: unknown } }

export const ValidBody = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  ctx.switchToHttp().getRequest<ValidatedRequest>().validated?.body);

export const ValidQuery = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  ctx.switchToHttp().getRequest<ValidatedRequest>().validated?.query ?? {});

import { z } from 'zod';

const bool = z.union([z.boolean(), z.enum(['true', 'false', '1', '0'])]).transform((v) => v === true || v === 'true' || v === '1');

export const ConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3001),
  /** Connection used by the application at runtime (role erp_app, subject to RLS). */
  DATABASE_URL: z.string().url(),
  /** Connection with schema-owner privileges, used only for migrations and seeds. */
  DATABASE_OWNER_URL: z.string().url().optional(),
  /** Password assigned to role erp_app when the migrator creates it. */
  APP_DB_PASSWORD: z.string().min(8).optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().default(20),
  REDIS_URL: z.string().default('redis://localhost:56379'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must have at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().default(30),
  COOKIE_SECURE: bool.default(false),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  /** File storage: `fs` (local directory) or `s3` (any S3-compatible service: SeaweedFS, Garage, MinIO, AWS...). */
  STORAGE_DRIVER: z.enum(['fs', 's3']).default('fs'),
  STORAGE_FS_DIR: z.string().default('./data/files'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('erp'),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(200).default(20),
  /** HTML -> PDF service (Gotenberg). Without it PDF output is unavailable (HTML preview still works). */
  GOTENBERG_URL: z.string().optional(),
  /** Allow webhooks to private/loopback addresses (development only). */
  WEBHOOKS_ALLOW_PRIVATE: bool.default(false),
  /** Outgoing mail. Without SMTP_URL messages are only logged (development / tests). */
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('ERP <no-reply@localhost>'),
  /** 32-byte key (base64) used to encrypt secrets at rest, e.g. electronic signature certificates. */
  SECRETS_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'SECRETS_KEY must be 32 bytes in base64').optional(),
  /** Override of the SRI web service base URL (tests use a local simulator). */
  SRI_BASE_URL: z.string().optional(),
  /**
   * AI assistant. AI_PROVIDER: none (disabled), ollama (local server, e.g. a Hostinger KVM 2) or openai (any
   * OpenAI-compatible API). The assistant still searches the manuals without a model, but cannot chat.
   */
  AI_PROVIDER: z.enum(['none', 'ollama', 'openai']).default('none'),
  AI_BASE_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  AI_API_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  AI_MODEL: z.string().default('qwen3.5:4b'),
  AI_EMBED_MODEL: z.preprocess((v) => (v === '' ? undefined : v), z.string().default('qwen3-embedding:0.6b')),
  AI_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(600_000).default(120_000),
  /** RUC of whoever provides this installation as an invoicing service (SRI ficha 2.34, anexo 26); companies may override it. */
  SRI_SOFTWARE_PROVIDER_RUC: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^\d{10}001$/, 'RUC de 13 dígitos').optional()),
});

export type AppConfig = z.infer<typeof ConfigSchema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration (check your .env):\n${issues}`);
  }
  return parsed.data;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

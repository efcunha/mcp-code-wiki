import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Loads a .env file from the given directory into process.env.
 * Skips lines that are comments, empty, or already set in the environment.
 * Does NOT override values already present in process.env (env vars win).
 */
function loadDotEnv(dir: string): void {
  const envPath = resolve(dir, '.env');
  let content: string;
  try {
    content = readFileSync(envPath, 'utf8');
  } catch {
    return; // .env not found — silently skip
  }
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (key && !(key in process.env)) {
      process.env[key] = value;
    }
  }
}

// Load .env from the directory where the server binary resides
loadDotEnv(resolve(new URL(import.meta.url).pathname, '..', '..'));

/**
 * Server configuration interface.
 * All values are validated from environment variables with sensible defaults.
 */
export interface ServerConfig {
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  cacheTtl: number;            // seconds, 0-86400
  requestTimeout: number;      // ms, 1000-120000
  maxRetries: number;          // 0-10
  serverVersion: string;
  githubToken?: string;
}

/**
 * Zod schema for validating environment variables.
 * Applies defaults when variables are not set, rejects out-of-range values.
 */
export const envSchema = z.object({
  LOG_LEVEL: z
    .enum(['debug', 'info', 'warn', 'error'])
    .default('info'),
  CACHE_TTL: z
    .string()
    .default('300')
    .transform((val) => parseInt(val, 10))
    .pipe(
      z.number().int().min(0).max(86400)
    ),
  REQUEST_TIMEOUT: z
    .string()
    .default('30000')
    .transform((val) => parseInt(val, 10))
    .pipe(
      z.number().int().min(1000).max(120000)
    ),
  MAX_RETRIES: z
    .string()
    .default('3')
    .transform((val) => parseInt(val, 10))
    .pipe(
      z.number().int().min(0).max(10)
    ),
  GITHUB_TOKEN: z.string().optional(),
});

/**
 * Loads and validates configuration from environment variables.
 * Returns a validated ServerConfig or exits the process with a descriptive error.
 */
export function loadConfig(): ServerConfig {
  const result = envSchema.safeParse({
    LOG_LEVEL: process.env.LOG_LEVEL ?? undefined,
    CACHE_TTL: process.env.CACHE_TTL ?? undefined,
    REQUEST_TIMEOUT: process.env.REQUEST_TIMEOUT ?? undefined,
    MAX_RETRIES: process.env.MAX_RETRIES ?? undefined,
    GITHUB_TOKEN: process.env.GITHUB_TOKEN ?? undefined,
  });

  if (!result.success) {
    const errors = result.error.issues.map((issue) => {
      const field = issue.path.join('.');
      return formatValidationError(field, issue);
    });

    process.stderr.write(
      `Configuration error:\n${errors.join('\n')}\n`
    );
    process.exit(1);
  }

  const data = result.data;
  return {
    logLevel: data.LOG_LEVEL,
    cacheTtl: data.CACHE_TTL,
    requestTimeout: data.REQUEST_TIMEOUT,
    maxRetries: data.MAX_RETRIES,
    serverVersion: getServerVersion(),
    githubToken: data.GITHUB_TOKEN,
  };
}

/**
 * Formats a Zod validation issue into a human-readable error message
 * identifying the invalid variable and accepted values.
 */
function formatValidationError(field: string, issue: z.ZodIssue): string {
  switch (field) {
    case 'LOG_LEVEL':
      return `  ${field}: Invalid value "${issue.message}". Accepted values: debug, info, warn, error`;
    case 'CACHE_TTL':
      return `  ${field}: Invalid value. Must be an integer between 0 and 86400 (seconds)`;
    case 'REQUEST_TIMEOUT':
      return `  ${field}: Invalid value. Must be an integer between 1000 and 120000 (milliseconds)`;
    case 'MAX_RETRIES':
      return `  ${field}: Invalid value. Must be an integer between 0 and 10`;
    default:
      return `  ${field}: ${issue.message}`;
  }
}

/**
 * Reads the server version from package.json or falls back to "unknown".
 */
function getServerVersion(): string {
  try {
    // In production, version is read at build time or from package.json
    return process.env.npm_package_version ?? '1.0.0';
  } catch {
    return 'unknown';
  }
}

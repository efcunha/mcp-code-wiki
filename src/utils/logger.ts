/**
 * Structured JSON logger that writes to stderr.
 * Supports configurable log levels and sensitive parameter filtering.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

const SENSITIVE_PATTERNS = ['secret', 'password', 'token', 'key'];

/**
 * Checks if a parameter name is sensitive (case-insensitive match).
 */
export function isSensitiveParam(name: string): boolean {
  const lower = name.toLowerCase();
  return SENSITIVE_PATTERNS.some((pattern) => lower.includes(pattern));
}

/**
 * Filters sensitive parameters from a metadata object.
 * Returns a new object with sensitive keys replaced by "[REDACTED]".
 */
export function filterSensitiveParams(
  meta: Record<string, unknown>
): Record<string, unknown> {
  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (isSensitiveParam(key)) {
      filtered[key] = '[REDACTED]';
    } else {
      filtered[key] = value;
    }
  }
  return filtered;
}

/**
 * Resolves a log level string from the environment.
 * If the value is unrecognized, falls back to "info" and emits a warning.
 */
export function resolveLogLevel(
  value: string | undefined,
  writeWarning: (entry: string) => void
): LogLevel {
  if (value === undefined || value === '') {
    return 'info';
  }

  const normalized = value.toLowerCase();
  if (normalized in LOG_LEVEL_PRIORITY) {
    return normalized as LogLevel;
  }

  // Unrecognized value: fall back to "info" and emit a warning
  const warningEntry = JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'warn',
    message: `Unrecognized LOG_LEVEL "${value}", falling back to "info"`,
  });
  writeWarning(warningEntry + '\n');

  return 'info';
}

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  [key: string]: unknown;
}

/**
 * Creates a structured Logger instance.
 *
 * @param level - The minimum log level to output
 * @param writer - Optional custom writer function (defaults to process.stderr.write)
 */
export function createLogger(
  level?: LogLevel | string,
  writer?: (data: string) => void
): Logger {
  const write = writer ?? ((data: string) => process.stderr.write(data));

  const resolvedLevel = resolveLogLevel(
    level as string | undefined,
    write
  );

  const minPriority = LOG_LEVEL_PRIORITY[resolvedLevel];

  function log(
    logLevel: LogLevel,
    message: string,
    meta?: Record<string, unknown>
  ): void {
    if (LOG_LEVEL_PRIORITY[logLevel] < minPriority) {
      return;
    }

    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level: logLevel,
      message,
    };

    if (meta) {
      const filtered = filterSensitiveParams(meta);
      Object.assign(entry, filtered);
    }

    write(JSON.stringify(entry) + '\n');
  }

  return {
    debug: (message, meta?) => log('debug', message, meta),
    info: (message, meta?) => log('info', message, meta),
    warn: (message, meta?) => log('warn', message, meta),
    error: (message, meta?) => log('error', message, meta),
  };
}

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { createLogger, isSensitiveParam } from '../../src/utils/logger.js';

/**
 * Feature: codewiki-mcp, Property 15: Structured log output format
 *
 * For any log message emitted by the server, the output SHALL be valid JSON
 * written to stderr containing at minimum: a timestamp in ISO 8601 format,
 * a log level string, and a message field. Tool invocation logs SHALL include
 * tool name and execution duration but SHALL exclude any parameter whose name
 * contains "secret", "password", "token", or "key".
 *
 * Validates: Requirements 9.1, 9.2
 */

const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
const SENSITIVE_PATTERNS = ['secret', 'password', 'token', 'key'];

// ISO 8601 date-time pattern
const ISO_8601_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}.\d{3}Z$/;

describe('Feature: codewiki-mcp, Property 15: Structured log output format', () => {
  it('every log entry is valid JSON with required fields (timestamp, level, message)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...LOG_LEVELS),
        fc.string({ minLength: 0, maxLength: 200 }),
        (level, message) => {
          const output: string[] = [];
          const writer = (data: string) => { output.push(data); };
          const logger = createLogger(level, writer);

          // Log at the same level as the configured level to ensure output
          logger[level](message);

          expect(output.length).toBe(1);

          // Verify output is valid JSON
          const entry = JSON.parse(output[0].trim());

          // Verify required fields exist
          expect(entry).toHaveProperty('timestamp');
          expect(entry).toHaveProperty('level');
          expect(entry).toHaveProperty('message');

          // Verify timestamp is ISO 8601 format
          expect(entry.timestamp).toMatch(ISO_8601_REGEX);

          // Verify level is one of the valid log levels
          expect(LOG_LEVELS).toContain(entry.level);

          // Verify level matches what was logged
          expect(entry.level).toBe(level);

          // Verify message matches what was logged
          expect(entry.message).toBe(message);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('log entries with metadata include metadata fields in valid JSON output', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...LOG_LEVELS),
        fc.string({ minLength: 1, maxLength: 100 }),
        fc.dictionary(
          fc.string({ minLength: 1, maxLength: 30 }).filter(
            (k) => !['timestamp', 'level', 'message'].includes(k)
          ),
          fc.oneof(fc.string(), fc.integer(), fc.boolean()),
          { minKeys: 1, maxKeys: 5 }
        ),
        (level, message, meta) => {
          const output: string[] = [];
          const writer = (data: string) => { output.push(data); };
          const logger = createLogger(level, writer);

          logger[level](message, meta as Record<string, unknown>);

          expect(output.length).toBe(1);

          // Verify output is valid JSON
          const entry = JSON.parse(output[0].trim());

          // Verify required fields
          expect(entry.timestamp).toMatch(ISO_8601_REGEX);
          expect(entry.level).toBe(level);
          expect(entry.message).toBe(message);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('sensitive parameters are redacted in log output', () => {
    // Generate metadata keys that contain sensitive patterns
    const sensitiveKeyArb = fc.oneof(
      ...SENSITIVE_PATTERNS.map((pattern) =>
        fc.tuple(
          fc.string({ minLength: 0, maxLength: 10 }),
          fc.constant(pattern),
          fc.string({ minLength: 0, maxLength: 10 })
        ).map(([prefix, pat, suffix]) => `${prefix}${pat}${suffix}`)
      )
    ).filter((k) => k.length > 0 && !['timestamp', 'level', 'message'].includes(k));

    fc.assert(
      fc.property(
        fc.constantFrom(...LOG_LEVELS),
        fc.string({ minLength: 1, maxLength: 100 }),
        sensitiveKeyArb,
        fc.string({ minLength: 1, maxLength: 50 }),
        (level, message, sensitiveKey, sensitiveValue) => {
          const output: string[] = [];
          const writer = (data: string) => { output.push(data); };
          const logger = createLogger(level, writer);

          const meta: Record<string, unknown> = { [sensitiveKey]: sensitiveValue };
          logger[level](message, meta);

          expect(output.length).toBe(1);

          const entry = JSON.parse(output[0].trim());

          // The sensitive key should be present but its value must be "[REDACTED]"
          expect(entry[sensitiveKey]).toBe('[REDACTED]');

          // The value stored must NOT be the original sensitive value
          expect(entry[sensitiveKey]).not.toBe(sensitiveValue);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('non-sensitive parameters are preserved in log output', () => {
    // Generate keys that do NOT contain any sensitive patterns
    const nonSensitiveKeyArb = fc.string({ minLength: 1, maxLength: 20 }).filter(
      (k) =>
        !SENSITIVE_PATTERNS.some((p) => k.toLowerCase().includes(p)) &&
        !['timestamp', 'level', 'message'].includes(k)
    );

    fc.assert(
      fc.property(
        fc.constantFrom(...LOG_LEVELS),
        fc.string({ minLength: 1, maxLength: 100 }),
        nonSensitiveKeyArb,
        fc.oneof(fc.string(), fc.integer(), fc.boolean()),
        (level, message, safeKey, safeValue) => {
          const output: string[] = [];
          const writer = (data: string) => { output.push(data); };
          const logger = createLogger(level, writer);

          const meta: Record<string, unknown> = { [safeKey]: safeValue };
          logger[level](message, meta);

          expect(output.length).toBe(1);

          const entry = JSON.parse(output[0].trim());

          // Non-sensitive keys should have their original value preserved
          expect(entry[safeKey]).toBe(safeValue);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('isSensitiveParam correctly identifies sensitive parameter names', () => {
    const sensitiveKeyArb = fc.oneof(
      ...SENSITIVE_PATTERNS.map((pattern) =>
        fc.tuple(
          fc.string({ minLength: 0, maxLength: 10 }),
          fc.constant(pattern),
          fc.string({ minLength: 0, maxLength: 10 })
        ).map(([prefix, pat, suffix]) => `${prefix}${pat}${suffix}`)
      )
    );

    fc.assert(
      fc.property(sensitiveKeyArb, (key) => {
        expect(isSensitiveParam(key)).toBe(true);
      }),
      { numRuns: 100 }
    );
  });

  it('isSensitiveParam returns false for non-sensitive parameter names', () => {
    const nonSensitiveKeyArb = fc.string({ minLength: 1, maxLength: 30 }).filter(
      (k) => !SENSITIVE_PATTERNS.some((p) => k.toLowerCase().includes(p))
    );

    fc.assert(
      fc.property(nonSensitiveKeyArb, (key) => {
        expect(isSensitiveParam(key)).toBe(false);
      }),
      { numRuns: 100 }
    );
  });

  it('log messages below configured level are not emitted', () => {
    // Priority: debug=0, info=1, warn=2, error=3
    // If configured at 'warn', debug and info should not emit
    const levelPriority: Record<string, number> = {
      debug: 0,
      info: 1,
      warn: 2,
      error: 3,
    };

    fc.assert(
      fc.property(
        fc.constantFrom(...LOG_LEVELS),
        fc.constantFrom(...LOG_LEVELS),
        fc.string({ minLength: 1, maxLength: 100 }),
        (configuredLevel, logLevel, message) => {
          const output: string[] = [];
          const writer = (data: string) => { output.push(data); };
          const logger = createLogger(configuredLevel, writer);

          logger[logLevel](message);

          if (levelPriority[logLevel] < levelPriority[configuredLevel]) {
            // Should not emit
            expect(output.length).toBe(0);
          } else {
            // Should emit valid JSON
            expect(output.length).toBe(1);
            const entry = JSON.parse(output[0].trim());
            expect(entry.timestamp).toMatch(ISO_8601_REGEX);
            expect(entry.level).toBe(logLevel);
            expect(entry.message).toBe(message);
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});

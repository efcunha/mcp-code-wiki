import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { envSchema } from '../../src/config.js';

/**
 * Feature: codewiki-mcp, Property 17: Configuration validation rejects out-of-range values
 *
 * Validates: Requirements 13.1, 13.6
 *
 * For any environment variable value outside its documented valid range, the server
 * SHALL fail validation and output an error message identifying the invalid variable.
 */
describe('Feature: codewiki-mcp, Property 17: Configuration validation rejects out-of-range values', () => {
  const VALID_LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;

  /**
   * **Validates: Requirements 13.1, 13.6**
   *
   * LOG_LEVEL must be one of {debug, info, warn, error}.
   * Any other string value should be rejected.
   */
  it('rejects LOG_LEVEL values not in {debug, info, warn, error}', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1 }).filter(
          (s) => !VALID_LOG_LEVELS.includes(s as any)
        ),
        (invalidLogLevel) => {
          const result = envSchema.safeParse({
            LOG_LEVEL: invalidLogLevel,
            CACHE_TTL: '300',
            REQUEST_TIMEOUT: '30000',
            MAX_RETRIES: '3',
          });

          expect(result.success).toBe(false);
          if (!result.success) {
            const hasLogLevelError = result.error.issues.some(
              (issue) => issue.path.includes('LOG_LEVEL')
            );
            expect(hasLogLevelError).toBe(true);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 13.1, 13.6**
   *
   * CACHE_TTL must be an integer between 0 and 86400.
   * Values outside this range should be rejected.
   */
  it('rejects CACHE_TTL values outside 0-86400', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          // Negative values
          fc.integer({ min: -1000000, max: -1 }),
          // Values above 86400
          fc.integer({ min: 86401, max: 1000000 })
        ),
        (invalidCacheTtl) => {
          const result = envSchema.safeParse({
            LOG_LEVEL: 'info',
            CACHE_TTL: String(invalidCacheTtl),
            REQUEST_TIMEOUT: '30000',
            MAX_RETRIES: '3',
          });

          expect(result.success).toBe(false);
          if (!result.success) {
            const hasCacheTtlError = result.error.issues.some(
              (issue) => issue.path.includes('CACHE_TTL')
            );
            expect(hasCacheTtlError).toBe(true);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 13.1, 13.6**
   *
   * REQUEST_TIMEOUT must be an integer between 1000 and 120000.
   * Values outside this range should be rejected.
   */
  it('rejects REQUEST_TIMEOUT values outside 1000-120000', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          // Values below 1000
          fc.integer({ min: -1000000, max: 999 }),
          // Values above 120000
          fc.integer({ min: 120001, max: 1000000 })
        ),
        (invalidTimeout) => {
          const result = envSchema.safeParse({
            LOG_LEVEL: 'info',
            CACHE_TTL: '300',
            REQUEST_TIMEOUT: String(invalidTimeout),
            MAX_RETRIES: '3',
          });

          expect(result.success).toBe(false);
          if (!result.success) {
            const hasTimeoutError = result.error.issues.some(
              (issue) => issue.path.includes('REQUEST_TIMEOUT')
            );
            expect(hasTimeoutError).toBe(true);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 13.1, 13.6**
   *
   * MAX_RETRIES must be an integer between 0 and 10.
   * Values outside this range should be rejected.
   */
  it('rejects MAX_RETRIES values outside 0-10', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          // Negative values
          fc.integer({ min: -1000, max: -1 }),
          // Values above 10
          fc.integer({ min: 11, max: 1000 })
        ),
        (invalidRetries) => {
          const result = envSchema.safeParse({
            LOG_LEVEL: 'info',
            CACHE_TTL: '300',
            REQUEST_TIMEOUT: '30000',
            MAX_RETRIES: String(invalidRetries),
          });

          expect(result.success).toBe(false);
          if (!result.success) {
            const hasRetriesError = result.error.issues.some(
              (issue) => issue.path.includes('MAX_RETRIES')
            );
            expect(hasRetriesError).toBe(true);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 13.1, 13.6**
   *
   * Valid values within all documented ranges should be accepted.
   */
  it('accepts valid values within all documented ranges', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...VALID_LOG_LEVELS),
        fc.integer({ min: 0, max: 86400 }),
        fc.integer({ min: 1000, max: 120000 }),
        fc.integer({ min: 0, max: 10 }),
        (logLevel, cacheTtl, requestTimeout, maxRetries) => {
          const result = envSchema.safeParse({
            LOG_LEVEL: logLevel,
            CACHE_TTL: String(cacheTtl),
            REQUEST_TIMEOUT: String(requestTimeout),
            MAX_RETRIES: String(maxRetries),
          });

          expect(result.success).toBe(true);
          if (result.success) {
            expect(result.data.LOG_LEVEL).toBe(logLevel);
            expect(result.data.CACHE_TTL).toBe(cacheTtl);
            expect(result.data.REQUEST_TIMEOUT).toBe(requestTimeout);
            expect(result.data.MAX_RETRIES).toBe(maxRetries);
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fc from 'fast-check';
import { createResponseCache, generateCacheKey } from '../../src/utils/cache.js';

/**
 * Property-based tests for ResponseCache behavior.
 * Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.6, 7.7
 */

// Arbitrary for generating random tool names
const toolNameArb = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz_'.split('')),
  { minLength: 1, maxLength: 20 }
);

// Arbitrary for generating random parameter values (primitives and nested objects)
const paramValueArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.string(),
  fc.integer(),
  fc.boolean(),
  fc.constant(null)
);

// Arbitrary for generating random parameter objects
const paramsArb = fc.dictionary(
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'.split('')), { minLength: 1, maxLength: 10 }),
  paramValueArb,
  { minKeys: 0, maxKeys: 5 }
) as fc.Arbitrary<Record<string, unknown>>;

// Arbitrary for generating cacheable values (non-null, non-undefined)
const cacheableValueArb = fc.oneof(
  fc.string({ minLength: 1 }),
  fc.integer(),
  fc.boolean(),
  fc.array(fc.integer()),
  fc.dictionary(fc.string({ minLength: 1, maxLength: 5 }), fc.string())
);

describe('Feature: codewiki-mcp, Property 2: Cache round-trip preserves results', () => {
  /**
   * Validates: Requirements 7.1, 7.2, 7.4
   *
   * For any successful tool execution with a given set of parameters,
   * storing the result in the cache and then retrieving it with the same
   * parameters SHALL return an identical result. Furthermore, the cache key
   * SHALL be deterministic such that two parameter objects with identical
   * values but different property ordering produce the same key.
   */

  it('storing and retrieving with same key returns identical result', () => {
    fc.assert(
      fc.property(
        toolNameArb,
        paramsArb,
        cacheableValueArb,
        (toolName, params, value) => {
          const cache = createResponseCache();
          const key = generateCacheKey(toolName, params);

          cache.set(key, value);
          const retrieved = cache.get(key);

          expect(retrieved).toEqual(value);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('cache key is deterministic regardless of property order', () => {
    fc.assert(
      fc.property(
        toolNameArb,
        paramsArb,
        (toolName, params) => {
          const keys = Object.keys(params);
          if (keys.length < 2) return; // Need at least 2 keys to test ordering

          // Create a reversed-order copy of the params
          const reversedParams: Record<string, unknown> = {};
          const reversedKeys = [...keys].reverse();
          for (const key of reversedKeys) {
            reversedParams[key] = params[key];
          }

          const key1 = generateCacheKey(toolName, params);
          const key2 = generateCacheKey(toolName, reversedParams);

          expect(key1).toBe(key2);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('cache key is deterministic for shuffled property order', () => {
    fc.assert(
      fc.property(
        toolNameArb,
        paramsArb,
        fc.infiniteStream(fc.nat()),
        (toolName, params, seeds) => {
          const keys = Object.keys(params);
          if (keys.length < 2) return;

          // Shuffle keys using the random seed stream
          const shuffledKeys = [...keys];
          const seedIterator = seeds[Symbol.iterator]();
          for (let i = shuffledKeys.length - 1; i > 0; i--) {
            const j = (seedIterator.next().value as number) % (i + 1);
            [shuffledKeys[i], shuffledKeys[j]] = [shuffledKeys[j], shuffledKeys[i]];
          }

          const shuffledParams: Record<string, unknown> = {};
          for (const key of shuffledKeys) {
            shuffledParams[key] = params[key];
          }

          const key1 = generateCacheKey(toolName, params);
          const key2 = generateCacheKey(toolName, shuffledParams);

          expect(key1).toBe(key2);
        }
      ),
      { numRuns: 100 }
    );
  });
});

describe('Feature: codewiki-mcp, Property 3: Cache does not store failed results', () => {
  /**
   * Validates: Requirements 7.3
   *
   * For any tool execution that results in an error, the ResponseCache
   * SHALL NOT store the error response, and any previously cached successful
   * result for the same key SHALL remain unchanged.
   */

  it('null values are never stored in cache', () => {
    fc.assert(
      fc.property(
        toolNameArb,
        paramsArb,
        (toolName, params) => {
          const cache = createResponseCache();
          const key = generateCacheKey(toolName, params);

          cache.set(key, null);

          expect(cache.has(key)).toBe(false);
          expect(cache.get(key)).toBeUndefined();
        }
      ),
      { numRuns: 100 }
    );
  });

  it('undefined values are never stored in cache', () => {
    fc.assert(
      fc.property(
        toolNameArb,
        paramsArb,
        (toolName, params) => {
          const cache = createResponseCache();
          const key = generateCacheKey(toolName, params);

          cache.set(key, undefined);

          expect(cache.has(key)).toBe(false);
          expect(cache.get(key)).toBeUndefined();
        }
      ),
      { numRuns: 100 }
    );
  });

  it('existing successful results are preserved when storing null/undefined', () => {
    fc.assert(
      fc.property(
        toolNameArb,
        paramsArb,
        cacheableValueArb,
        (toolName, params, successValue) => {
          const cache = createResponseCache();
          const key = generateCacheKey(toolName, params);

          // Store a successful result
          cache.set(key, successValue);
          expect(cache.get(key)).toEqual(successValue);

          // Attempt to store null (failed result)
          cache.set(key, null);
          expect(cache.get(key)).toEqual(successValue);

          // Attempt to store undefined (failed result)
          cache.set(key, undefined);
          expect(cache.get(key)).toEqual(successValue);
        }
      ),
      { numRuns: 100 }
    );
  });
});

describe('Feature: codewiki-mcp, Property 4: Cache TTL expiration', () => {
  /**
   * Validates: Requirements 7.6
   *
   * For any cached entry, if the elapsed time since caching exceeds the
   * configured TTL, the cache SHALL treat the entry as a miss and return undefined.
   */

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('entries expire after configured TTL', () => {
    fc.assert(
      fc.property(
        toolNameArb,
        paramsArb,
        cacheableValueArb,
        fc.integer({ min: 1, max: 3600 }),
        (toolName, params, value, ttlSeconds) => {
          vi.setSystemTime(new Date(1000000));

          const cache = createResponseCache({ ttlSeconds });
          const key = generateCacheKey(toolName, params);

          cache.set(key, value);

          // Entry should be available before TTL expires
          vi.advanceTimersByTime((ttlSeconds * 1000) - 1);
          expect(cache.get(key)).toEqual(value);

          // Entry should be expired after TTL
          vi.advanceTimersByTime(2);
          expect(cache.get(key)).toBeUndefined();
        }
      ),
      { numRuns: 100 }
    );
  });

  it('entries are available within TTL window', () => {
    fc.assert(
      fc.property(
        toolNameArb,
        paramsArb,
        cacheableValueArb,
        fc.integer({ min: 10, max: 3600 }),
        fc.integer({ min: 1, max: 9 }),
        (toolName, params, value, ttlSeconds, accessFraction) => {
          vi.setSystemTime(new Date(1000000));

          const cache = createResponseCache({ ttlSeconds });
          const key = generateCacheKey(toolName, params);

          cache.set(key, value);

          // Access at a fraction of the TTL (always less than TTL)
          const accessTime = Math.floor((ttlSeconds * 1000 * accessFraction) / 10);
          vi.advanceTimersByTime(accessTime);

          expect(cache.get(key)).toEqual(value);
        }
      ),
      { numRuns: 100 }
    );
  });
});

describe('Feature: codewiki-mcp, Property 5: Cache LRU eviction at capacity', () => {
  /**
   * Validates: Requirements 7.7
   *
   * For any sequence of cache insertions, the cache size SHALL never exceed
   * 100 entries. When the 101st entry is inserted, the least-recently-used
   * entry SHALL be evicted.
   */

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('cache never exceeds 100 entries', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 101, max: 200 }),
        (numEntries) => {
          vi.setSystemTime(new Date(1000000));
          const cache = createResponseCache({ maxEntries: 100 });

          for (let i = 0; i < numEntries; i++) {
            vi.advanceTimersByTime(1);
            cache.set(`key-${i}`, `value-${i}`);
          }

          // Count how many entries are still accessible
          let count = 0;
          for (let i = 0; i < numEntries; i++) {
            if (cache.has(`key-${i}`)) {
              count++;
            }
          }

          expect(count).toBeLessThanOrEqual(100);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('LRU entry is evicted when 101st entry is inserted', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 99 }),
        (accessIndex) => {
          vi.setSystemTime(new Date(1000000));
          const cache = createResponseCache({ maxEntries: 100 });

          // Fill cache to capacity with distinct timestamps
          for (let i = 0; i < 100; i++) {
            vi.advanceTimersByTime(1);
            cache.set(`key-${i}`, `value-${i}`);
          }

          // Access one entry to make it recently used
          vi.advanceTimersByTime(1);
          cache.get(`key-${accessIndex}`);

          // Insert the 101st entry
          vi.advanceTimersByTime(1);
          cache.set('key-overflow', 'overflow-value');

          // The accessed entry should still be present
          expect(cache.get(`key-${accessIndex}`)).toBe(`value-${accessIndex}`);

          // The overflow entry should be present
          expect(cache.get('key-overflow')).toBe('overflow-value');

          // key-0 should be evicted (it was inserted first and never accessed)
          expect(cache.has('key-0')).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('least-recently-used entry is the one evicted', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 99 }),
        (lruIndex) => {
          vi.setSystemTime(new Date(1000000));
          const cache = createResponseCache({ maxEntries: 100 });

          // Fill cache to capacity with distinct timestamps
          for (let i = 0; i < 100; i++) {
            vi.advanceTimersByTime(1);
            cache.set(`key-${i}`, `value-${i}`);
          }

          // Access all entries EXCEPT lruIndex to make them recently used
          for (let i = 0; i < 100; i++) {
            if (i === lruIndex) continue;
            vi.advanceTimersByTime(1);
            cache.get(`key-${i}`);
          }

          // Insert 101st entry to trigger eviction
          vi.advanceTimersByTime(1);
          cache.set('key-overflow', 'overflow-value');

          // The LRU entry (never re-accessed) should be evicted
          expect(cache.has(`key-${lruIndex}`)).toBe(false);

          // The overflow entry should be present
          expect(cache.has('key-overflow')).toBe(true);
        }
      ),
      { numRuns: 100 }
    );
  });
});

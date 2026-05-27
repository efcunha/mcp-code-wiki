import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createResponseCache, generateCacheKey } from '../../src/utils/cache.js';

describe('ResponseCache', () => {
  describe('generateCacheKey', () => {
    it('produces deterministic keys regardless of property order', () => {
      const key1 = generateCacheKey('analyze_repo', { repoUrl: 'https://github.com/a/b', depth: 2 });
      const key2 = generateCacheKey('analyze_repo', { depth: 2, repoUrl: 'https://github.com/a/b' });
      expect(key1).toBe(key2);
    });

    it('produces different keys for different tool names', () => {
      const params = { repoUrl: 'https://github.com/a/b' };
      const key1 = generateCacheKey('analyze_repo', params);
      const key2 = generateCacheKey('ask_repo', params);
      expect(key1).not.toBe(key2);
    });

    it('produces different keys for different param values', () => {
      const key1 = generateCacheKey('analyze_repo', { repoUrl: 'https://github.com/a/b' });
      const key2 = generateCacheKey('analyze_repo', { repoUrl: 'https://github.com/c/d' });
      expect(key1).not.toBe(key2);
    });

    it('handles nested objects deterministically', () => {
      const key1 = generateCacheKey('tool', { opts: { b: 2, a: 1 } });
      const key2 = generateCacheKey('tool', { opts: { a: 1, b: 2 } });
      expect(key1).toBe(key2);
    });

    it('handles arrays in params', () => {
      const key1 = generateCacheKey('tool', { items: [1, 2, 3] });
      const key2 = generateCacheKey('tool', { items: [1, 2, 3] });
      expect(key1).toBe(key2);
    });

    it('handles null and undefined values', () => {
      const key1 = generateCacheKey('tool', { a: null, b: undefined });
      const key2 = generateCacheKey('tool', { b: undefined, a: null });
      expect(key1).toBe(key2);
    });
  });

  describe('get/set/has', () => {
    it('returns undefined for missing keys', () => {
      const cache = createResponseCache();
      expect(cache.get('nonexistent')).toBeUndefined();
    });

    it('stores and retrieves values', () => {
      const cache = createResponseCache();
      cache.set('key1', { data: 'hello' });
      expect(cache.get('key1')).toEqual({ data: 'hello' });
    });

    it('has returns true for existing keys', () => {
      const cache = createResponseCache();
      cache.set('key1', 'value');
      expect(cache.has('key1')).toBe(true);
    });

    it('has returns false for missing keys', () => {
      const cache = createResponseCache();
      expect(cache.has('missing')).toBe(false);
    });

    it('does not store null values', () => {
      const cache = createResponseCache();
      cache.set('key1', null as unknown);
      expect(cache.has('key1')).toBe(false);
    });

    it('does not store undefined values', () => {
      const cache = createResponseCache();
      cache.set('key1', undefined as unknown);
      expect(cache.has('key1')).toBe(false);
    });

    it('does not overwrite existing value when set is called with null', () => {
      const cache = createResponseCache();
      cache.set('key1', { data: 'success' });
      cache.set('key1', null as unknown);
      expect(cache.get('key1')).toEqual({ data: 'success' });
    });

    it('does not overwrite existing value when set is called with undefined', () => {
      const cache = createResponseCache();
      cache.set('key1', { data: 'success' });
      cache.set('key1', undefined as unknown);
      expect(cache.get('key1')).toEqual({ data: 'success' });
    });

    it('overwrites existing value with a new valid value', () => {
      const cache = createResponseCache();
      cache.set('key1', { data: 'first' });
      cache.set('key1', { data: 'second' });
      expect(cache.get('key1')).toEqual({ data: 'second' });
    });
  });

  describe('TTL expiration', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('returns value before TTL expires', () => {
      const cache = createResponseCache({ ttlSeconds: 10 });
      cache.set('key1', 'value');
      vi.advanceTimersByTime(9000);
      expect(cache.get('key1')).toBe('value');
    });

    it('returns undefined after TTL expires', () => {
      const cache = createResponseCache({ ttlSeconds: 10 });
      cache.set('key1', 'value');
      vi.advanceTimersByTime(11000);
      expect(cache.get('key1')).toBeUndefined();
    });

    it('has returns false after TTL expires', () => {
      const cache = createResponseCache({ ttlSeconds: 10 });
      cache.set('key1', 'value');
      vi.advanceTimersByTime(11000);
      expect(cache.has('key1')).toBe(false);
    });

    it('uses default TTL of 300 seconds', () => {
      const cache = createResponseCache();
      cache.set('key1', 'value');
      vi.advanceTimersByTime(299000);
      expect(cache.get('key1')).toBe('value');
      vi.advanceTimersByTime(2000);
      expect(cache.get('key1')).toBeUndefined();
    });
  });

  describe('LRU eviction', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('evicts least recently used entry when max entries exceeded', () => {
      const cache = createResponseCache({ maxEntries: 3 });

      cache.set('key1', 'value1');
      vi.advanceTimersByTime(10);
      cache.set('key2', 'value2');
      vi.advanceTimersByTime(10);
      cache.set('key3', 'value3');
      vi.advanceTimersByTime(10);

      // key1 is least recently used, inserting key4 should evict it
      cache.set('key4', 'value4');

      expect(cache.has('key1')).toBe(false);
      expect(cache.get('key2')).toBe('value2');
      expect(cache.get('key3')).toBe('value3');
      expect(cache.get('key4')).toBe('value4');
    });

    it('accessing an entry updates its LRU position', () => {
      const cache = createResponseCache({ maxEntries: 3 });

      cache.set('key1', 'value1');
      vi.advanceTimersByTime(10);
      cache.set('key2', 'value2');
      vi.advanceTimersByTime(10);
      cache.set('key3', 'value3');
      vi.advanceTimersByTime(10);

      // Access key1 to make it recently used
      cache.get('key1');
      vi.advanceTimersByTime(10);

      // Now key2 is least recently used, inserting key4 should evict key2
      cache.set('key4', 'value4');

      expect(cache.get('key1')).toBe('value1');
      expect(cache.has('key2')).toBe(false);
      expect(cache.get('key3')).toBe('value3');
      expect(cache.get('key4')).toBe('value4');
    });

    it('enforces max 100 entries by default', () => {
      const cache = createResponseCache();

      for (let i = 0; i < 101; i++) {
        vi.advanceTimersByTime(10);
        cache.set(`key${i}`, `value${i}`);
      }

      // key0 should have been evicted (least recently used)
      expect(cache.has('key0')).toBe(false);
      // key100 should exist
      expect(cache.get('key100')).toBe('value100');
    });
  });

  describe('clear', () => {
    it('removes all entries', () => {
      const cache = createResponseCache();
      cache.set('key1', 'value1');
      cache.set('key2', 'value2');
      cache.clear();
      expect(cache.has('key1')).toBe(false);
      expect(cache.has('key2')).toBe(false);
    });
  });
});

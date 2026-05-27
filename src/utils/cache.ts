/**
 * In-memory LRU cache with configurable TTL.
 * Implements deterministic cache key generation and least-recently-used eviction.
 */

/**
 * Configuration for the ResponseCache.
 */
export interface CacheConfig {
  ttlSeconds: number;          // default 300
  maxEntries: number;          // default 100
}

/**
 * Internal cache entry storing value and access metadata.
 */
interface CacheEntry<T> {
  value: T;
  createdAt: number;           // timestamp ms
  lastAccessedAt: number;      // timestamp ms for LRU
}

/**
 * ResponseCache interface for in-memory caching with LRU eviction and TTL.
 */
export interface ResponseCache {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T): void;
  has(key: string): boolean;
  clear(): void;
}

/**
 * Generates a deterministic cache key from a tool name and parameters.
 * Parameters are sorted by key to ensure identical values in different
 * property order produce the same key.
 */
export function generateCacheKey(toolName: string, params: Record<string, unknown>): string {
  const sortedParams = stableStringify(params);
  return `${toolName}:${sortedParams}`;
}

/**
 * Recursively produces a deterministic JSON string by sorting object keys.
 */
function stableStringify(value: unknown): string {
  if (value === null || value === undefined) {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    const items = value.map((item) => stableStringify(item));
    return `[${items.join(',')}]`;
  }

  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    const pairs = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`);
    return `{${pairs.join(',')}}`;
  }

  return JSON.stringify(value);
}

/**
 * Creates a new ResponseCache instance with the given configuration.
 */
export function createResponseCache(config?: Partial<CacheConfig>): ResponseCache {
  const ttlSeconds = config?.ttlSeconds ?? 300;
  const maxEntries = config?.maxEntries ?? 100;

  const store = new Map<string, CacheEntry<unknown>>();

  function isExpired(entry: CacheEntry<unknown>): boolean {
    const now = Date.now();
    const ageMs = now - entry.createdAt;
    return ageMs > ttlSeconds * 1000;
  }

  function evictLru(): void {
    let oldestKey: string | null = null;
    let oldestAccess = Infinity;

    for (const [key, entry] of store) {
      if (entry.lastAccessedAt < oldestAccess) {
        oldestAccess = entry.lastAccessedAt;
        oldestKey = key;
      }
    }

    if (oldestKey !== null) {
      store.delete(oldestKey);
    }
  }

  return {
    get<T>(key: string): T | undefined {
      const entry = store.get(key);
      if (!entry) {
        return undefined;
      }

      if (isExpired(entry)) {
        store.delete(key);
        return undefined;
      }

      // Update last accessed time for LRU tracking
      entry.lastAccessedAt = Date.now();
      return entry.value as T;
    },

    set<T>(key: string, value: T): void {
      // Do not store null/undefined (failed results)
      if (value === null || value === undefined) {
        return;
      }

      const now = Date.now();

      // If key already exists, update it
      if (store.has(key)) {
        store.set(key, {
          value,
          createdAt: now,
          lastAccessedAt: now,
        });
        return;
      }

      // Evict LRU entry if at capacity
      if (store.size >= maxEntries) {
        evictLru();
      }

      store.set(key, {
        value,
        createdAt: now,
        lastAccessedAt: now,
      });
    },

    has(key: string): boolean {
      const entry = store.get(key);
      if (!entry) {
        return false;
      }

      if (isExpired(entry)) {
        store.delete(key);
        return false;
      }

      return true;
    },

    clear(): void {
      store.clear();
    },
  };
}

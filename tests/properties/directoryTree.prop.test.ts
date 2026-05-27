import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fc from 'fast-check';
import { buildDirectoryTree, fetchWithRetry, GitHubApiError, GitHubRetryExhaustedError } from '../../src/services/github.js';
import type { DirectoryNode } from '../../src/types/index.js';

/**
 * Property-based tests for directory tree depth limiting and retry with exponential backoff.
 * Validates: Requirements 2.5, 8.1
 */

// --- Arbitraries for Property 12 ---

// Generate a path segment (valid directory/file name)
const pathSegmentArb = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789_-.'.split('')),
  { minLength: 1, maxLength: 15 }
);

// Generate a flat tree item with a path of random depth
const treeItemArb = fc.tuple(
  fc.array(pathSegmentArb, { minLength: 1, maxLength: 6 }),
  fc.constantFrom('blob' as const, 'tree' as const)
).map(([parts, type]) => ({
  path: parts.join('/'),
  type,
}));

// Generate a list of flat tree items
const treeItemsArb = fc.array(treeItemArb, { minLength: 0, maxLength: 50 });

// --- Helper for Property 12 ---

/**
 * Recursively measures the maximum depth of a DirectoryNode tree.
 * A single node at root level has depth 1.
 */
function measureMaxDepth(nodes: DirectoryNode[], currentDepth: number = 1): number {
  let maxDepth = nodes.length > 0 ? currentDepth : 0;
  for (const node of nodes) {
    if (node.children && node.children.length > 0) {
      const childDepth = measureMaxDepth(node.children, currentDepth + 1);
      if (childDepth > maxDepth) {
        maxDepth = childDepth;
      }
    }
  }
  return maxDepth;
}

describe('Feature: codewiki-mcp, Property 12: Directory tree respects depth limit', () => {
  /**
   * Validates: Requirements 2.5
   *
   * For any repository directory tree, the output has a maximum depth of 2 levels.
   * No DirectoryNode is nested deeper than 2 levels from root.
   */

  it('buildDirectoryTree with depth 2 never produces nodes deeper than 2 levels', () => {
    fc.assert(
      fc.property(
        treeItemsArb,
        (items) => {
          const result = buildDirectoryTree(items, 2);
          const maxDepth = measureMaxDepth(result);

          expect(maxDepth).toBeLessThanOrEqual(2);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('items at depth > 2 are excluded from the output', () => {
    fc.assert(
      fc.property(
        treeItemsArb,
        (items) => {
          const result = buildDirectoryTree(items, 2);

          // Collect all names in the output tree with their depths
          function collectAtDepth(nodes: DirectoryNode[], depth: number): Array<{ name: string; depth: number }> {
            const collected: Array<{ name: string; depth: number }> = [];
            for (const node of nodes) {
              collected.push({ name: node.name, depth });
              if (node.children) {
                collected.push(...collectAtDepth(node.children, depth + 1));
              }
            }
            return collected;
          }

          const allNodes = collectAtDepth(result, 1);

          // No node should be at depth > 2
          for (const node of allNodes) {
            expect(node.depth).toBeLessThanOrEqual(2);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it('items at depth <= 2 are included in the output', () => {
    fc.assert(
      fc.property(
        treeItemsArb,
        (items) => {
          const result = buildDirectoryTree(items, 2);

          // Collect all paths that should be included (depth <= 2)
          const shallowItems = items.filter((item) => item.path.split('/').length <= 2);

          // Each shallow item's leaf name should appear somewhere in the tree
          for (const item of shallowItems) {
            const parts = item.path.split('/');
            const leafName = parts[parts.length - 1];

            function findName(nodes: DirectoryNode[], name: string): boolean {
              for (const node of nodes) {
                if (node.name === name) return true;
                if (node.children && findName(node.children, name)) return true;
              }
              return false;
            }

            expect(findName(result, leafName)).toBe(true);
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});

describe('Feature: codewiki-mcp, Property 16: Retry with exponential backoff on transient failures', () => {
  /**
   * Validates: Requirements 8.1
   *
   * For any HTTP request that fails with a transient error, the server retries
   * up to configured max with exponential backoff (1s, 2s, 4s, capped at 8s).
   */

  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('retries transient failures with exponential backoff delays', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 3 }),
        fc.constantFrom(500, 502, 503, 504),
        async (numFailures, statusCode) => {
          const delays: number[] = [];
          let callCount = 0;

          // Mock fetch to fail numFailures times then succeed
          globalThis.fetch = (async () => {
            callCount++;
            if (callCount <= numFailures) {
              return {
                status: statusCode,
                statusText: 'Server Error',
                ok: false,
              } as Response;
            }
            return {
              status: 200,
              statusText: 'OK',
              ok: true,
            } as Response;
          }) as typeof globalThis.fetch;

          // Mock setTimeout to execute immediately but record delays
          const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(
            ((fn: () => void, delay?: number) => {
              if (delay !== undefined && delay >= 1000) {
                delays.push(delay);
              }
              fn();
              return 0 as unknown as ReturnType<typeof setTimeout>;
            }) as typeof setTimeout
          );

          const retryConfig = {
            maxRetries: 3,
            baseDelay: 1000,
            multiplier: 2,
            maxDelay: 8000,
          };

          await fetchWithRetry('https://api.github.com/test', {}, retryConfig);

          // Verify the number of fetch calls
          expect(callCount).toBe(numFailures + 1);

          // Verify exponential backoff delays
          expect(delays.length).toBe(numFailures);
          for (let i = 0; i < delays.length; i++) {
            const expectedDelay = Math.min(1000 * Math.pow(2, i), 8000);
            expect(delays[i]).toBe(expectedDelay);
          }

          setTimeoutSpy.mockRestore();
        }
      ),
      { numRuns: 100 }
    );
  });

  it('4xx errors are NOT retried', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 400, max: 499 }),
        async (statusCode) => {
          let callCount = 0;

          globalThis.fetch = (async () => {
            callCount++;
            return {
              status: statusCode,
              statusText: 'Client Error',
              ok: false,
            } as Response;
          }) as typeof globalThis.fetch;

          const retryConfig = {
            maxRetries: 3,
            baseDelay: 1000,
            multiplier: 2,
            maxDelay: 8000,
          };

          try {
            await fetchWithRetry('https://api.github.com/test', {}, retryConfig);
            expect.fail('Should have thrown GitHubApiError');
          } catch (error) {
            expect(error).toBeInstanceOf(GitHubApiError);
            expect((error as GitHubApiError).statusCode).toBe(statusCode);
            // Should NOT have retried - only 1 call
            expect(callCount).toBe(1);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it('delay is capped at maxDelay (8s)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 4, max: 6 }),
        async (maxRetries) => {
          const delays: number[] = [];

          // Always fail with 503 to exhaust retries
          globalThis.fetch = (async () => {
            return {
              status: 503,
              statusText: 'Service Unavailable',
              ok: false,
            } as Response;
          }) as typeof globalThis.fetch;

          const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(
            ((fn: () => void, delay?: number) => {
              if (delay !== undefined && delay >= 1000) {
                delays.push(delay);
              }
              fn();
              return 0 as unknown as ReturnType<typeof setTimeout>;
            }) as typeof setTimeout
          );

          const retryConfig = {
            maxRetries,
            baseDelay: 1000,
            multiplier: 2,
            maxDelay: 8000,
          };

          try {
            await fetchWithRetry('https://api.github.com/test', {}, retryConfig);
            expect.fail('Should have thrown GitHubRetryExhaustedError');
          } catch (error) {
            expect(error).toBeInstanceOf(GitHubRetryExhaustedError);

            // All delays should be capped at maxDelay
            for (const delay of delays) {
              expect(delay).toBeLessThanOrEqual(8000);
            }

            // Verify specific delay pattern: 1000, 2000, 4000, 8000, 8000...
            for (let i = 0; i < delays.length; i++) {
              const expectedDelay = Math.min(1000 * Math.pow(2, i), 8000);
              expect(delays[i]).toBe(expectedDelay);
            }
          }

          setTimeoutSpy.mockRestore();
        }
      ),
      { numRuns: 100 }
    );
  });
});

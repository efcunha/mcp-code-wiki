import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fc from 'fast-check';
import { createGitHubService } from '../../src/services/github.js';
import { envSchema } from '../../src/config.js';

/**
 * Feature: codewiki-mcp, Property 1: Bug Condition - Header de Autenticação Ausente
 *
 * **Validates: Requirements 1.1, 1.3**
 *
 * For any non-empty token, getHeaders() MUST include Authorization: Bearer <token>.
 * This test was originally written to FAIL on unfixed code (confirming the bug exists).
 * After the fix, this test should PASS (confirming the bug is resolved).
 */
describe('Feature: codewiki-mcp, Property 1: Bug Condition - Header de Autenticação Incluído', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /**
   * **Validates: Requirements 2.1, 2.4**
   *
   * For any non-empty token string, when createGitHubService is configured with that token,
   * the Authorization header MUST be set to "Bearer <token>" in all API requests.
   */
  it('getHeaders() includes Authorization: Bearer <token> for any non-empty token', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 100 }).filter((s) => s.trim().length > 0),
        (token) => {
          let capturedHeaders: Record<string, string> | undefined;

          // Intercept fetch to observe actual headers sent by the service
          const mockFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(
            async (_url, options) => {
              const headers = options?.headers as Record<string, string> | undefined;
              capturedHeaders = headers ? { ...headers } : undefined;
              return new Response(JSON.stringify({ description: null, default_branch: 'main' }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              });
            }
          );

          const service = createGitHubService({
            requestTimeout: 30000,
            maxRetries: 3,
            serverVersion: '1.0.0',
            token,
          });

          // Trigger a request to observe headers
          service.getRepoMetadata('owner', 'repo').catch(() => {});

          // Verify the Authorization header is present and correct
          expect(mockFetch).toHaveBeenCalled();
          expect(capturedHeaders).toBeDefined();
          expect(capturedHeaders!['Authorization']).toBe(`Bearer ${token}`);

          mockFetch.mockRestore();
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 2.1, 2.4**
   *
   * For tokens with ghp_ prefix (GitHub personal access tokens),
   * the Authorization header MUST be correctly set.
   */
  it('getHeaders() includes Authorization: Bearer <token> for ghp_ prefixed tokens', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 10, maxLength: 80 }).map((s) => `ghp_${s.replace(/[^a-zA-Z0-9]/g, 'x')}`),
        (token) => {
          let capturedHeaders: Record<string, string> | undefined;

          const mockFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(
            async (_url, options) => {
              const headers = options?.headers as Record<string, string> | undefined;
              capturedHeaders = headers ? { ...headers } : undefined;
              return new Response(JSON.stringify({ description: null, default_branch: 'main' }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              });
            }
          );

          const service = createGitHubService({
            requestTimeout: 30000,
            maxRetries: 3,
            serverVersion: '1.0.0',
            token,
          });

          service.getRepoMetadata('owner', 'repo').catch(() => {});

          expect(mockFetch).toHaveBeenCalled();
          expect(capturedHeaders).toBeDefined();
          expect(capturedHeaders!['Authorization']).toBe(`Bearer ${token}`);
          // Also verify Accept and User-Agent are still present
          expect(capturedHeaders!['Accept']).toBe('application/vnd.github.v3+json');
          expect(capturedHeaders!['User-Agent']).toBe('codewiki-mcp/1.0.0');

          mockFetch.mockRestore();
        }
      ),
      { numRuns: 100 }
    );
  });
});

/**
 * Feature: codewiki-mcp, Property 2: Preservation - Comportamento Sem Token Inalterado
 *
 * **Validates: Requirements 3.1, 3.2, 3.4, 3.5**
 *
 * For any request to the GitHub API where NO GITHUB_TOKEN is configured,
 * getHeaders() SHALL produce exactly the same headers as the original function
 * (only Accept and User-Agent), preserving existing behavior for public repositories.
 *
 * Methodology: observation-first — these tests capture the actual baseline behavior
 * of the unfixed code and MUST PASS before any fix is applied.
 */
describe('Feature: codewiki-mcp, Property 2: Preservation - Comportamento Sem Token Inalterado', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /**
   * **Validates: Requirements 3.1, 3.5**
   *
   * For any non-empty serverVersion string, when no token is provided,
   * getHeaders() returns exactly { Accept: "application/vnd.github.v3+json", "User-Agent": "codewiki-mcp/${serverVersion}" }
   * without an Authorization field.
   *
   * We observe this by intercepting fetch to capture the actual headers sent.
   */
  it('getHeaders() without token returns exactly Accept and User-Agent for any serverVersion', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 50 }).filter((s) => s.trim().length > 0),
        (serverVersion) => {
          let capturedHeaders: Record<string, string> | undefined;

          // Intercept fetch to observe actual headers sent by the service
          const mockFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(
            async (_url, options) => {
              const headers = options?.headers as Record<string, string> | undefined;
              capturedHeaders = headers ? { ...headers } : undefined;
              // Return a successful response to avoid errors
              return new Response(JSON.stringify({ description: null, default_branch: 'main' }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              });
            }
          );

          const service = createGitHubService({
            requestTimeout: 30000,
            maxRetries: 3,
            serverVersion,
          });

          // Trigger a request to observe headers
          service.getRepoMetadata('owner', 'repo').catch(() => {});

          // Wait for the fetch to be called (it's synchronous mock)
          expect(mockFetch).toHaveBeenCalled();
          expect(capturedHeaders).toBeDefined();

          // Verify exact headers: only Accept and User-Agent, no Authorization
          expect(capturedHeaders!['Accept']).toBe('application/vnd.github.v3+json');
          expect(capturedHeaders!['User-Agent']).toBe(`codewiki-mcp/${serverVersion}`);
          expect(Object.keys(capturedHeaders!)).toHaveLength(2);
          expect(capturedHeaders!).not.toHaveProperty('Authorization');

          mockFetch.mockRestore();
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 3.1, 3.5**
   *
   * For any valid configuration without token, createGitHubService works
   * correctly and produces a fully functional service instance.
   */
  it('createGitHubService works without token for any valid config', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 50 }).filter((s) => s.trim().length > 0),
        fc.integer({ min: 1000, max: 120000 }),
        fc.integer({ min: 0, max: 10 }),
        (serverVersion, requestTimeout, maxRetries) => {
          const service = createGitHubService({
            requestTimeout,
            maxRetries,
            serverVersion,
          });

          // Service must be created successfully without token
          expect(service).toBeDefined();
          expect(service.getRepoMetadata).toBeTypeOf('function');
          expect(service.getDirectoryTree).toBeTypeOf('function');
          expect(service.getFileContent).toBeTypeOf('function');
          expect(service.getDependencyFiles).toBeTypeOf('function');
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 3.4**
   *
   * For any valid configuration without token, the envSchema validation
   * continues accepting the existing variables (LOG_LEVEL, CACHE_TTL,
   * REQUEST_TIMEOUT, MAX_RETRIES) without error.
   */
  it('envSchema accepts valid configurations without GITHUB_TOKEN', () => {
    const VALID_LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;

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

          // Validation must succeed without GITHUB_TOKEN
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

  /**
   * **Validates: Requirements 3.4**
   *
   * envSchema uses defaults when variables are not provided,
   * and this behavior must be preserved regardless of GITHUB_TOKEN.
   */
  it('envSchema applies defaults when no variables are provided', () => {
    const result = envSchema.safeParse({});

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.LOG_LEVEL).toBe('info');
      expect(result.data.CACHE_TTL).toBe(300);
      expect(result.data.REQUEST_TIMEOUT).toBe(30000);
      expect(result.data.MAX_RETRIES).toBe(3);
    }
  });
});

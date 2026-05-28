import { describe, it, expect, vi, beforeEach } from 'vitest';
import { registerSearchInRepo } from '../../src/tools/searchInRepo.js';
import type { CodeWikiService } from '../../src/services/codewiki.js';
import type { ResponseCache } from '../../src/utils/cache.js';
import type { Logger } from '../../src/utils/logger.js';
import type { WikiSearchResult } from '../../src/types/index.js';

/**
 * Creates a mock McpServer that captures tool registrations.
 */
function createMockServer() {
  const tools: Record<string, { description: string; schema: unknown; handler: Function }> = {};

  return {
    tool(name: string, description: string, schema: unknown, handler: Function) {
      tools[name] = { description, schema, handler };
    },
    getHandler(name: string) {
      return tools[name]?.handler;
    },
    getTools() {
      return tools;
    },
  };
}

function createMockLogger(): Logger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

function createMockCache(): ResponseCache {
  const store = new Map<string, unknown>();
  return {
    get: vi.fn((key: string) => store.get(key)),
    set: vi.fn((key: string, value: unknown) => { store.set(key, value); }),
    has: vi.fn((key: string) => store.has(key)),
    clear: vi.fn(() => store.clear()),
  };
}

function createMockCodeWikiService(overrides?: Partial<CodeWikiService>): CodeWikiService {
  return {
    getDocumentation: vi.fn().mockResolvedValue({
      status: 'empty',
      documentation: { sections: [], rawText: '' },
    }),
    searchDocumentation: vi.fn().mockResolvedValue({ status: 'available', results: [] }),
    getArchitectureInfo: vi.fn().mockResolvedValue({ status: 'empty', architecture: null }),
    ...overrides,
  };
}

describe('searchInRepo tool handler', () => {
  let server: ReturnType<typeof createMockServer>;
  let logger: Logger;
  let cache: ResponseCache;
  let codewiki: CodeWikiService;

  beforeEach(() => {
    server = createMockServer();
    logger = createMockLogger();
    cache = createMockCache();
    codewiki = createMockCodeWikiService();
  });

  it('should register the search_in_repo tool on the server', () => {
    registerSearchInRepo(server as any, { codewiki, cache, logger });

    const tools = server.getTools();
    expect(tools['search_in_repo']).toBeDefined();
    expect(tools['search_in_repo'].description).toContain('Search');
  });

  describe('validation', () => {
    it('should return error for invalid repoUrl', async () => {
      registerSearchInRepo(server as any, { codewiki, cache, logger });
      const handler = server.getHandler('search_in_repo')!;

      const result = await handler({ repoUrl: 'not-a-url', query: 'test' });

      expect(result.isError).toBe(true);
      const payload = JSON.parse(result.content[0].text);
      expect(payload.error).toBe('Validation Error');
      expect(payload.tool).toBe('search_in_repo');
    });

    it('should return error for non-GitHub URL', async () => {
      registerSearchInRepo(server as any, { codewiki, cache, logger });
      const handler = server.getHandler('search_in_repo')!;

      const result = await handler({ repoUrl: 'https://gitlab.com/owner/repo', query: 'test' });

      expect(result.isError).toBe(true);
      const payload = JSON.parse(result.content[0].text);
      expect(payload.error).toBe('Validation Error');
    });

    it('should return error for empty query', async () => {
      registerSearchInRepo(server as any, { codewiki, cache, logger });
      const handler = server.getHandler('search_in_repo')!;

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', query: '' });

      expect(result.isError).toBe(true);
      const payload = JSON.parse(result.content[0].text);
      expect(payload.error).toBe('Validation Error');
      expect(payload.details).toBeDefined();
    });

    it('should return error for query exceeding 500 characters', async () => {
      registerSearchInRepo(server as any, { codewiki, cache, logger });
      const handler = server.getHandler('search_in_repo')!;

      const longQuery = 'a'.repeat(501);
      const result = await handler({ repoUrl: 'https://github.com/owner/repo', query: longQuery });

      expect(result.isError).toBe(true);
      const payload = JSON.parse(result.content[0].text);
      expect(payload.error).toBe('Validation Error');
    });
  });

  describe('successful search', () => {
    it('should return search results from CodeWikiService', async () => {
      const searchResults: WikiSearchResult[] = [
        { title: 'Auth Module', snippet: 'Handles authentication', url: 'https://codewiki.dev/docs/owner/repo#auth', relevance: 0.9 },
        { title: 'Login Flow', snippet: 'Login process description', url: 'https://codewiki.dev/docs/owner/repo#login', relevance: 0.7 },
      ];

      codewiki = createMockCodeWikiService({
        searchDocumentation: vi.fn().mockResolvedValue({ status: 'available', results: searchResults }),
      });

      registerSearchInRepo(server as any, { codewiki, cache, logger });
      const handler = server.getHandler('search_in_repo')!;

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', query: 'authentication' });

      expect(result.isError).toBeUndefined();
      const payload = JSON.parse(result.content[0].text);
      expect(payload.results).toHaveLength(2);
      expect(payload.totalMatches).toBe(2);
      expect(payload.results[0].filePath).toBe('https://codewiki.dev/docs/owner/repo#auth');
      expect(payload.results[0].snippet).toBe('Handles authentication');
      expect(payload.results[0].explanation).toBe('Auth Module');
    });

    it('should return empty results when no matches found', async () => {
      codewiki = createMockCodeWikiService({
        searchDocumentation: vi.fn().mockResolvedValue({ status: 'available', results: [] }),
      });

      registerSearchInRepo(server as any, { codewiki, cache, logger });
      const handler = server.getHandler('search_in_repo')!;

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', query: 'nonexistent' });

      expect(result.isError).toBeUndefined();
      const payload = JSON.parse(result.content[0].text);
      expect(payload.results).toEqual([]);
      expect(payload.totalMatches).toBe(0);
    });

    it('should limit results to 20', async () => {
      const searchResults: WikiSearchResult[] = Array.from({ length: 25 }, (_, i) => ({
        title: `Result ${i}`,
        snippet: `Snippet ${i}`,
        url: `https://codewiki.dev/docs/owner/repo#result-${i}`,
        relevance: 1 - i * 0.01,
      }));

      codewiki = createMockCodeWikiService({
        searchDocumentation: vi.fn().mockResolvedValue({ status: 'available', results: searchResults }),
      });

      registerSearchInRepo(server as any, { codewiki, cache, logger });
      const handler = server.getHandler('search_in_repo')!;

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', query: 'test' });

      const payload = JSON.parse(result.content[0].text);
      expect(payload.results).toHaveLength(20);
      expect(payload.totalMatches).toBe(25);
    });

    it('should truncate snippets to 500 characters', async () => {
      const longSnippet = 'A'.repeat(600);
      const searchResults: WikiSearchResult[] = [
        { title: 'Long Result', snippet: longSnippet, url: 'https://codewiki.dev/docs/owner/repo#long', relevance: 0.9 },
      ];

      codewiki = createMockCodeWikiService({
        searchDocumentation: vi.fn().mockResolvedValue({ status: 'available', results: searchResults }),
      });

      registerSearchInRepo(server as any, { codewiki, cache, logger });
      const handler = server.getHandler('search_in_repo')!;

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', query: 'long' });

      const payload = JSON.parse(result.content[0].text);
      expect(payload.results[0].snippet.length).toBeLessThanOrEqual(500);
    });
  });

  describe('caching', () => {
    it('should cache successful results', async () => {
      const searchResults: WikiSearchResult[] = [
        { title: 'Result', snippet: 'Content', url: 'https://codewiki.dev/docs/owner/repo#r', relevance: 0.8 },
      ];

      codewiki = createMockCodeWikiService({
        searchDocumentation: vi.fn().mockResolvedValue({ status: 'available', results: searchResults }),
      });

      registerSearchInRepo(server as any, { codewiki, cache, logger });
      const handler = server.getHandler('search_in_repo')!;

      await handler({ repoUrl: 'https://github.com/owner/repo', query: 'test' });

      expect(cache.set).toHaveBeenCalled();
    });

    it('should return cached result on cache hit', async () => {
      const cachedResponse = { results: [{ filePath: '/cached', snippet: 'cached', explanation: 'cached' }], totalMatches: 1 };

      // Pre-populate cache
      const cacheStore = new Map<string, unknown>();
      cacheStore.set('search_in_repo:{"query":"test","repoUrl":"https://github.com/owner/repo"}', cachedResponse);

      cache = {
        get: vi.fn((key: string) => cacheStore.get(key)),
        set: vi.fn(),
        has: vi.fn((key: string) => cacheStore.has(key)),
        clear: vi.fn(),
      };

      registerSearchInRepo(server as any, { codewiki, cache, logger });
      const handler = server.getHandler('search_in_repo')!;

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', query: 'test' });

      const payload = JSON.parse(result.content[0].text);
      expect(payload.results[0].filePath).toBe('/cached');
      expect(codewiki.searchDocumentation).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('should return error response when service throws', async () => {
      codewiki = createMockCodeWikiService({
        searchDocumentation: vi.fn().mockRejectedValue(new Error('Network error')),
      });

      registerSearchInRepo(server as any, { codewiki, cache, logger });
      const handler = server.getHandler('search_in_repo')!;

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', query: 'test' });

      expect(result.isError).toBe(true);
      const payload = JSON.parse(result.content[0].text);
      expect(payload.error).toBe('Service Error');
      expect(payload.tool).toBe('search_in_repo');
      // Should not expose internal error details
      expect(payload.message).not.toContain('Network error');
    });

    it('should not cache failed results', async () => {
      codewiki = createMockCodeWikiService({
        searchDocumentation: vi.fn().mockRejectedValue(new Error('Service unavailable')),
      });

      registerSearchInRepo(server as any, { codewiki, cache, logger });
      const handler = server.getHandler('search_in_repo')!;

      await handler({ repoUrl: 'https://github.com/owner/repo', query: 'test' });

      expect(cache.set).not.toHaveBeenCalled();
    });

    it('should log error when service throws', async () => {
      codewiki = createMockCodeWikiService({
        searchDocumentation: vi.fn().mockRejectedValue(new Error('Timeout')),
      });

      registerSearchInRepo(server as any, { codewiki, cache, logger });
      const handler = server.getHandler('search_in_repo')!;

      await handler({ repoUrl: 'https://github.com/owner/repo', query: 'test' });

      expect(logger.error).toHaveBeenCalled();
    });
  });
});

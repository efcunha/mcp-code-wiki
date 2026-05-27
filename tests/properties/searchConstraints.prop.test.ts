import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { registerSearchInRepo } from '../../src/tools/searchInRepo.js';
import { registerAnalyzeRepo } from '../../src/tools/analyzeRepo.js';
import { registerAskRepo } from '../../src/tools/askRepo.js';
import { registerSummarizeArchitecture } from '../../src/tools/summarizeArchitecture.js';
import type { CodeWikiService } from '../../src/services/codewiki.js';
import type { GitHubService } from '../../src/services/github.js';
import type { StackDetector } from '../../src/services/stackDetector.js';
import type { ResponseCache } from '../../src/utils/cache.js';
import type { Logger } from '../../src/utils/logger.js';
import type { WikiSearchResult } from '../../src/types/index.js';

// --- Mock Factories ---

function createMockServer() {
  const tools: Record<string, { description: string; schema: unknown; handler: Function }> = {};
  return {
    tool(name: string, description: string, schema: unknown, handler: Function) {
      tools[name] = { description, schema, handler };
    },
    getHandler(name: string) {
      return tools[name]?.handler;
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
  return {
    get: vi.fn(() => undefined),
    set: vi.fn(),
    has: vi.fn(() => false),
    clear: vi.fn(),
  };
}

function createMockGitHubService(): GitHubService {
  return {
    getRepoMetadata: vi.fn().mockResolvedValue({
      owner: 'owner',
      repo: 'repo',
      description: 'A test repo',
      defaultBranch: 'main',
      languages: { TypeScript: 100 },
    }),
    getDirectoryTree: vi.fn().mockResolvedValue([]),
    getFileContent: vi.fn().mockResolvedValue(''),
    getDependencyFiles: vi.fn().mockResolvedValue([]),
  } as unknown as GitHubService;
}

function createMockStackDetector(): StackDetector {
  return {
    detect: vi.fn().mockReturnValue({ frameworks: [], languages: [], warnings: [] }),
  } as unknown as StackDetector;
}

// --- Property 13: Search results respect size constraints ---

/**
 * Feature: codewiki-mcp, Property 13: Search results respect size constraints
 *
 * **Validates: Requirements 5.1**
 *
 * For any search_in_repo execution, the response SHALL contain at most 20 results,
 * and each snippet SHALL be at most 500 characters in length.
 */
describe('Feature: codewiki-mcp, Property 13: Search results respect size constraints', () => {
  it('response contains at most 20 results and each snippet is at most 500 characters', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 50 }),
        fc.integer({ min: 0, max: 1000 }),
        async (resultCount, snippetLength) => {
          const server = createMockServer();
          const logger = createMockLogger();
          const cache = createMockCache();

          // Generate mock search results with the given count and snippet length
          const searchResults: WikiSearchResult[] = Array.from(
            { length: resultCount },
            (_, i) => ({
              title: `Result ${i}`,
              snippet: 'x'.repeat(snippetLength),
              url: `https://codewiki.dev/docs/owner/repo#result-${i}`,
              relevance: 1 - i * 0.01,
            })
          );

          const codewiki: CodeWikiService = {
            getDocumentation: vi.fn().mockResolvedValue({ sections: [], rawText: '' }),
            searchDocumentation: vi.fn().mockResolvedValue(searchResults),
            getArchitectureInfo: vi.fn().mockResolvedValue(null),
          };

          registerSearchInRepo(server as any, { codewiki, cache, logger });
          const handler = server.getHandler('search_in_repo')!;

          const result = await handler({
            repoUrl: 'https://github.com/owner/repo',
            query: 'test',
          });

          // Parse the response
          const payload = JSON.parse(result.content[0].text);

          // Property: at most 20 results
          expect(payload.results.length).toBeLessThanOrEqual(20);

          // Property: each snippet is at most 500 characters
          for (const searchResult of payload.results) {
            expect(searchResult.snippet.length).toBeLessThanOrEqual(500);
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});

// --- Property 14: Error responses never expose internal details ---

/**
 * Feature: codewiki-mcp, Property 14: Error responses never expose internal details
 *
 * **Validates: Requirements 8.3, 8.5, 12.6**
 *
 * For any error that occurs during tool execution (whether from validation, network failure,
 * or unexpected exception), the error response returned to the MCP client SHALL NOT contain
 * stack traces, file system paths, environment variable values, or internal implementation details.
 */
describe('Feature: codewiki-mcp, Property 14: Error responses never expose internal details', () => {
  /** Patterns that should never appear in error responses */
  const internalDetailPatterns = [
    /at\s+\S+\s+\(.*:\d+:\d+\)/,   // stack trace lines like "at Function (file.ts:10:5)"
    /^\s+at\s+/m,                    // indented "at" lines (stack traces)
    /[A-Z]:\\[^\s"]+/,               // Windows paths like D:\code-wiki\src\...
    /\/home\/[^\s"]+/,               // Linux home paths
    /\/usr\/[^\s"]+/,                // Linux system paths
    /C:\\[^\s"]+/,                   // Windows C: paths
    /node_modules\//,                // node_modules references
    /Error:\s+.*\n\s+at\s+/,        // Error with stack trace
  ];

  /** Generates error messages with internal details that should be sanitized */
  const errorWithInternals = fc.oneof(
    // Stack trace style errors
    fc.constant(
      new Error(
        'Connection failed\n    at Object.<anonymous> (d:\\code-wiki\\src\\services\\codewiki.ts:42:15)\n    at Module._compile (node:internal/modules/cjs/loader:1376:14)'
      )
    ),
    // File path in error message (Linux)
    fc.constant(
      new Error("ENOENT: no such file or directory, open '/home/user/projects/myapp/config.json'")
    ),
    // Windows path in error message
    fc.constant(
      new Error('Cannot read file C:\\Users\\dev\\projects\\myapp\\package.json')
    ),
    // Node internal error with stack
    fc.constant(
      new Error(
        'connect ECONNREFUSED 127.0.0.1:3000\n    at TCPConnectWrap.afterConnect [as oncomplete] (node:net:1595:16)'
      )
    ),
    // Generic errors with random messages (should still be sanitized)
    fc.string({ minLength: 1, maxLength: 100 }).map(
      (msg) => new Error(msg)
    )
  );

  function assertNoInternalDetails(responseText: string): void {
    for (const pattern of internalDetailPatterns) {
      expect(responseText).not.toMatch(pattern);
    }
  }

  it('search_in_repo error responses do not expose internal details', async () => {
    await fc.assert(
      fc.asyncProperty(errorWithInternals, async (error) => {
        const server = createMockServer();
        const logger = createMockLogger();
        const cache = createMockCache();

        const codewiki: CodeWikiService = {
          getDocumentation: vi.fn().mockRejectedValue(error),
          searchDocumentation: vi.fn().mockRejectedValue(error),
          getArchitectureInfo: vi.fn().mockRejectedValue(error),
        };

        registerSearchInRepo(server as any, { codewiki, cache, logger });
        const handler = server.getHandler('search_in_repo')!;

        const result = await handler({
          repoUrl: 'https://github.com/owner/repo',
          query: 'test',
        });

        expect(result.isError).toBe(true);
        assertNoInternalDetails(result.content[0].text);
      }),
      { numRuns: 100 }
    );
  });

  it('analyze_repo error responses do not expose internal details', async () => {
    await fc.assert(
      fc.asyncProperty(errorWithInternals, async (error) => {
        const server = createMockServer();
        const logger = createMockLogger();
        const cache = createMockCache();

        const codewiki: CodeWikiService = {
          getDocumentation: vi.fn().mockRejectedValue(error),
          searchDocumentation: vi.fn().mockRejectedValue(error),
          getArchitectureInfo: vi.fn().mockRejectedValue(error),
        };

        const github = createMockGitHubService();
        // Make GitHub service throw the error with internal details
        (github.getRepoMetadata as any).mockRejectedValue(error);
        (github.getDirectoryTree as any).mockRejectedValue(error);
        (github.getDependencyFiles as any).mockRejectedValue(error);

        const stackDetector = createMockStackDetector();

        registerAnalyzeRepo(server as any, {
          codewiki,
          github,
          cache,
          logger,
          stackDetector,
        });
        const handler = server.getHandler('analyze_repo')!;

        const result = await handler({
          repoUrl: 'https://github.com/owner/repo',
        });

        expect(result.isError).toBe(true);
        assertNoInternalDetails(result.content[0].text);
      }),
      { numRuns: 100 }
    );
  });

  it('ask_repo error responses do not expose internal details', async () => {
    await fc.assert(
      fc.asyncProperty(errorWithInternals, async (error) => {
        const server = createMockServer();
        const logger = createMockLogger();
        const cache = createMockCache();

        const codewiki: CodeWikiService = {
          getDocumentation: vi.fn().mockRejectedValue(error),
          searchDocumentation: vi.fn().mockRejectedValue(error),
          getArchitectureInfo: vi.fn().mockRejectedValue(error),
        };

        registerAskRepo(server as any, { codewiki, cache, logger });
        const handler = server.getHandler('ask_repo')!;

        const result = await handler({
          repoUrl: 'https://github.com/owner/repo',
          question: 'How does auth work?',
        });

        expect(result.isError).toBe(true);
        assertNoInternalDetails(result.content[0].text);
      }),
      { numRuns: 100 }
    );
  });

  it('summarize_architecture error responses do not expose internal details', async () => {
    await fc.assert(
      fc.asyncProperty(errorWithInternals, async (error) => {
        const server = createMockServer();
        const logger = createMockLogger();
        const cache = createMockCache();

        const codewiki: CodeWikiService = {
          getDocumentation: vi.fn().mockRejectedValue(error),
          searchDocumentation: vi.fn().mockRejectedValue(error),
          getArchitectureInfo: vi.fn().mockRejectedValue(error),
        };

        const github = createMockGitHubService();
        (github.getDependencyFiles as any).mockRejectedValue(error);

        const stackDetector = createMockStackDetector();

        registerSummarizeArchitecture(server as any, {
          codewiki,
          github,
          cache,
          logger,
          stackDetector,
        });
        const handler = server.getHandler('summarize_architecture')!;

        const result = await handler({
          repoUrl: 'https://github.com/owner/repo',
        });

        expect(result.isError).toBe(true);
        assertNoInternalDetails(result.content[0].text);
      }),
      { numRuns: 100 }
    );
  });
});

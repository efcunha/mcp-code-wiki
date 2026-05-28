import { describe, it, expect, vi, beforeEach } from 'vitest';
import { registerAskRepo } from '../../src/tools/askRepo.js';
import type { CodeWikiService } from '../../src/services/codewiki.js';
import type { GitHubService } from '../../src/services/github.js';
import type { ResponseCache } from '../../src/utils/cache.js';
import type { Logger } from '../../src/utils/logger.js';
import type { WikiSearchResult } from '../../src/types/index.js';

// Mock McpServer
function createMockServer() {
  const handlers = new Map<string, Function>();
  return {
    tool: vi.fn((name: string, _desc: string, _schema: unknown, handler: Function) => {
      handlers.set(name, handler);
    }),
    getHandler(name: string) {
      return handlers.get(name);
    },
  };
}

function createMockServices() {
  const codewiki: CodeWikiService = {
    getDocumentation: vi.fn(),
    searchDocumentation: vi.fn(),
    getArchitectureInfo: vi.fn(),
  };

  const github: GitHubService = {
    getRepoMetadata: vi.fn(),
    getDirectoryTree: vi.fn(),
    getFileContent: vi.fn(),
    getDependencyFiles: vi.fn(),
    searchCode: vi.fn().mockResolvedValue([]),
  };

  const cache: ResponseCache = {
    get: vi.fn().mockReturnValue(undefined),
    set: vi.fn(),
    has: vi.fn().mockReturnValue(false),
    clear: vi.fn(),
  };

  const logger: Logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };

  return { codewiki, github, cache, logger };
}

describe('ask_repo tool handler', () => {
  let mockServer: ReturnType<typeof createMockServer>;
  let services: ReturnType<typeof createMockServices>;
  let handler: Function;

  beforeEach(() => {
    mockServer = createMockServer();
    services = createMockServices();
    registerAskRepo(mockServer as any, services);
    handler = mockServer.getHandler('ask_repo')!;
  });

  it('should register the tool with correct name', () => {
    expect(mockServer.tool).toHaveBeenCalledWith(
      'ask_repo',
      expect.any(String),
      expect.any(Object),
      expect.any(Function)
    );
  });

  describe('validation errors', () => {
    it('should return error for invalid URL', async () => {
      const result = await handler({ repoUrl: 'not-a-url', question: 'How does auth work?' });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBe(true);
      expect(parsed.error).toBe('Validation Error');
      expect(parsed.tool).toBe('ask_repo');
    });

    it('should return error for non-GitHub URL', async () => {
      const result = await handler({ repoUrl: 'https://gitlab.com/owner/repo', question: 'test' });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBe(true);
      expect(parsed.error).toBe('Validation Error');
      expect(parsed.tool).toBe('ask_repo');
    });

    it('should return error for empty question', async () => {
      const result = await handler({ repoUrl: 'https://github.com/owner/repo', question: '' });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBe(true);
      expect(parsed.error).toBe('Validation Error');
      expect(parsed.tool).toBe('ask_repo');
      expect(parsed.details).toBeDefined();
    });

    it('should return error for question exceeding 1000 characters', async () => {
      const longQuestion = 'a'.repeat(1001);
      const result = await handler({ repoUrl: 'https://github.com/owner/repo', question: longQuestion });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBe(true);
      expect(parsed.error).toBe('Validation Error');
    });
  });

  describe('successful responses', () => {
    it('should return answer from search results', async () => {
      const searchResults: WikiSearchResult[] = [
        { title: 'Authentication', snippet: 'Uses JWT tokens for auth', url: 'https://codewiki.dev/docs/owner/repo#auth', relevance: 0.9 },
        { title: 'Login Flow', snippet: 'OAuth2 login flow', url: 'https://codewiki.dev/docs/owner/repo#login', relevance: 0.7 },
      ];

      vi.mocked(services.codewiki.searchDocumentation).mockResolvedValue({
        status: 'available',
        results: searchResults,
      });

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', question: 'How does auth work?' });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBeUndefined();
      expect(parsed.answer).toContain('Authentication');
      expect(parsed.answer).toContain('JWT tokens');
      expect(parsed.relevantFiles).toHaveLength(2);
      expect(parsed.explanation).toContain('2 relevant documentation section');
      expect(parsed.codeWikiStatus).toBe('available');
    });

    it('should fall back to GitHub code search when Code Wiki has no semantic hits', async () => {
      vi.mocked(services.codewiki.searchDocumentation).mockResolvedValue({
        status: 'available',
        results: [],
      });
      vi.mocked(services.github.searchCode).mockResolvedValue([
        {
          filePath: 'src/auth.ts',
          snippet: 'export function login() { return issueJwt(); }',
          explanation: 'Found in src/auth.ts',
        },
      ]);

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', question: 'What is the meaning of life?' });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBeUndefined();
      expect(parsed.answer).toContain('src/auth.ts');
      expect(parsed.relevantFiles).toEqual(['src/auth.ts']);
      expect(parsed.explanation).toContain('falls back to GitHub code search');
      expect(parsed.codeWikiStatus).toBe('available');
    });

    it('should explain when neither Code Wiki nor GitHub have results', async () => {
      vi.mocked(services.codewiki.searchDocumentation).mockResolvedValue({
        status: 'not_indexed',
        results: [],
      });
      vi.mocked(services.github.searchCode).mockResolvedValue([]);

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', question: 'What is the meaning of life?' });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBeUndefined();
      expect(parsed.answer).toContain('No repository context found');
      expect(parsed.explanation).toContain('not_indexed');
      expect(parsed.codeWikiStatus).toBe('not_indexed');
    });
  });

  describe('caching', () => {
    it('should return cached result on cache hit', async () => {
      const cachedResponse = {
        answer: 'Cached answer',
        relevantFiles: ['file1.ts'],
        explanation: 'From cache',
      };

      vi.mocked(services.cache.get).mockReturnValue(cachedResponse);

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', question: 'test question' });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed).toEqual(cachedResponse);
      expect(services.codewiki.searchDocumentation).not.toHaveBeenCalled();
    });

    it('should cache successful results', async () => {
      vi.mocked(services.codewiki.searchDocumentation).mockResolvedValue({
        status: 'available',
        results: [
          { title: 'Test', snippet: 'Test content', url: 'https://example.com', relevance: 0.8 },
        ],
      });

      await handler({ repoUrl: 'https://github.com/owner/repo', question: 'test' });

      expect(services.cache.set).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          answer: expect.any(String),
          relevantFiles: expect.any(Array),
          explanation: expect.any(String),
          codeWikiStatus: expect.any(String),
        })
      );
    });
  });

  describe('error handling', () => {
    it('should return service error when codewiki throws', async () => {
      vi.mocked(services.codewiki.searchDocumentation).mockRejectedValue(new Error('Network error'));

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', question: 'test' });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBe(true);
      expect(parsed.error).toBe('Service Error');
      expect(parsed.tool).toBe('ask_repo');
      expect(parsed.message).not.toContain('Network error');
    });

    it('should not expose internal error details', async () => {
      vi.mocked(services.codewiki.searchDocumentation).mockRejectedValue(
        new Error('ECONNREFUSED 127.0.0.1:3000')
      );

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', question: 'test' });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.message).not.toContain('ECONNREFUSED');
      expect(parsed.message).not.toContain('127.0.0.1');
    });

    it('should not cache failed results when codewiki throws', async () => {
      vi.mocked(services.codewiki.searchDocumentation).mockRejectedValue(new Error('Service unavailable'));

      await handler({ repoUrl: 'https://github.com/owner/repo', question: 'test' });

      expect(services.cache.set).not.toHaveBeenCalled();
    });
  });

  describe('MCP response format', () => {
    it('should return content array with type text', async () => {
      vi.mocked(services.codewiki.searchDocumentation).mockResolvedValue({
        status: 'available',
        results: [],
      });

      const result = await handler({ repoUrl: 'https://github.com/owner/repo', question: 'test' });

      expect(result.content).toBeInstanceOf(Array);
      expect(result.content[0].type).toBe('text');
      expect(typeof result.content[0].text).toBe('string');
      // Verify it's valid JSON
      expect(() => JSON.parse(result.content[0].text)).not.toThrow();
    });
  });
});

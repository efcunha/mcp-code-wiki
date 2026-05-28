import { describe, it, expect, vi, beforeEach } from 'vitest';
import { registerSummarizeArchitecture } from '../../src/tools/summarizeArchitecture.js';
import type { GitHubService } from '../../src/services/github.js';
import type { CodeWikiService } from '../../src/services/codewiki.js';
import type { StackDetector } from '../../src/services/stackDetector.js';
import type { ResponseCache } from '../../src/utils/cache.js';
import type { Logger } from '../../src/utils/logger.js';
import type { DependencyFile, WikiArchitecture } from '../../src/types/index.js';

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
  const github: GitHubService = {
    getRepoMetadata: vi.fn(),
    getDirectoryTree: vi.fn(),
    getFileContent: vi.fn(),
    getDependencyFiles: vi.fn(),
    searchCode: vi.fn(),
  };

  const codewiki: CodeWikiService = {
    getDocumentation: vi.fn(),
    searchDocumentation: vi.fn(),
    getArchitectureInfo: vi.fn(),
  };

  const stackDetector: StackDetector = {
    detect: vi.fn(),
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

  return { github, codewiki, stackDetector, cache, logger };
}

const VALID_REPO_URL = 'https://github.com/owner/repo';

const DEFAULT_DEPENDENCY_FILES: DependencyFile[] = [
  {
    filename: 'package.json',
    content: JSON.stringify({
      name: 'my-app',
      dependencies: { express: '^4.18.0', lodash: '^4.17.21' },
      devDependencies: { typescript: '^5.0.0' },
    }),
  },
];

const DEFAULT_ARCHITECTURE: WikiArchitecture = {
  overview: 'A microservices-based architecture with REST APIs',
  components: ['API Gateway', 'Auth Service', 'User Service'],
  interactions: ['Client sends request to API Gateway', 'API Gateway routes to services'],
};

describe('summarize_architecture tool handler', () => {
  let mockServer: ReturnType<typeof createMockServer>;
  let services: ReturnType<typeof createMockServices>;
  let handler: Function;

  beforeEach(() => {
    mockServer = createMockServer();
    services = createMockServices();
    registerSummarizeArchitecture(mockServer as any, services);
    handler = mockServer.getHandler('summarize_architecture')!;

    // Set up default mocks
    vi.mocked(services.github.getDependencyFiles).mockResolvedValue(DEFAULT_DEPENDENCY_FILES);
    vi.mocked(services.codewiki.getArchitectureInfo).mockResolvedValue({
      status: 'available',
      architecture: DEFAULT_ARCHITECTURE,
    });
  });

  it('should register the tool with correct name', () => {
    expect(mockServer.tool).toHaveBeenCalledWith(
      'summarize_architecture',
      expect.any(String),
      expect.any(Object),
      expect.any(Function)
    );
  });

  describe('validation errors', () => {
    it('should return error for invalid URL', async () => {
      const result = await handler({ repoUrl: 'not-a-url' });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBe(true);
      expect(parsed.error).toBe('Validation Error');
      expect(parsed.tool).toBe('summarize_architecture');
    });

    it('should return error for non-GitHub URL', async () => {
      const result = await handler({ repoUrl: 'https://gitlab.com/owner/repo' });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBe(true);
      expect(parsed.error).toBe('Validation Error');
      expect(parsed.tool).toBe('summarize_architecture');
    });

    it('should return error for URL with extra path segments', async () => {
      const result = await handler({ repoUrl: 'https://github.com/owner/repo/tree/main' });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBe(true);
      expect(parsed.error).toBe('Validation Error');
    });

    it('should include field-level details in validation error', async () => {
      const result = await handler({ repoUrl: 'invalid' });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.details).toBeDefined();
      expect(parsed.details.length).toBeGreaterThan(0);
      expect(parsed.details[0]).toHaveProperty('field');
      expect(parsed.details[0]).toHaveProperty('reason');
    });
  });

  describe('successful responses', () => {
    it('should return full architecture summary with Code Wiki data', async () => {
      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBeUndefined();
      expect(parsed.architectureOverview).toBe('A microservices-based architecture with REST APIs');
      expect(parsed.systemFlow).toContain('Client sends request to API Gateway');
      expect(parsed.services).toEqual(['API Gateway', 'Auth Service', 'User Service']);
      expect(parsed.codeWikiStatus).toBe('available');
      expect(parsed.codeWikiAvailable).toBe(true);
    });

    it('should extract external dependencies from package.json', async () => {
      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.externalDependencies).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'express', version: '4.18.0' }),
          expect.objectContaining({ name: 'lodash', version: '4.17.21' }),
        ])
      );
    });

    it('should extract internal modules from package.json name', async () => {
      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.internalModules).toContain('my-app');
    });

    it('should extract dependencies from requirements.txt', async () => {
      vi.mocked(services.github.getDependencyFiles).mockResolvedValue([
        {
          filename: 'requirements.txt',
          content: 'django==4.2.0\nflask>=2.0\nrequests\n# comment\n',
        },
      ]);

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.externalDependencies).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'django', version: '4.2.0' }),
          expect.objectContaining({ name: 'flask', version: '2.0' }),
          expect.objectContaining({ name: 'requests', version: 'latest' }),
        ])
      );
    });

    it('should extract module from go.mod', async () => {
      vi.mocked(services.github.getDependencyFiles).mockResolvedValue([
        {
          filename: 'go.mod',
          content: 'module github.com/owner/mymodule\n\ngo 1.21\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.0\n)\n',
        },
      ]);

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.internalModules).toContain('github.com/owner/mymodule');
      expect(parsed.externalDependencies).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'github.com/gin-gonic/gin', version: 'v1.9.0' }),
        ])
      );
    });

    it('should handle workspaces in package.json as internal modules', async () => {
      vi.mocked(services.github.getDependencyFiles).mockResolvedValue([
        {
          filename: 'package.json',
          content: JSON.stringify({
            name: 'monorepo',
            workspaces: ['packages/core', 'packages/ui'],
            dependencies: {},
          }),
        },
      ]);

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.internalModules).toContain('packages/core');
      expect(parsed.internalModules).toContain('packages/ui');
    });
  });

  describe('partial response when Code Wiki unavailable', () => {
    it('should return partial response when Code Wiki throws', async () => {
      vi.mocked(services.codewiki.getArchitectureInfo).mockRejectedValue(new Error('Service unavailable'));

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.codeWikiStatus).toBe('unreachable');
      expect(result.isError).toBeUndefined();
      expect(parsed.codeWikiAvailable).toBe(false);
      expect(parsed.externalDependencies).toBeDefined();
      expect(parsed.internalModules).toBeDefined();
      expect(parsed.architectureOverview).toBe('');
      expect(parsed.systemFlow).toBe('');
      expect(parsed.services).toEqual([]);
    });

    it('should return partial response when Code Wiki returns null', async () => {
      vi.mocked(services.codewiki.getArchitectureInfo).mockResolvedValue({
        status: 'empty',
        architecture: null,
      });

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.codeWikiStatus).toBe('empty');
      expect(parsed.codeWikiAvailable).toBe(true);
      expect(parsed.externalDependencies.length).toBeGreaterThan(0);
      expect(parsed.architectureOverview).toBe('');
    });

    it('should still include dependency data when Code Wiki unavailable', async () => {
      vi.mocked(services.codewiki.getArchitectureInfo).mockRejectedValue(new Error('timeout'));

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.externalDependencies).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'express' }),
        ])
      );
    });
  });

  describe('caching', () => {
    it('should return cached result on cache hit', async () => {
      const cachedResponse = {
        architectureOverview: 'Cached overview',
        systemFlow: 'Cached flow',
        externalDependencies: [{ name: 'cached-dep', version: '1.0.0' }],
        internalModules: ['cached-module'],
        services: ['cached-service'],
        codeWikiStatus: 'available',
        codeWikiAvailable: true,
      };

      vi.mocked(services.cache.get).mockReturnValue(cachedResponse);

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed).toEqual(cachedResponse);
      expect(services.github.getDependencyFiles).not.toHaveBeenCalled();
      expect(services.codewiki.getArchitectureInfo).not.toHaveBeenCalled();
    });

    it('should cache successful results', async () => {
      await handler({ repoUrl: VALID_REPO_URL });

      expect(services.cache.set).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          architectureOverview: expect.any(String),
          systemFlow: expect.any(String),
          externalDependencies: expect.any(Array),
          internalModules: expect.any(Array),
          services: expect.any(Array),
          codeWikiStatus: expect.any(String),
          codeWikiAvailable: expect.any(Boolean),
        })
      );
    });

    it('should not cache when GitHub service fails', async () => {
      vi.mocked(services.github.getDependencyFiles).mockRejectedValue(new Error('API error'));

      await handler({ repoUrl: VALID_REPO_URL });

      expect(services.cache.set).not.toHaveBeenCalled();
    });

    it('should cache partial response when Code Wiki fails but GitHub succeeds', async () => {
      vi.mocked(services.codewiki.getArchitectureInfo).mockRejectedValue(new Error('Service unavailable'));

      await handler({ repoUrl: VALID_REPO_URL });

      expect(services.cache.set).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          codeWikiStatus: 'unreachable',
          codeWikiAvailable: false,
          externalDependencies: expect.any(Array),
        })
      );
    });
  });

  describe('error handling', () => {
    it('should return service error when GitHub throws', async () => {
      vi.mocked(services.github.getDependencyFiles).mockRejectedValue(new Error('Rate limited'));

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBe(true);
      expect(parsed.error).toBe('Service Error');
      expect(parsed.tool).toBe('summarize_architecture');
    });

    it('should not expose internal error details', async () => {
      vi.mocked(services.github.getDependencyFiles).mockRejectedValue(
        new Error('ECONNREFUSED 127.0.0.1:443')
      );

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.message).not.toContain('ECONNREFUSED');
      expect(parsed.message).not.toContain('127.0.0.1');
    });
  });

  describe('MCP response format', () => {
    it('should return content array with type text', async () => {
      const result = await handler({ repoUrl: VALID_REPO_URL });

      expect(result.content).toBeInstanceOf(Array);
      expect(result.content[0].type).toBe('text');
      expect(typeof result.content[0].text).toBe('string');
      expect(() => JSON.parse(result.content[0].text)).not.toThrow();
    });

    it('should return isError true for validation failures', async () => {
      const result = await handler({ repoUrl: 'invalid' });

      expect(result.isError).toBe(true);
    });

    it('should not set isError for successful responses', async () => {
      const result = await handler({ repoUrl: VALID_REPO_URL });

      expect(result.isError).toBeUndefined();
    });
  });
});

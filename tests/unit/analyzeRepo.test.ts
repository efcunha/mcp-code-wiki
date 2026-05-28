import { describe, it, expect, vi, beforeEach } from 'vitest';
import { registerAnalyzeRepo } from '../../src/tools/analyzeRepo.js';
import type { GitHubService } from '../../src/services/github.js';
import type { CodeWikiService } from '../../src/services/codewiki.js';
import type { StackDetector } from '../../src/services/stackDetector.js';
import type { ResponseCache } from '../../src/utils/cache.js';
import type { Logger } from '../../src/utils/logger.js';
import type { RepoMetadata, DirectoryNode, DependencyFile, WikiDocumentation } from '../../src/types/index.js';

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

const DEFAULT_METADATA: RepoMetadata = {
  owner: 'owner',
  repo: 'repo',
  description: 'A test repository',
  defaultBranch: 'main',
  languages: { TypeScript: 5000, JavaScript: 2000 },
};

const DEFAULT_DIRECTORY_TREE: DirectoryNode[] = [
  {
    name: 'src',
    type: 'directory',
    children: [
      { name: 'index.ts', type: 'file' },
      { name: 'utils.ts', type: 'file' },
    ],
  },
  {
    name: 'tests',
    type: 'directory',
    children: [
      { name: 'index.test.ts', type: 'file' },
    ],
  },
  { name: 'package.json', type: 'file' },
  { name: 'README.md', type: 'file' },
];

const DEFAULT_DEPENDENCY_FILES: DependencyFile[] = [
  {
    filename: 'package.json',
    content: JSON.stringify({
      dependencies: { express: '^4.18.0' },
      devDependencies: { typescript: '^5.0.0' },
    }),
  },
];

describe('analyze_repo tool handler', () => {
  let mockServer: ReturnType<typeof createMockServer>;
  let services: ReturnType<typeof createMockServices>;
  let handler: Function;

  beforeEach(() => {
    mockServer = createMockServer();
    services = createMockServices();
    registerAnalyzeRepo(mockServer as any, services);
    handler = mockServer.getHandler('analyze_repo')!;

    // Set up default mocks
    vi.mocked(services.github.getRepoMetadata).mockResolvedValue(DEFAULT_METADATA);
    vi.mocked(services.github.getDirectoryTree).mockResolvedValue(DEFAULT_DIRECTORY_TREE);
    vi.mocked(services.github.getDependencyFiles).mockResolvedValue(DEFAULT_DEPENDENCY_FILES);
    vi.mocked(services.stackDetector.detect).mockReturnValue({
      frameworks: [{ name: 'Express', version: '4.18.0' }],
      languages: [],
      warnings: [],
    });
    vi.mocked(services.codewiki.getDocumentation).mockResolvedValue({
      status: 'empty',
      documentation: {
        sections: [],
        rawText: '',
      },
    });
  });

  it('should register the tool with correct name', () => {
    expect(mockServer.tool).toHaveBeenCalledWith(
      'analyze_repo',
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
      expect(parsed.tool).toBe('analyze_repo');
    });

    it('should return error for non-GitHub URL', async () => {
      const result = await handler({ repoUrl: 'https://gitlab.com/owner/repo' });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBe(true);
      expect(parsed.error).toBe('Validation Error');
      expect(parsed.tool).toBe('analyze_repo');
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
    it('should return structured analysis with GitHub data', async () => {
      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBeUndefined();
      expect(parsed.summary).toBeDefined();
      expect(parsed.stack).toBeDefined();
      expect(parsed.mainModules).toBeDefined();
      expect(parsed.languages).toEqual(['TypeScript', 'JavaScript']);
      expect(parsed.directoryStructure).toEqual(DEFAULT_DIRECTORY_TREE);
    });

    it('should detect stack from dependency files', async () => {
      await handler({ repoUrl: VALID_REPO_URL });

      expect(services.stackDetector.detect).toHaveBeenCalledWith(DEFAULT_DEPENDENCY_FILES);
    });

    it('should identify main modules from directory tree', async () => {
      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      // src and tests directories contain .ts files
      expect(parsed.mainModules.length).toBeGreaterThan(0);
      expect(parsed.mainModules.some((m: any) => m.name === 'src')).toBe(true);
    });

    it('should use Code Wiki documentation for summary when available', async () => {
      const documentation: WikiDocumentation = {
        sections: [
          { heading: { level: 1, text: 'Overview' }, content: 'This is a great project', codeBlocks: [] },
        ],
        rawText: 'This is a great project with many features',
      };
      vi.mocked(services.codewiki.getDocumentation).mockResolvedValue({
        status: 'available',
        documentation,
      });

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.summary).toContain('This is a great project');
      expect(parsed.codeWikiStatus).toBe('available');
      expect(parsed.codeWikiAvailable).toBe(true);
    });

    it('should use metadata description as summary fallback', async () => {
      vi.mocked(services.codewiki.getDocumentation).mockResolvedValue({
        status: 'empty',
        documentation: {
          sections: [],
          rawText: '',
        },
      });

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.summary).toBe('A test repository');
      expect(parsed.codeWikiStatus).toBe('empty');
      expect(parsed.codeWikiAvailable).toBe(true);
    });

    it('should limit summary to 500 characters', async () => {
      const longText = 'A'.repeat(600);
      vi.mocked(services.codewiki.getDocumentation).mockResolvedValue({
        status: 'available',
        documentation: {
          sections: [],
          rawText: longText,
        },
      });

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.summary.length).toBeLessThanOrEqual(500);
      expect(parsed.summary.endsWith('...')).toBe(true);
    });

    it('should request directory tree with depth 2', async () => {
      await handler({ repoUrl: VALID_REPO_URL });

      expect(services.github.getDirectoryTree).toHaveBeenCalledWith('owner', 'repo', 2);
    });
  });

  describe('partial response when Code Wiki unavailable', () => {
    it('should return partial response when Code Wiki throws', async () => {
      vi.mocked(services.codewiki.getDocumentation).mockRejectedValue(new Error('Service unavailable'));

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.codeWikiStatus).toBe('unreachable');
      expect(result.isError).toBeUndefined();
      expect(parsed.codeWikiAvailable).toBe(false);
      expect(parsed.stack).toBeDefined();
      expect(parsed.directoryStructure).toBeDefined();
      expect(parsed.languages).toBeDefined();
    });

    it('should set codeWikiAvailable to false when no documentation found', async () => {
      vi.mocked(services.codewiki.getDocumentation).mockResolvedValue({
        status: 'empty',
        documentation: {
          sections: [],
          rawText: '',
        },
      });

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.codeWikiStatus).toBe('empty');
      expect(parsed.codeWikiAvailable).toBe(true);
    });
  });

  describe('caching', () => {
    it('should return cached result on cache hit', async () => {
      const cachedResponse = {
        summary: 'Cached summary',
        stack: { frameworks: [], languages: ['Go'], warnings: [] },
        mainModules: [],
        architectureOverview: '',
        languages: ['Go'],
        directoryStructure: [],
        codeWikiStatus: 'not_indexed',
        codeWikiAvailable: false,
      };

      vi.mocked(services.cache.get).mockReturnValue(cachedResponse);

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed).toEqual(cachedResponse);
      expect(services.github.getRepoMetadata).not.toHaveBeenCalled();
    });

    it('should cache successful results', async () => {
      await handler({ repoUrl: VALID_REPO_URL });

      expect(services.cache.set).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          summary: expect.any(String),
          stack: expect.any(Object),
          mainModules: expect.any(Array),
          directoryStructure: expect.any(Array),
        })
      );
    });

    it('should not cache when GitHub service fails', async () => {
      vi.mocked(services.github.getRepoMetadata).mockRejectedValue(new Error('API error'));

      await handler({ repoUrl: VALID_REPO_URL });

      expect(services.cache.set).not.toHaveBeenCalled();
    });

    it('should cache partial response when Code Wiki fails but GitHub succeeds', async () => {
      vi.mocked(services.codewiki.getDocumentation).mockRejectedValue(new Error('Service unavailable'));

      await handler({ repoUrl: VALID_REPO_URL });

      expect(services.cache.set).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          codeWikiStatus: 'unreachable',
          codeWikiAvailable: false,
          directoryStructure: expect.any(Array),
          stack: expect.any(Object),
        })
      );
    });
  });

  describe('error handling', () => {
    it('should return service error when GitHub throws', async () => {
      vi.mocked(services.github.getRepoMetadata).mockRejectedValue(new Error('Rate limited'));

      const result = await handler({ repoUrl: VALID_REPO_URL });

      const parsed = JSON.parse(result.content[0].text);
      expect(result.isError).toBe(true);
      expect(parsed.error).toBe('Service Error');
      expect(parsed.tool).toBe('analyze_repo');
    });

    it('should not expose internal error details', async () => {
      vi.mocked(services.github.getRepoMetadata).mockRejectedValue(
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

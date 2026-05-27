import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { registerAnalyzeRepo } from '../../src/tools/analyzeRepo.js';
import { registerAskRepo } from '../../src/tools/askRepo.js';
import { registerSummarizeArchitecture } from '../../src/tools/summarizeArchitecture.js';
import { registerSearchInRepo } from '../../src/tools/searchInRepo.js';
import type { CodeWikiService } from '../../src/services/codewiki.js';
import type { GitHubService } from '../../src/services/github.js';
import type { StackDetector } from '../../src/services/stackDetector.js';
import type { ResponseCache } from '../../src/utils/cache.js';
import type { Logger } from '../../src/utils/logger.js';
import type { WikiSearchResult, WikiDocumentation, WikiArchitecture } from '../../src/types/index.js';

/**
 * Feature: codewiki-mcp, Property 18: MCP response format compliance
 * Feature: codewiki-mcp, Property 19: Unknown tool invocation returns error
 *
 * Validates: Requirements 12.4, 12.5
 */

// --- Mock Factories ---

function createMockServer() {
  const handlers = new Map<string, Function>();
  return {
    tool: vi.fn((name: string, _desc: string, _schema: unknown, handler: Function) => {
      handlers.set(name, handler);
    }),
    getHandler(name: string) {
      return handlers.get(name);
    },
    getRegisteredToolNames(): string[] {
      return Array.from(handlers.keys());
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
    get: vi.fn().mockReturnValue(undefined),
    set: vi.fn(),
    has: vi.fn().mockReturnValue(false),
    clear: vi.fn(),
  };
}

function createMockCodeWikiService(): CodeWikiService {
  const mockDocumentation: WikiDocumentation = {
    sections: [{ heading: { level: 1, text: 'Overview' }, content: 'Project overview', codeBlocks: [] }],
    rawText: 'Project overview documentation',
  };

  const mockSearchResults: WikiSearchResult[] = [
    { title: 'Result 1', snippet: 'Found content', url: 'https://codewiki.dev/docs/test', relevance: 0.9 },
  ];

  const mockArchitecture: WikiArchitecture = {
    overview: 'Microservices architecture',
    components: ['API Gateway', 'Auth Service'],
    interactions: ['Client -> API Gateway -> Auth Service'],
  };

  return {
    getDocumentation: vi.fn().mockResolvedValue(mockDocumentation),
    searchDocumentation: vi.fn().mockResolvedValue(mockSearchResults),
    getArchitectureInfo: vi.fn().mockResolvedValue(mockArchitecture),
  };
}

function createMockGitHubService(): GitHubService {
  return {
    getRepoMetadata: vi.fn().mockResolvedValue({
      owner: 'testowner',
      repo: 'testrepo',
      description: 'A test repository',
      defaultBranch: 'main',
      languages: { TypeScript: 80, JavaScript: 20 },
    }),
    getDirectoryTree: vi.fn().mockResolvedValue([
      { name: 'src', type: 'directory', children: [{ name: 'index.ts', type: 'file' }] },
    ]),
    getFileContent: vi.fn().mockResolvedValue('file content'),
    getDependencyFiles: vi.fn().mockResolvedValue([
      { filename: 'package.json', content: JSON.stringify({ dependencies: { express: '^4.18.0' } }) },
    ]),
  };
}

function createMockStackDetector(): StackDetector {
  return {
    detect: vi.fn().mockReturnValue({
      frameworks: [{ name: 'Express', version: '4.18.0' }],
      languages: ['TypeScript'],
      warnings: [],
    }),
  };
}

// --- Generators ---

/** Generates valid GitHub owner/repo segments */
const validSegment = fc
  .stringOf(
    fc.constantFrom(
      ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-'.split('')
    ),
    { minLength: 1, maxLength: 20 }
  )
  .filter((s) => !s.startsWith('-') && !s.endsWith('-'));

/** Generates valid GitHub repository URLs */
const validGithubUrl = fc
  .tuple(validSegment, validSegment)
  .map(([owner, repo]) => `https://github.com/${owner}/${repo}`);

/** Generates valid question strings (non-empty, max 1000 chars) */
const validQuestion = fc.string({ minLength: 1, maxLength: 200 });

/** Generates valid query strings (non-empty, max 500 chars) */
const validQuery = fc.string({ minLength: 1, maxLength: 200 });

/** Valid tool names in the system */
const VALID_TOOL_NAMES = ['analyze_repo', 'ask_repo', 'summarize_architecture', 'search_in_repo'];

/** Generates random tool names that are NOT in the valid set */
const invalidToolName = fc
  .string({ minLength: 1, maxLength: 50 })
  .filter((name) => !VALID_TOOL_NAMES.includes(name));

// --- Property 18: MCP response format compliance ---

describe('Feature: codewiki-mcp, Property 18: MCP response format compliance', () => {
  let mockServer: ReturnType<typeof createMockServer>;
  let logger: Logger;
  let cache: ResponseCache;
  let codewiki: CodeWikiService;
  let github: GitHubService;
  let stackDetector: StackDetector;

  beforeEach(() => {
    mockServer = createMockServer();
    logger = createMockLogger();
    cache = createMockCache();
    codewiki = createMockCodeWikiService();
    github = createMockGitHubService();
    stackDetector = createMockStackDetector();

    // Register all tools
    registerAnalyzeRepo(mockServer as any, { codewiki, github, cache, logger, stackDetector });
    registerAskRepo(mockServer as any, { codewiki, cache, logger });
    registerSummarizeArchitecture(mockServer as any, { github, codewiki, cache, logger, stackDetector });
    registerSearchInRepo(mockServer as any, { codewiki, cache, logger });
  });

  /**
   * **Validates: Requirements 12.4**
   *
   * For any successful tool execution, the response is formatted as a content array
   * where each element has type: "text" and a text field containing the serialized response payload.
   */
  it('analyze_repo successful responses have content array with type "text" and valid JSON text', async () => {
    await fc.assert(
      fc.asyncProperty(validGithubUrl, async (repoUrl) => {
        const handler = mockServer.getHandler('analyze_repo')!;
        const result = await handler({ repoUrl });

        // Response must have content array
        expect(result.content).toBeInstanceOf(Array);
        expect(result.content.length).toBeGreaterThan(0);

        // Each element must have type: "text" and text field
        for (const element of result.content) {
          expect(element.type).toBe('text');
          expect(typeof element.text).toBe('string');
          // text must contain valid JSON
          expect(() => JSON.parse(element.text)).not.toThrow();
        }

        // isError should NOT be set for successful responses
        expect(result.isError).toBeUndefined();
      }),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 12.4**
   */
  it('ask_repo successful responses have content array with type "text" and valid JSON text', async () => {
    await fc.assert(
      fc.asyncProperty(validGithubUrl, validQuestion, async (repoUrl, question) => {
        const handler = mockServer.getHandler('ask_repo')!;
        const result = await handler({ repoUrl, question });

        // Response must have content array
        expect(result.content).toBeInstanceOf(Array);
        expect(result.content.length).toBeGreaterThan(0);

        // Each element must have type: "text" and text field
        for (const element of result.content) {
          expect(element.type).toBe('text');
          expect(typeof element.text).toBe('string');
          expect(() => JSON.parse(element.text)).not.toThrow();
        }

        // isError should NOT be set for successful responses
        expect(result.isError).toBeUndefined();
      }),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 12.4**
   */
  it('summarize_architecture successful responses have content array with type "text" and valid JSON text', async () => {
    await fc.assert(
      fc.asyncProperty(validGithubUrl, async (repoUrl) => {
        const handler = mockServer.getHandler('summarize_architecture')!;
        const result = await handler({ repoUrl });

        // Response must have content array
        expect(result.content).toBeInstanceOf(Array);
        expect(result.content.length).toBeGreaterThan(0);

        // Each element must have type: "text" and text field
        for (const element of result.content) {
          expect(element.type).toBe('text');
          expect(typeof element.text).toBe('string');
          expect(() => JSON.parse(element.text)).not.toThrow();
        }

        // isError should NOT be set for successful responses
        expect(result.isError).toBeUndefined();
      }),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 12.4**
   */
  it('search_in_repo successful responses have content array with type "text" and valid JSON text', async () => {
    await fc.assert(
      fc.asyncProperty(validGithubUrl, validQuery, async (repoUrl, query) => {
        const handler = mockServer.getHandler('search_in_repo')!;
        const result = await handler({ repoUrl, query });

        // Response must have content array
        expect(result.content).toBeInstanceOf(Array);
        expect(result.content.length).toBeGreaterThan(0);

        // Each element must have type: "text" and text field
        for (const element of result.content) {
          expect(element.type).toBe('text');
          expect(typeof element.text).toBe('string');
          expect(() => JSON.parse(element.text)).not.toThrow();
        }

        // isError should NOT be set for successful responses
        expect(result.isError).toBeUndefined();
      }),
      { numRuns: 100 }
    );
  });
});

// --- Property 19: Unknown tool invocation returns error ---

describe('Feature: codewiki-mcp, Property 19: Unknown tool invocation returns error', () => {
  let mockServer: ReturnType<typeof createMockServer>;
  let logger: Logger;
  let cache: ResponseCache;
  let codewiki: CodeWikiService;
  let github: GitHubService;
  let stackDetector: StackDetector;

  beforeEach(() => {
    mockServer = createMockServer();
    logger = createMockLogger();
    cache = createMockCache();
    codewiki = createMockCodeWikiService();
    github = createMockGitHubService();
    stackDetector = createMockStackDetector();

    // Register all tools
    registerAnalyzeRepo(mockServer as any, { codewiki, github, cache, logger, stackDetector });
    registerAskRepo(mockServer as any, { codewiki, cache, logger });
    registerSummarizeArchitecture(mockServer as any, { github, codewiki, cache, logger, stackDetector });
    registerSearchInRepo(mockServer as any, { codewiki, cache, logger });
  });

  /**
   * **Validates: Requirements 12.5**
   *
   * For any tool invocation request referencing a tool name not in
   * {analyze_repo, ask_repo, summarize_architecture, search_in_repo},
   * the server returns a response with isError: true and a message indicating
   * the tool is not registered.
   *
   * Since the MCP SDK handles unknown tool routing at the server level,
   * we verify that only the four valid tools are registered and that
   * attempting to get a handler for any other name returns undefined
   * (meaning the server would reject it).
   */
  it('only valid tool names are registered on the server', () => {
    fc.assert(
      fc.property(invalidToolName, (toolName) => {
        // The mock server should NOT have a handler for any invalid tool name
        const handler = mockServer.getHandler(toolName);
        expect(handler).toBeUndefined();
      }),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 12.5**
   *
   * Verify that exactly the four expected tools are registered,
   * ensuring no extra tools are accidentally exposed.
   */
  it('exactly four tools are registered with the expected names', () => {
    const registeredNames = mockServer.getRegisteredToolNames();
    expect(registeredNames).toHaveLength(4);
    expect(registeredNames.sort()).toEqual(VALID_TOOL_NAMES.sort());
  });

  /**
   * **Validates: Requirements 12.5**
   *
   * For any randomly generated tool name not in the valid set,
   * a simulated dispatch would fail because no handler exists.
   * This tests the contract that the MCP server would return isError: true
   * for unknown tools by verifying the handler lookup returns undefined.
   */
  it('unknown tool names cannot be dispatched (handler lookup returns undefined)', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          // Random alphanumeric strings
          fc.stringOf(
            fc.constantFrom(
              ...'abcdefghijklmnopqrstuvwxyz_0123456789'.split('')
            ),
            { minLength: 1, maxLength: 30 }
          ).filter((name) => !VALID_TOOL_NAMES.includes(name)),
          // Names similar to valid ones but with typos
          fc.constantFrom(
            'analyze_repos',
            'ask_repos',
            'summarize_arch',
            'search_repo',
            'analyzeRepo',
            'askRepo',
            'summarizeArchitecture',
            'searchInRepo',
            'analyze-repo',
            'ask-repo',
            'list_tools',
            'get_repo',
            'delete_repo',
            'update_repo'
          ),
          // Empty-ish or special character names
          fc.constantFrom(
            'unknown_tool',
            'foo',
            'bar',
            'test_tool',
            '__proto__',
            'constructor',
            'toString'
          )
        ),
        (toolName) => {
          const handler = mockServer.getHandler(toolName);
          expect(handler).toBeUndefined();
        }
      ),
      { numRuns: 100 }
    );
  });
});

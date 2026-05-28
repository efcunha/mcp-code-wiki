/**
 * search_in_repo tool handler.
 * Primary: GitHub Code Search API (supports private repos when token is set).
 * Fallback: CodeWiki documentation service (public repos only).
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { SearchInRepoInput } from '../validators.js';
import { generateCacheKey } from '../utils/cache.js';
import type { ResponseCache } from '../utils/cache.js';
import type { Logger } from '../utils/logger.js';
import type { CodeWikiService } from '../services/codewiki.js';
import type { GitHubService } from '../services/github.js';
import type { SearchInRepoResponse, SearchResult, ErrorPayload } from '../types/index.js';

/**
 * Maximum number of search results to return.
 */
const MAX_RESULTS = 20;

/**
 * Maximum length of each snippet in characters.
 */
const MAX_SNIPPET_LENGTH = 500;

/**
 * Services required by the search_in_repo tool handler.
 */
interface SearchInRepoServices {
  codewiki: CodeWikiService;
  github?: GitHubService;
  cache: ResponseCache;
  logger: Logger;
}

/**
 * Extracts owner and repo from a GitHub URL.
 * Returns null if the URL is not a valid GitHub repository URL.
 */
function extractOwnerRepo(repoUrl: string): { owner: string; repo: string } | null {
  try {
    const url = new URL(repoUrl);
    if (url.hostname !== 'github.com') return null;
    const parts = url.pathname.replace(/^\//, '').replace(/\.git$/, '').split('/');
    if (parts.length < 2 || !parts[0] || !parts[1]) return null;
    return { owner: parts[0], repo: parts[1] };
  } catch {
    return null;
  }
}

/**
 * Registers the search_in_repo tool on the MCP server.
 */
export function registerSearchInRepo(
  server: McpServer,
  services: SearchInRepoServices
): void {
  const { codewiki, github, cache, logger } = services;

  server.tool(
    'search_in_repo',
    'Search for specific terms within a repository to find relevant code files and documentation snippets',
    {
      repoUrl: z.string().url().describe('GitHub repository URL (https://github.com/owner/repo)'),
      query: z.string().min(1).max(500).describe('Search query (1-500 characters)'),
    },
    async (params) => {
      const startTime = Date.now();

      // Validate input with Zod schema
      const validation = SearchInRepoInput.safeParse(params);
      if (!validation.success) {
        const details = validation.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          reason: issue.message,
        }));

        const errorPayload: ErrorPayload = {
          error: 'Validation Error',
          message: 'Input validation failed',
          tool: 'search_in_repo',
          details,
        };

        logger.warn('search_in_repo validation failed', {
          tool: 'search_in_repo',
          details,
        });

        return {
          content: [{ type: 'text', text: JSON.stringify(errorPayload) }],
          isError: true,
        };
      }

      const { repoUrl, query } = validation.data;

      // Check cache for existing result
      const cacheKey = generateCacheKey('search_in_repo', { repoUrl, query });
      const cachedResult = cache.get<SearchInRepoResponse>(cacheKey);

      if (cachedResult) {
        logger.debug('search_in_repo cache hit', {
          tool: 'search_in_repo',
          repoUrl,
          durationMs: Date.now() - startTime,
        });

        return {
          content: [{ type: 'text', text: JSON.stringify(cachedResult) }],
        };
      }

      try {
        let results: SearchResult[] = [];
        let totalMatches = 0;
        let source = 'none';

        // --- Primary: GitHub Code Search API ---
        const parsed = extractOwnerRepo(repoUrl);
        if (github && parsed) {
          const githubResults = await github.searchCode(parsed.owner, parsed.repo, query);
          if (githubResults.length > 0) {
            totalMatches = githubResults.length;
            results = githubResults.slice(0, MAX_RESULTS).map((r) => ({
              filePath: r.filePath,
              snippet: r.snippet.length > MAX_SNIPPET_LENGTH
                ? r.snippet.slice(0, MAX_SNIPPET_LENGTH)
                : r.snippet,
              explanation: r.explanation,
            }));
            source = 'github';
          }
        }

        // --- Fallback: CodeWiki (public repos only) ---
        if (results.length === 0) {
          const codewikiResponse = await codewiki.searchDocumentation(repoUrl, query);
          totalMatches = codewikiResponse.results.length;
          results = codewikiResponse.results.slice(0, MAX_RESULTS).map((result) => ({
            filePath: result.url,
            snippet: result.snippet.length > MAX_SNIPPET_LENGTH
              ? result.snippet.slice(0, MAX_SNIPPET_LENGTH)
              : result.snippet,
            explanation: result.title,
          }));
          if (results.length > 0) source = 'codewiki';
        }

        const response: SearchInRepoResponse = {
          results,
          totalMatches,
        };

        // Cache the successful result
        cache.set(cacheKey, response);

        const durationMs = Date.now() - startTime;
        logger.info('search_in_repo completed', {
          tool: 'search_in_repo',
          repoUrl,
          query,
          source,
          totalMatches: response.totalMatches,
          returnedResults: results.length,
          durationMs,
        });

        return {
          content: [{ type: 'text', text: JSON.stringify(response) }],
        };
      } catch (error) {
        const durationMs = Date.now() - startTime;
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';

        logger.error('search_in_repo failed', {
          tool: 'search_in_repo',
          repoUrl,
          query,
          error: errorMessage,
          errorType: error instanceof Error ? error.constructor.name : typeof error,
          durationMs,
        });

        const errorPayload: ErrorPayload = {
          error: 'Service Error',
          message: 'An error occurred while searching the repository',
          tool: 'search_in_repo',
        };

        return {
          content: [{ type: 'text', text: JSON.stringify(errorPayload) }],
          isError: true,
        };
      }
    }
  );
}

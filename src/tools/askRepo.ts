/**
 * ask_repo tool handler - Answers questions about a repository
 * based on its Code Wiki documentation.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CodeWikiService } from '../services/codewiki.js';
import type { GitHubService } from '../services/github.js';
import type { ResponseCache } from '../utils/cache.js';
import type { Logger } from '../utils/logger.js';
import type { AskRepoResponse, ErrorPayload } from '../types/index.js';
import { AskRepoInput } from '../validators.js';
import { generateCacheKey } from '../utils/cache.js';

interface AskRepoServices {
  codewiki: CodeWikiService;
  github?: GitHubService;
  cache: ResponseCache;
  logger: Logger;
}

function extractOwnerRepo(repoUrl: string): { owner: string; repo: string } | null {
  try {
    const url = new URL(repoUrl);
    if (url.hostname !== 'github.com') {
      return null;
    }

    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 2) {
      return null;
    }

    return { owner: parts[0], repo: parts[1] };
  } catch {
    return null;
  }
}

/**
 * Registers the ask_repo tool on the MCP server.
 */
export function registerAskRepo(
  server: McpServer,
  services: AskRepoServices
): void {
  const { codewiki, github, cache, logger } = services;

  server.tool(
    'ask_repo',
    'Ask a question about a GitHub repository and get an answer based on its documentation',
    {
      repoUrl: z.string().url().regex(/^https:\/\/github\.com\/[^/]+\/[^/]+$/, {
        message: 'URL must match format https://github.com/{owner}/{repo}',
      }),
      question: z.string().min(1).max(1000),
    },
    async (args) => {
      const startTime = Date.now();

      // Validate input
      const parseResult = AskRepoInput.safeParse(args);
      if (!parseResult.success) {
        const details = parseResult.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          reason: issue.message,
        }));

        const errorPayload: ErrorPayload = {
          error: 'Validation Error',
          message: 'Invalid input parameters',
          tool: 'ask_repo',
          details,
        };

        logger.warn('ask_repo validation failed', { details });

        return {
          content: [{ type: 'text', text: JSON.stringify(errorPayload) }],
          isError: true,
        };
      }

      const { repoUrl, question } = parseResult.data;

      // Check cache
      const cacheKey = generateCacheKey('ask_repo', { repoUrl, question });
      const cached = cache.get<AskRepoResponse>(cacheKey);
      if (cached) {
        logger.debug('ask_repo cache hit', { repoUrl, cacheKey });
        return {
          content: [{ type: 'text', text: JSON.stringify(cached) }],
        };
      }

      // Query CodeWikiService for documentation matching the question
      try {
        const searchResponse = await codewiki.searchDocumentation(repoUrl, question);
        const searchResults = searchResponse.results;

        const duration = Date.now() - startTime;
        logger.info('ask_repo executed', {
          repoUrl,
          question,
          duration,
          codeWikiStatus: searchResponse.status,
        });

        let response: AskRepoResponse;

        if (searchResults.length === 0) {
          const parsed = extractOwnerRepo(repoUrl);
          const githubResults = github && parsed
            ? await github.searchCode(parsed.owner, parsed.repo, question)
            : [];

          if (githubResults.length > 0) {
            const topResults = githubResults.slice(0, 5);

            response = {
              answer: topResults
                .map((result) => `${result.filePath}: ${result.snippet || result.explanation}`)
                .join('\n\n'),
              relevantFiles: topResults.map((result) => result.filePath),
              explanation: `Code Wiki returned status "${searchResponse.status}" with no semantic matches, so the answer falls back to GitHub code search results.`,
              codeWikiStatus: searchResponse.status,
            };
          } else {
            response = {
              answer: `No repository context found for the question: "${question}"`,
              relevantFiles: [],
              explanation: searchResponse.status === 'available'
                ? 'Code Wiki is available for this repository, but there were no semantic matches and GitHub code search also returned no relevant results.'
                : `Code Wiki status is "${searchResponse.status}" and GitHub code search did not return any relevant results.`,
              codeWikiStatus: searchResponse.status,
            };
          }
        } else {
          // Build answer from search results
          const topResults = searchResults.slice(0, 5);
          const answer = topResults
            .map((r) => `${r.title}: ${r.snippet}`)
            .join('\n\n');

          const relevantFiles = topResults
            .map((r) => r.url)
            .filter((url): url is string => !!url);

          const explanation = `Found ${searchResults.length} relevant documentation section(s) matching your question. The answer is derived from the top results in the Code Wiki documentation for this repository.`;

          response = {
            answer,
            relevantFiles,
            explanation,
            codeWikiStatus: searchResponse.status,
          };
        }

        // Cache the result
        cache.set(cacheKey, response);

        return {
          content: [{ type: 'text', text: JSON.stringify(response) }],
        };
      } catch (error) {
        const duration = Date.now() - startTime;
        logger.error('ask_repo failed', {
          repoUrl,
          question,
          duration,
          errorType: error instanceof Error ? error.constructor.name : 'Unknown',
        });

        const errorPayload: ErrorPayload = {
          error: 'Service Error',
          message: 'An error occurred while querying documentation. The external service may be unavailable.',
          tool: 'ask_repo',
        };

        return {
          content: [{ type: 'text', text: JSON.stringify(errorPayload) }],
          isError: true,
        };
      }
    }
  );
}

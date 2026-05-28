/**
 * analyze_repo tool handler.
 * Orchestrates GitHub and Code Wiki services to produce a structured
 * repository analysis including stack, modules, and architecture overview.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { GitHubService } from '../services/github.js';
import type { CodeWikiService } from '../services/codewiki.js';
import type { StackDetector } from '../services/stackDetector.js';
import type { ResponseCache } from '../utils/cache.js';
import type { Logger } from '../utils/logger.js';
import type {
  AnalyzeRepoResponse,
  ErrorPayload,
  ModuleInfo,
  DirectoryNode,
} from '../types/index.js';
import { AnalyzeRepoInput } from '../validators.js';
import { generateCacheKey } from '../utils/cache.js';

const TOOL_NAME = 'analyze_repo';
const MAX_SUMMARY_LENGTH = 500;

interface Services {
  codewiki: CodeWikiService;
  github: GitHubService;
  cache: ResponseCache;
  logger: Logger;
  stackDetector: StackDetector;
}

/**
 * Extracts owner and repo from a GitHub URL.
 */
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
 * Truncates a string to the given max length, appending "..." if truncated.
 */
function truncateSummary(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return text.slice(0, maxLength - 3) + '...';
}

/**
 * Identifies main modules from the directory tree.
 * Main modules are top-level directories that contain source code files
 * or their own dependency configuration file.
 */
function identifyMainModules(directoryTree: DirectoryNode[]): ModuleInfo[] {
  const sourceExtensions = ['.ts', '.js', '.py', '.go', '.rs', '.java', '.tsx', '.jsx'];
  const configFiles = ['package.json', 'requirements.txt', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle'];

  const modules: ModuleInfo[] = [];

  for (const node of directoryTree) {
    if (node.type !== 'directory' || !node.children) {
      continue;
    }

    const hasSourceFiles = node.children.some(
      (child) =>
        child.type === 'file' &&
        sourceExtensions.some((ext) => child.name.endsWith(ext))
    );

    const hasConfigFile = node.children.some(
      (child) => child.type === 'file' && configFiles.includes(child.name)
    );

    if (hasSourceFiles || hasConfigFile) {
      modules.push({
        name: node.name,
        path: node.name,
        description: `Top-level module: ${node.name}`,
      });
    }
  }

  return modules;
}

/**
 * Registers the analyze_repo tool on the MCP server.
 */
export function registerAnalyzeRepo(server: McpServer, services: Services): void {
  const { codewiki, github, cache, logger, stackDetector } = services;

  server.tool(
    TOOL_NAME,
    'Analyze a GitHub repository to understand its structure, stack, and main modules',
    { repoUrl: z.string().url().regex(/^https:\/\/github\.com\/[^/]+\/[^/]+$/, {
        message: 'URL must match format https://github.com/{owner}/{repo}',
      }),
    },
    async (args) => {
      const startTime = Date.now();

      // Validate input
      const validation = AnalyzeRepoInput.safeParse(args);
      if (!validation.success) {
        const details = validation.error.issues.map((issue) => ({
          field: issue.path.join('.') || 'repoUrl',
          reason: issue.message,
        }));

        const errorPayload: ErrorPayload = {
          error: 'Validation Error',
          message: 'Invalid input parameters',
          tool: TOOL_NAME,
          details,
        };

        logger.warn('Validation failed for analyze_repo', { details });

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(errorPayload) }],
          isError: true,
        };
      }

      const { repoUrl } = validation.data;

      // Check cache
      const cacheKey = generateCacheKey(TOOL_NAME, { repoUrl });
      const cached = cache.get<AnalyzeRepoResponse>(cacheKey);
      if (cached) {
        logger.debug('Cache hit for analyze_repo', { repoUrl });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(cached) }],
        };
      }

      // Extract owner/repo
      const parsed = extractOwnerRepo(repoUrl);
      if (!parsed) {
        const errorPayload: ErrorPayload = {
          error: 'Validation Error',
          message: 'Unable to extract owner and repository from URL',
          tool: TOOL_NAME,
        };
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(errorPayload) }],
          isError: true,
        };
      }

      const { owner, repo } = parsed;

      try {
        // Fetch GitHub data
        const [metadata, directoryTree, dependencyFiles] = await Promise.all([
          github.getRepoMetadata(owner, repo),
          github.getDirectoryTree(owner, repo, 2),
          github.getDependencyFiles(owner, repo),
        ]);

        // Detect stack from dependency files
        const stack = stackDetector.detect(dependencyFiles);

        // Identify main modules from directory tree
        const mainModules = identifyMainModules(directoryTree);

        // Get languages from metadata
        const languages = Object.keys(metadata.languages);

        // Attempt to fetch Code Wiki documentation
        let architectureOverview = '';
        let codeWikiStatus: AnalyzeRepoResponse['codeWikiStatus'] = 'unreachable';
        let summary = '';

        try {
          const documentationResult = await codewiki.getDocumentation(repoUrl);
          codeWikiStatus = documentationResult.status;

          if (documentationResult.documentation.rawText && documentationResult.documentation.rawText.length > 0) {
            summary = truncateSummary(documentationResult.documentation.rawText, MAX_SUMMARY_LENGTH);
            // Extract architecture overview from documentation sections
            const archSection = documentationResult.documentation.sections.find(
              (s) =>
                s.heading.text.toLowerCase().includes('architecture') ||
                s.heading.text.toLowerCase().includes('overview')
            );
            architectureOverview = archSection?.content || '';
          }
        } catch {
          // Code Wiki unavailable - continue with partial response
          logger.warn('Code Wiki unavailable for analyze_repo', { repoUrl });
        }

        // Build summary from metadata if Code Wiki didn't provide one
        if (!summary) {
          summary = truncateSummary(
            metadata.description || `${owner}/${repo} repository`,
            MAX_SUMMARY_LENGTH
          );
        }

        const response: AnalyzeRepoResponse = {
          summary,
          stack,
          mainModules,
          architectureOverview,
          languages,
          directoryStructure: directoryTree,
          codeWikiStatus,
          codeWikiAvailable: codeWikiStatus === 'available' || codeWikiStatus === 'empty',
        };

        // Cache successful result
        cache.set(cacheKey, response);

        const duration = Date.now() - startTime;
        logger.info('analyze_repo completed', { repoUrl, duration });

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(response) }],
        };
      } catch (error) {
        const duration = Date.now() - startTime;
        logger.error('analyze_repo failed', {
          repoUrl,
          duration,
          errorType: error instanceof Error ? error.constructor.name : 'Unknown',
          errorMessage: error instanceof Error ? error.message : 'Unknown error',
        });

        const errorPayload: ErrorPayload = {
          error: 'Service Error',
          message: 'The repository could not be analyzed. The external service may be unavailable.',
          tool: TOOL_NAME,
        };

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(errorPayload) }],
          isError: true,
        };
      }
    }
  );
}

/**
 * summarize_architecture tool handler.
 * Orchestrates GitHubService and CodeWikiService to produce an architecture summary
 * including external dependencies, internal modules, services, and system flow.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SummarizeArchitectureInput } from '../validators.js';
import { generateCacheKey } from '../utils/cache.js';
import type { ResponseCache } from '../utils/cache.js';
import type { Logger } from '../utils/logger.js';
import type { GitHubService } from '../services/github.js';
import type { CodeWikiService } from '../services/codewiki.js';
import { extractOwnerRepo } from '../services/codewiki.js';
import type { StackDetector } from '../services/stackDetector.js';
import type {
  SummarizeArchitectureResponse,
  Dependency,
  DependencyFile,
} from '../types/index.js';

interface Services {
  github: GitHubService;
  codewiki: CodeWikiService;
  cache: ResponseCache;
  logger: Logger;
  stackDetector: StackDetector;
}

/**
 * Parses dependency files to extract external dependencies (name + version).
 */
function extractExternalDependencies(dependencyFiles: DependencyFile[]): Dependency[] {
  const dependencies: Dependency[] = [];

  for (const file of dependencyFiles) {
    try {
      if (file.filename === 'package.json') {
        const parsed = JSON.parse(file.content);
        const deps: Record<string, string> = parsed.dependencies ?? {};
        for (const [name, version] of Object.entries(deps)) {
          dependencies.push({ name, version: version.replace(/^[\^~>=<]*/, '') });
        }
      } else if (file.filename === 'requirements.txt') {
        const lines = file.content.split('\n');
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const match = trimmed.match(/^([a-zA-Z0-9_.-]+)\s*(?:[=~!><]+\s*(.+))?$/);
          if (match) {
            dependencies.push({ name: match[1], version: match[2]?.trim() || 'latest' });
          }
        }
      } else if (file.filename === 'go.mod') {
        const requireBlock = file.content.match(/require\s*\(([\s\S]*?)\)/);
        if (requireBlock) {
          const lines = requireBlock[1].split('\n');
          for (const line of lines) {
            const match = line.trim().match(/^(\S+)\s+(\S+)/);
            if (match) {
              dependencies.push({ name: match[1], version: match[2] });
            }
          }
        }
      } else if (file.filename === 'Cargo.toml') {
        const depsSection = file.content.match(/\[dependencies\]([\s\S]*?)(?:\[|$)/);
        if (depsSection) {
          const lines = depsSection[1].split('\n');
          for (const line of lines) {
            const match = line.trim().match(/^([a-zA-Z0-9_-]+)\s*=\s*"([^"]+)"/);
            if (match) {
              dependencies.push({ name: match[1], version: match[2] });
            }
          }
        }
      } else if (file.filename === 'pom.xml') {
        const depMatches = file.content.matchAll(
          /<dependency>\s*<groupId>([^<]+)<\/groupId>\s*<artifactId>([^<]+)<\/artifactId>(?:\s*<version>([^<]+)<\/version>)?/g
        );
        for (const match of depMatches) {
          dependencies.push({
            name: `${match[1]}:${match[2]}`,
            version: match[3] || 'managed',
          });
        }
      } else if (file.filename === 'build.gradle') {
        const depMatches = file.content.matchAll(
          /(?:implementation|api|compile)\s+['"]([^'"]+)['"]/g
        );
        for (const match of depMatches) {
          const parts = match[1].split(':');
          if (parts.length >= 2) {
            dependencies.push({
              name: `${parts[0]}:${parts[1]}`,
              version: parts[2] || 'latest',
            });
          }
        }
      }
    } catch {
      // Skip unparseable files
    }
  }

  return dependencies;
}

/**
 * Identifies internal modules from dependency files.
 * For package.json, uses workspaces. For others, infers from module structure.
 */
function extractInternalModules(dependencyFiles: DependencyFile[]): string[] {
  const modules: string[] = [];

  for (const file of dependencyFiles) {
    try {
      if (file.filename === 'package.json') {
        const parsed = JSON.parse(file.content);
        // Workspaces indicate internal modules
        if (parsed.workspaces) {
          const workspaces = Array.isArray(parsed.workspaces)
            ? parsed.workspaces
            : parsed.workspaces.packages ?? [];
          modules.push(...workspaces);
        }
        // Main entry point as a module indicator
        if (parsed.name) {
          modules.push(parsed.name);
        }
      } else if (file.filename === 'go.mod') {
        const moduleMatch = file.content.match(/^module\s+(\S+)/m);
        if (moduleMatch) {
          modules.push(moduleMatch[1]);
        }
      } else if (file.filename === 'Cargo.toml') {
        const nameMatch = file.content.match(/^\s*name\s*=\s*"([^"]+)"/m);
        if (nameMatch) {
          modules.push(nameMatch[1]);
        }
      } else if (file.filename === 'pom.xml') {
        const artifactMatch = file.content.match(/<artifactId>([^<]+)<\/artifactId>/);
        if (artifactMatch) {
          modules.push(artifactMatch[1]);
        }
      }
    } catch {
      // Skip unparseable files
    }
  }

  return modules;
}

/**
 * Registers the summarize_architecture tool on the MCP server.
 */
export function registerSummarizeArchitecture(server: McpServer, services: Services): void {
  const { github, codewiki, cache, logger, stackDetector } = services;

  server.tool(
    'summarize_architecture',
    'Summarizes the architecture of a GitHub repository including system design, dependencies, modules, and services',
    { repoUrl: z.string().url().regex(/^https:\/\/github\.com\/[^/]+\/[^/]+$/, {
      message: 'URL must match format https://github.com/{owner}/{repo}',
    }) },
    async (args) => {
      const startTime = Date.now();

      // Validate input
      const parseResult = SummarizeArchitectureInput.safeParse(args);
      if (!parseResult.success) {
        const details = parseResult.error.issues.map((issue) => ({
          field: issue.path.join('.') || 'repoUrl',
          reason: issue.message,
        }));

        const errorPayload = {
          error: 'Validation Error',
          message: 'Input validation failed',
          tool: 'summarize_architecture',
          details,
        };

        logger.warn('Validation failed for summarize_architecture', { details });

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(errorPayload) }],
          isError: true,
        };
      }

      const { repoUrl } = parseResult.data;

      // Check cache
      const cacheKey = generateCacheKey('summarize_architecture', { repoUrl });
      const cached = cache.get<SummarizeArchitectureResponse>(cacheKey);
      if (cached) {
        logger.debug('Cache hit for summarize_architecture', { repoUrl });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(cached) }],
        };
      }

      // Extract owner/repo from URL
      const ownerRepo = extractOwnerRepo(repoUrl);
      if (!ownerRepo) {
        const errorPayload = {
          error: 'Validation Error',
          message: 'Could not extract owner/repo from URL',
          tool: 'summarize_architecture',
        };
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(errorPayload) }],
          isError: true,
        };
      }

      const { owner, repo } = ownerRepo;

      try {
        // Fetch dependency files from GitHub
        const dependencyFiles = await github.getDependencyFiles(owner, repo);

        // Parse dependencies and modules
        const externalDependencies = extractExternalDependencies(dependencyFiles);
        const internalModules = extractInternalModules(dependencyFiles);

        // Attempt to get architecture info from Code Wiki
        let architectureOverview = '';
        let systemFlow = '';
        let services: string[] = [];
        let codeWikiStatus: SummarizeArchitectureResponse['codeWikiStatus'] = 'unreachable';

        try {
          const architectureResult = await codewiki.getArchitectureInfo(repoUrl);
          codeWikiStatus = architectureResult.status;

          if (architectureResult.architecture) {
            architectureOverview = architectureResult.architecture.overview;
            systemFlow = architectureResult.architecture.interactions.join('; ');
            services = architectureResult.architecture.components;
          }
        } catch (error) {
          // Code Wiki unavailable - return partial response
          logger.warn('Code Wiki unavailable for summarize_architecture', {
            repoUrl,
            error: error instanceof Error ? error.message : 'Unknown error',
          });
        }

        const response: SummarizeArchitectureResponse = {
          architectureOverview,
          systemFlow,
          externalDependencies,
          internalModules,
          services,
          codeWikiStatus,
          codeWikiAvailable: codeWikiStatus === 'available' || codeWikiStatus === 'empty',
        };

        // Cache the result
        cache.set(cacheKey, response);

        const duration = Date.now() - startTime;
        logger.info('summarize_architecture completed', {
          repoUrl,
          duration,
          codeWikiStatus,
          dependencyCount: externalDependencies.length,
          moduleCount: internalModules.length,
        });

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(response) }],
        };
      } catch (error) {
        const duration = Date.now() - startTime;
        logger.error('summarize_architecture failed', {
          repoUrl,
          duration,
          error: error instanceof Error ? error.message : 'Unknown error',
        });

        const errorPayload = {
          error: 'Service Error',
          message: 'Failed to summarize architecture. The external service may be unavailable.',
          tool: 'summarize_architecture',
        };

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(errorPayload) }],
          isError: true,
        };
      }
    }
  );
}

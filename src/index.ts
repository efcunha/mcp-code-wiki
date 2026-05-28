/**
 * codewiki-mcp server entry point.
 * Bootstraps configuration, services, tool registration, and transport.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { loadConfig } from './config.js';
import { createLogger } from './utils/logger.js';
import { createResponseCache } from './utils/cache.js';
import { createStackDetector } from './services/stackDetector.js';
import { createGitHubService } from './services/github.js';
import { createCodeWikiService } from './services/codewiki.js';
import { parserService } from './services/parser.js';
import { registerAnalyzeRepo } from './tools/analyzeRepo.js';
import { registerAskRepo } from './tools/askRepo.js';
import { registerSummarizeArchitecture } from './tools/summarizeArchitecture.js';
import { registerSearchInRepo } from './tools/searchInRepo.js';

async function main(): Promise<void> {
  // Load and validate environment configuration
  const config = loadConfig();

  // Instantiate shared services
  const logger = createLogger(config.logLevel);
  const cache = createResponseCache({ ttlSeconds: config.cacheTtl });
  const stackDetector = createStackDetector();
  const github = createGitHubService({
    requestTimeout: config.requestTimeout,
    maxRetries: config.maxRetries,
    serverVersion: config.serverVersion,
    token: config.githubToken,
  });
  const codewiki = createCodeWikiService({
    requestTimeout: config.requestTimeout,
    maxRetries: config.maxRetries,
    serverVersion: config.serverVersion,
  });

  // ParserService is a singleton, referenced here for completeness
  void parserService;

  // Create MCP server
  const server = new McpServer({
    name: 'codewiki-mcp',
    version: config.serverVersion,
  });

  // Register all four tools
  registerAnalyzeRepo(server, { codewiki, github, cache, logger, stackDetector });
  registerAskRepo(server, { codewiki, github, cache, logger });
  registerSummarizeArchitecture(server, { github, codewiki, cache, logger, stackDetector });
  registerSearchInRepo(server, { codewiki, github, cache, logger });

  // Create and connect stdio transport
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // Log structured startup message to stderr
  logger.info('Server started', {
    version: config.serverVersion,
    tools: 4,
    githubAuth: config.githubToken ? 'token configured' : 'no token (public repos only)',
  });

  // Handle graceful shutdown
  process.on('SIGINT', async () => {
    await server.close();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    await server.close();
    process.exit(0);
  });
}

main().catch((error) => {
  process.stderr.write(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      message: 'Server initialization failed',
      error: error instanceof Error ? error.message : String(error),
    }) + '\n'
  );
  process.exit(1);
});

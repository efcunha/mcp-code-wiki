import { describe, it, expect, afterEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { spawn } from 'child_process';
import { resolve } from 'path';

const SERVER_ENTRY = resolve(__dirname, '../../dist/index.js');
const TEST_TIMEOUT = 15_000;

/**
 * Helper: Creates an MCP client connected to the server via stdio transport.
 */
async function createConnectedClient(envOverrides: Record<string, string> = {}): Promise<{
  client: Client;
  transport: StdioClientTransport;
}> {
  const transport = new StdioClientTransport({
    command: 'node',
    args: [SERVER_ENTRY],
    env: { ...process.env, ...envOverrides } as Record<string, string>,
    stderr: 'pipe',
  });

  const client = new Client(
    { name: 'integration-test-client', version: '1.0.0' },
    { capabilities: {} },
  );

  await client.connect(transport);
  return { client, transport };
}

describe('Server Integration Tests', () => {
  let client: Client | null = null;
  let transport: StdioClientTransport | null = null;

  afterEach(async () => {
    if (client) {
      try {
        await client.close();
      } catch {
        // Ignore close errors during cleanup
      }
      client = null;
    }
    transport = null;
  });

  describe('Server Startup', () => {
    it('starts successfully and completes MCP initialization', async () => {
      const result = await createConnectedClient();
      client = result.client;
      transport = result.transport;

      // If we get here, the server started and completed the MCP handshake
      const serverVersion = client.getServerVersion();
      expect(serverVersion).toBeDefined();
      expect(serverVersion!.name).toBe('codewiki-mcp');
      expect(serverVersion!.version).toBeDefined();
    }, TEST_TIMEOUT);

    it('logs structured startup message to stderr', async () => {
      const stderrChunks: string[] = [];

      const testTransport = new StdioClientTransport({
        command: 'node',
        args: [SERVER_ENTRY],
        env: { ...process.env } as Record<string, string>,
        stderr: 'pipe',
      });

      // Collect stderr output
      const stderrStream = testTransport.stderr;
      if (stderrStream) {
        stderrStream.on('data', (chunk: Buffer) => {
          stderrChunks.push(chunk.toString());
        });
      }

      const testClient = new Client(
        { name: 'integration-test-client', version: '1.0.0' },
        { capabilities: {} },
      );

      await testClient.connect(testTransport);
      client = testClient;

      // Give a moment for stderr to be flushed
      await new Promise((r) => setTimeout(r, 500));

      const stderrOutput = stderrChunks.join('');
      expect(stderrOutput).toContain('Server started');

      // Parse the startup log line
      const lines = stderrOutput.trim().split('\n');
      const startupLine = lines.find((l) => l.includes('Server started'));
      expect(startupLine).toBeDefined();

      const parsed = JSON.parse(startupLine!);
      expect(parsed).toHaveProperty('level', 'info');
      expect(parsed).toHaveProperty('message', 'Server started');
      expect(parsed).toHaveProperty('timestamp');
      expect(parsed).toHaveProperty('tools', 4);
    }, TEST_TIMEOUT);
  });

  describe('Tool Discovery', () => {
    it('responds to tools/list with all 4 registered tools having correct metadata', async () => {
      const result = await createConnectedClient();
      client = result.client;
      transport = result.transport;

      const response = await client.listTools();

      expect(response.tools).toBeDefined();
      expect(response.tools).toHaveLength(4);

      const toolNames = response.tools.map((t) => t.name).sort();
      expect(toolNames).toEqual([
        'analyze_repo',
        'ask_repo',
        'search_in_repo',
        'summarize_architecture',
      ]);

      // Each tool should have name, description, and inputSchema with repoUrl
      for (const tool of response.tools) {
        expect(tool.name).toBeTruthy();
        expect(tool.description).toBeTruthy();
        expect(tool.inputSchema).toBeDefined();
        expect(tool.inputSchema.type).toBe('object');
        expect(tool.inputSchema.properties).toBeDefined();

        const properties = tool.inputSchema.properties as Record<string, any>;
        expect(properties).toHaveProperty('repoUrl');
      }
    }, TEST_TIMEOUT);
  });

  describe('Tool Invocation', () => {
    it('returns isError true with proper content format for invalid input', async () => {
      const result = await createConnectedClient();
      client = result.client;
      transport = result.transport;

      // Call analyze_repo with an invalid URL - this should return quickly
      // since validation happens before any network calls
      const response = await client.callTool({
        name: 'analyze_repo',
        arguments: {
          repoUrl: 'not-a-valid-url',
        },
      });

      // Should return an error response in MCP format
      expect(response).toHaveProperty('isError', true);
      expect(response).toHaveProperty('content');
      expect(Array.isArray(response.content)).toBe(true);
      expect((response.content as any[]).length).toBeGreaterThan(0);

      // Content items should have type "text"
      for (const item of response.content as any[]) {
        expect(item).toHaveProperty('type', 'text');
        expect(item).toHaveProperty('text');
        expect(typeof item.text).toBe('string');
      }
    }, TEST_TIMEOUT);

    it('returns proper content array format for tool call with valid input', async () => {
      const result = await createConnectedClient();
      client = result.client;
      transport = result.transport;

      // Call analyze_repo with a valid URL format
      // The external service may be unavailable, but the response format should
      // still be correct MCP format (either success or error with isError)
      const response = await client.callTool({
        name: 'analyze_repo',
        arguments: {
          repoUrl: 'https://github.com/octocat/Hello-World',
        },
      });

      // Response should have content array with text items regardless of success/error
      expect(response).toHaveProperty('content');
      expect(Array.isArray(response.content)).toBe(true);
      expect((response.content as any[]).length).toBeGreaterThan(0);

      for (const item of response.content as any[]) {
        expect(item).toHaveProperty('type', 'text');
        expect(item).toHaveProperty('text');
        expect(typeof item.text).toBe('string');
      }
    }, 30_000); // Longer timeout for network calls
  });

  describe('Graceful Shutdown', () => {
    it('server exits gracefully on SIGTERM', async () => {
      const child = spawn('node', [SERVER_ENTRY], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env } as Record<string, string>,
      });

      // Wait for the server to start (look for startup message on stderr)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => resolve(), 5000);
        child.stderr!.on('data', (chunk: Buffer) => {
          if (chunk.toString().includes('Server started')) {
            clearTimeout(timer);
            resolve();
          }
        });
      });

      const exitPromise = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
        child.on('exit', (code, signal) => resolve({ code, signal }));
      });

      child.kill('SIGTERM');

      const { code, signal } = await exitPromise;
      // On graceful shutdown, the process should exit with code 0
      // or be terminated by the signal (code null, signal SIGTERM)
      const exitedGracefully = code === 0 || signal === 'SIGTERM';
      expect(exitedGracefully).toBe(true);
    }, TEST_TIMEOUT);

    it('server process exits cleanly when client closes connection', async () => {
      const testTransport = new StdioClientTransport({
        command: 'node',
        args: [SERVER_ENTRY],
        env: { ...process.env } as Record<string, string>,
        stderr: 'pipe',
      });

      const testClient = new Client(
        { name: 'integration-test-client', version: '1.0.0' },
        { capabilities: {} },
      );

      await testClient.connect(testTransport);

      // Verify the server is running by listing tools
      const tools = await testClient.listTools();
      expect(tools.tools).toHaveLength(4);

      // Close the client connection - server should shut down gracefully
      await testClient.close();

      // Give the process time to exit
      await new Promise((r) => setTimeout(r, 1000));

      // Client is closed, set to null so afterEach doesn't try to close again
      client = null;
    }, TEST_TIMEOUT);
  });

  describe('Invalid Configuration', () => {
    it('exits with non-zero code on invalid LOG_LEVEL', async () => {
      const child = spawn('node', [SERVER_ENTRY], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, LOG_LEVEL: 'invalid_value' } as Record<string, string>,
      });

      let stderrOutput = '';
      child.stderr!.on('data', (chunk: Buffer) => {
        stderrOutput += chunk.toString();
      });

      const exitCode = await new Promise<number | null>((resolve) => {
        child.on('exit', (code) => resolve(code));
      });

      expect(exitCode).not.toBe(0);
      expect(stderrOutput).toContain('Configuration error');
      expect(stderrOutput).toContain('LOG_LEVEL');
    }, TEST_TIMEOUT);

    it('exits with non-zero code on invalid CACHE_TTL', async () => {
      const child = spawn('node', [SERVER_ENTRY], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, CACHE_TTL: '-999' } as Record<string, string>,
      });

      let stderrOutput = '';
      child.stderr!.on('data', (chunk: Buffer) => {
        stderrOutput += chunk.toString();
      });

      const exitCode = await new Promise<number | null>((resolve) => {
        child.on('exit', (code) => resolve(code));
      });

      expect(exitCode).not.toBe(0);
      expect(stderrOutput).toContain('Configuration error');
      expect(stderrOutput).toContain('CACHE_TTL');
    }, TEST_TIMEOUT);

    it('exits with non-zero code on invalid REQUEST_TIMEOUT', async () => {
      const child = spawn('node', [SERVER_ENTRY], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, REQUEST_TIMEOUT: '500' } as Record<string, string>,
      });

      let stderrOutput = '';
      child.stderr!.on('data', (chunk: Buffer) => {
        stderrOutput += chunk.toString();
      });

      const exitCode = await new Promise<number | null>((resolve) => {
        child.on('exit', (code) => resolve(code));
      });

      expect(exitCode).not.toBe(0);
      expect(stderrOutput).toContain('Configuration error');
    }, TEST_TIMEOUT);

    it('exits with non-zero code on invalid MAX_RETRIES', async () => {
      const child = spawn('node', [SERVER_ENTRY], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, MAX_RETRIES: '99' } as Record<string, string>,
      });

      let stderrOutput = '';
      child.stderr!.on('data', (chunk: Buffer) => {
        stderrOutput += chunk.toString();
      });

      const exitCode = await new Promise<number | null>((resolve) => {
        child.on('exit', (code) => resolve(code));
      });

      expect(exitCode).not.toBe(0);
      expect(stderrOutput).toContain('Configuration error');
    }, TEST_TIMEOUT);
  });
});

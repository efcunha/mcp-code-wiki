import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createGitHubService,
  fetchWithRetry,
  buildDirectoryTree,
  GitHubApiError,
  GitHubRetryExhaustedError,
} from '../../src/services/github.js';

describe('buildDirectoryTree', () => {
  it('should build a flat tree from single-level items', () => {
    const items = [
      { path: 'README.md', type: 'blob' as const },
      { path: 'src', type: 'tree' as const },
      { path: 'package.json', type: 'blob' as const },
    ];

    const result = buildDirectoryTree(items, 2);

    expect(result).toEqual([
      { name: 'README.md', type: 'file' },
      { name: 'src', type: 'directory', children: [] },
      { name: 'package.json', type: 'file' },
    ]);
  });

  it('should build nested tree up to depth 2', () => {
    const items = [
      { path: 'src', type: 'tree' as const },
      { path: 'src/index.ts', type: 'blob' as const },
      { path: 'src/utils', type: 'tree' as const },
      { path: 'src/utils/helper.ts', type: 'blob' as const },
      { path: 'README.md', type: 'blob' as const },
    ];

    const result = buildDirectoryTree(items, 2);

    expect(result).toEqual([
      {
        name: 'src',
        type: 'directory',
        children: [
          { name: 'index.ts', type: 'file' },
          { name: 'utils', type: 'directory', children: [] },
        ],
      },
      { name: 'README.md', type: 'file' },
    ]);
  });

  it('should limit depth and exclude deeper items', () => {
    const items = [
      { path: 'src', type: 'tree' as const },
      { path: 'src/services', type: 'tree' as const },
      { path: 'src/services/github.ts', type: 'blob' as const },
      { path: 'src/services/deep/nested.ts', type: 'blob' as const },
    ];

    // Depth 2 means max 2 path segments
    const result = buildDirectoryTree(items, 2);

    expect(result).toEqual([
      {
        name: 'src',
        type: 'directory',
        children: [
          { name: 'services', type: 'directory', children: [] },
        ],
      },
    ]);
  });

  it('should handle empty items array', () => {
    const result = buildDirectoryTree([], 2);
    expect(result).toEqual([]);
  });

  it('should handle depth of 1 (root level only)', () => {
    const items = [
      { path: 'README.md', type: 'blob' as const },
      { path: 'src', type: 'tree' as const },
      { path: 'src/index.ts', type: 'blob' as const },
    ];

    const result = buildDirectoryTree(items, 1);

    expect(result).toEqual([
      { name: 'README.md', type: 'file' },
      { name: 'src', type: 'directory', children: [] },
    ]);
  });
});

describe('fetchWithRetry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const retryConfig = {
    maxRetries: 3,
    baseDelay: 1000,
    multiplier: 2,
    maxDelay: 8000,
  };

  it('should return response on successful fetch', async () => {
    const mockResponse = new Response('ok', { status: 200 });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mockResponse);

    const result = await fetchWithRetry(
      'https://api.github.com/test',
      { headers: { 'User-Agent': 'test' } },
      retryConfig
    );

    expect(result.status).toBe(200);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('should throw GitHubApiError on 4xx without retrying', async () => {
    const mockResponse = new Response('not found', { status: 404, statusText: 'Not Found' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mockResponse);

    await expect(
      fetchWithRetry(
        'https://api.github.com/test',
        { headers: { 'User-Agent': 'test' } },
        retryConfig
      )
    ).rejects.toThrow(GitHubApiError);

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('should retry on 5xx and succeed on subsequent attempt', async () => {
    const failResponse = new Response('error', { status: 500, statusText: 'Internal Server Error' });
    const successResponse = new Response('ok', { status: 200 });

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(failResponse)
      .mockResolvedValueOnce(successResponse);

    const promise = fetchWithRetry(
      'https://api.github.com/test',
      { headers: { 'User-Agent': 'test' } },
      retryConfig
    );

    // Advance timers to handle the sleep(1000) after first failure
    await vi.advanceTimersByTimeAsync(1000);

    const result = await promise;
    expect(result.status).toBe(200);
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('should throw GitHubRetryExhaustedError after max retries on 5xx', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response('error', { status: 503, statusText: 'Service Unavailable' });
    });

    const promise = fetchWithRetry(
      'https://api.github.com/test',
      { headers: { 'User-Agent': 'test' } },
      retryConfig
    );

    // Attach a catch handler immediately to prevent unhandled rejection
    const resultPromise = promise.catch((e) => e);

    // Advance through all retry delays: 1s, 2s, 4s
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(4000);

    const error = await resultPromise;
    expect(error).toBeInstanceOf(GitHubRetryExhaustedError);
    expect((error as GitHubRetryExhaustedError).attempts).toBe(4);
    expect(globalThis.fetch).toHaveBeenCalledTimes(4); // initial + 3 retries
  });

  it('should retry on network errors (ECONNREFUSED)', async () => {
    const networkError = new Error('connect ECONNREFUSED');
    (networkError as NodeJS.ErrnoException).code = 'ECONNREFUSED';

    const successResponse = new Response('ok', { status: 200 });

    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(networkError)
      .mockResolvedValueOnce(successResponse);

    const promise = fetchWithRetry(
      'https://api.github.com/test',
      { headers: { 'User-Agent': 'test' } },
      retryConfig
    );

    await vi.advanceTimersByTimeAsync(1000);

    const result = await promise;
    expect(result.status).toBe(200);
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('should retry on AbortError (timeout)', async () => {
    const abortError = new Error('The operation was aborted');
    abortError.name = 'AbortError';

    const successResponse = new Response('ok', { status: 200 });

    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(abortError)
      .mockResolvedValueOnce(successResponse);

    const promise = fetchWithRetry(
      'https://api.github.com/test',
      { headers: { 'User-Agent': 'test' } },
      retryConfig
    );

    await vi.advanceTimersByTimeAsync(1000);

    const result = await promise;
    expect(result.status).toBe(200);
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('should not retry on non-retryable errors', async () => {
    const error = new Error('Some random error');

    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(error);

    await expect(
      fetchWithRetry(
        'https://api.github.com/test',
        { headers: { 'User-Agent': 'test' } },
        retryConfig
      )
    ).rejects.toThrow('Some random error');

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('should use exponential backoff delays', async () => {
    const failResponse = new Response('error', { status: 502, statusText: 'Bad Gateway' });
    const successResponse = new Response('ok', { status: 200 });

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(failResponse)  // attempt 0
      .mockResolvedValueOnce(failResponse)  // attempt 1
      .mockResolvedValueOnce(successResponse); // attempt 2

    const promise = fetchWithRetry(
      'https://api.github.com/test',
      { headers: { 'User-Agent': 'test' } },
      retryConfig
    );

    // First retry delay: 1000 * 2^0 = 1000ms
    await vi.advanceTimersByTimeAsync(1000);
    // Second retry delay: 1000 * 2^1 = 2000ms
    await vi.advanceTimersByTimeAsync(2000);

    const result = await promise;
    expect(result.status).toBe(200);
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
  });

  it('should cap delay at maxDelay', async () => {
    const failResponse = new Response('error', { status: 500, statusText: 'Internal Server Error' });
    const successResponse = new Response('ok', { status: 200 });

    const configWithLowMax = {
      maxRetries: 5,
      baseDelay: 4000,
      multiplier: 2,
      maxDelay: 8000,
    };

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(failResponse)  // attempt 0: delay = min(4000*1, 8000) = 4000
      .mockResolvedValueOnce(failResponse)  // attempt 1: delay = min(4000*2, 8000) = 8000
      .mockResolvedValueOnce(failResponse)  // attempt 2: delay = min(4000*4, 8000) = 8000 (capped)
      .mockResolvedValueOnce(successResponse);

    const promise = fetchWithRetry(
      'https://api.github.com/test',
      { headers: { 'User-Agent': 'test' } },
      configWithLowMax
    );

    await vi.advanceTimersByTimeAsync(4000);
    await vi.advanceTimersByTimeAsync(8000);
    await vi.advanceTimersByTimeAsync(8000);

    const result = await promise;
    expect(result.status).toBe(200);
    expect(globalThis.fetch).toHaveBeenCalledTimes(4);
  });
});

describe('createGitHubService', () => {
  const config = {
    requestTimeout: 30000,
    maxRetries: 3,
    serverVersion: '1.0.0',
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should create a service with all required methods', () => {
    const service = createGitHubService(config);

    expect(service.getRepoMetadata).toBeDefined();
    expect(service.getDirectoryTree).toBeDefined();
    expect(service.getFileContent).toBeDefined();
    expect(service.getDependencyFiles).toBeDefined();
  });

  it('should set correct User-Agent header', async () => {
    const service = createGitHubService(config);

    const mockResponse = new Response(
      JSON.stringify({ description: 'test', default_branch: 'main' }),
      { status: 200 }
    );
    const langResponse = new Response(
      JSON.stringify({ TypeScript: 1000 }),
      { status: 200 }
    );

    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(mockResponse)
      .mockResolvedValueOnce(langResponse);

    await service.getRepoMetadata('owner', 'repo');

    const firstCallOptions = fetchSpy.mock.calls[0][1] as RequestInit;
    const headers = firstCallOptions.headers as Record<string, string>;
    expect(headers['User-Agent']).toBe('codewiki-mcp/1.0.0');
  });

  it('getRepoMetadata should return structured metadata', async () => {
    const service = createGitHubService(config);

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ description: 'A test repo', default_branch: 'main' }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ TypeScript: 5000, JavaScript: 2000 }),
          { status: 200 }
        )
      );

    const result = await service.getRepoMetadata('testowner', 'testrepo');

    expect(result).toEqual({
      owner: 'testowner',
      repo: 'testrepo',
      description: 'A test repo',
      defaultBranch: 'main',
      languages: { TypeScript: 5000, JavaScript: 2000 },
    });
  });

  it('getRepoMetadata should handle null description', async () => {
    const service = createGitHubService(config);

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ description: null, default_branch: 'develop' }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({}), { status: 200 })
      );

    const result = await service.getRepoMetadata('owner', 'repo');

    expect(result.description).toBe('');
    expect(result.defaultBranch).toBe('develop');
  });

  it('getFileContent should decode base64 content', async () => {
    const service = createGitHubService(config);
    const content = 'Hello, World!';
    const base64Content = Buffer.from(content).toString('base64');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ content: base64Content, encoding: 'base64' }),
        { status: 200 }
      )
    );

    const result = await service.getFileContent('owner', 'repo', 'README.md');
    expect(result).toBe('Hello, World!');
  });

  it('getDependencyFiles should return found files and skip 404s', async () => {
    const service = createGitHubService(config);
    const packageJsonContent = '{"name": "test"}';
    const base64Content = Buffer.from(packageJsonContent).toString('base64');

    // package.json exists
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ content: base64Content, encoding: 'base64' }),
          { status: 200 }
        )
      )
      // requirements.txt - 404
      .mockResolvedValueOnce(new Response('not found', { status: 404, statusText: 'Not Found' }))
      // go.mod - 404
      .mockResolvedValueOnce(new Response('not found', { status: 404, statusText: 'Not Found' }))
      // Cargo.toml - 404
      .mockResolvedValueOnce(new Response('not found', { status: 404, statusText: 'Not Found' }))
      // pom.xml - 404
      .mockResolvedValueOnce(new Response('not found', { status: 404, statusText: 'Not Found' }))
      // build.gradle - 404
      .mockResolvedValueOnce(new Response('not found', { status: 404, statusText: 'Not Found' }));

    const result = await service.getDependencyFiles('owner', 'repo');

    expect(result).toHaveLength(1);
    expect(result[0].filename).toBe('package.json');
    expect(result[0].content).toBe(packageJsonContent);
  });
});

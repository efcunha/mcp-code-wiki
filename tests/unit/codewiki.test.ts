import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createCodeWikiService, extractOwnerRepo } from '../../src/services/codewiki.js';

describe('extractOwnerRepo', () => {
  it('should extract owner and repo from a valid GitHub URL', () => {
    const result = extractOwnerRepo('https://github.com/facebook/react');
    expect(result).toEqual({ owner: 'facebook', repo: 'react' });
  });

  it('should handle URLs with trailing slashes', () => {
    const result = extractOwnerRepo('https://github.com/owner/repo/');
    expect(result).toEqual({ owner: 'owner', repo: 'repo' });
  });

  it('should handle URLs with extra path segments', () => {
    const result = extractOwnerRepo('https://github.com/owner/repo/tree/main');
    expect(result).toEqual({ owner: 'owner', repo: 'repo' });
  });

  it('should return null for non-GitHub URLs', () => {
    const result = extractOwnerRepo('https://gitlab.com/owner/repo');
    expect(result).toBeNull();
  });

  it('should return null for URLs with only owner (no repo)', () => {
    const result = extractOwnerRepo('https://github.com/owner');
    expect(result).toBeNull();
  });

  it('should return null for invalid URLs', () => {
    const result = extractOwnerRepo('not-a-url');
    expect(result).toBeNull();
  });

  it('should return null for empty string', () => {
    const result = extractOwnerRepo('');
    expect(result).toBeNull();
  });
});

describe('createCodeWikiService', () => {
  const config = {
    requestTimeout: 30000,
    maxRetries: 3,
    serverVersion: '1.0.0',
  };

  beforeEach(() => {
    vi.stubEnv('CODEWIKI_BASE_URL', 'https://codewiki.dev');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('should create a service with all required methods', () => {
    const service = createCodeWikiService(config);

    expect(service.getDocumentation).toBeDefined();
    expect(service.searchDocumentation).toBeDefined();
    expect(service.getArchitectureInfo).toBeDefined();
  });

  describe('getDocumentation', () => {
    it('should return parsed documentation from Code Wiki', async () => {
      const service = createCodeWikiService(config);
      const html = `
        <html><body>
          <h1>Getting Started</h1>
          <p>This is the documentation for the project.</p>
          <h2>Installation</h2>
          <p>Run npm install to get started.</p>
        </body></html>
      `;

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(html, { status: 200 })
      );

      const result = await service.getDocumentation('https://github.com/owner/repo');

      expect(result.status).toBe('available');
      expect(result.documentation.sections.length).toBeGreaterThan(0);
      expect(result.documentation.rawText).toContain('Getting Started');
      expect(result.documentation.rawText).toContain('documentation');
    });

    it('should return empty documentation when fetch fails', async () => {
      const service = createCodeWikiService(config);

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response('Not Found', { status: 404, statusText: 'Not Found' })
      );

      const result = await service.getDocumentation('https://github.com/owner/repo');

      expect(result).toEqual({
        status: 'not_indexed',
        documentation: { sections: [], rawText: '' },
      });
    });

    it('should return empty documentation for invalid repo URL', async () => {
      const service = createCodeWikiService(config);

      const result = await service.getDocumentation('not-a-valid-url');

      expect(result).toEqual({
        status: 'not_indexed',
        documentation: { sections: [], rawText: '' },
      });
    });

    it('should return empty documentation when network error occurs', async () => {
      // Use zero retries to avoid timeout from retry delays
      const noRetryConfig = { ...config, maxRetries: 0 };
      const service = createCodeWikiService(noRetryConfig);

      const networkError = new Error('connect ECONNREFUSED');
      (networkError as NodeJS.ErrnoException).code = 'ECONNREFUSED';

      vi.spyOn(globalThis, 'fetch').mockRejectedValue(networkError);

      const result = await service.getDocumentation('https://github.com/owner/repo');

      expect(result).toEqual({
        status: 'unreachable',
        documentation: { sections: [], rawText: '' },
      });
    });

    it('should construct the correct URL for Code Wiki', async () => {
      const service = createCodeWikiService(config);

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response('<html><body><p>docs</p></body></html>', { status: 200 })
      );

      await service.getDocumentation('https://github.com/facebook/react');

      expect(fetchSpy.mock.calls[0][0]).toBe('https://codewiki.dev/docs/facebook/react');
    });

    it('should set correct User-Agent header', async () => {
      const service = createCodeWikiService(config);

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response('<html><body><p>docs</p></body></html>', { status: 200 })
      );

      await service.getDocumentation('https://github.com/owner/repo');

      const options = fetchSpy.mock.calls[0][1] as RequestInit;
      const headers = options.headers as Record<string, string>;
      expect(headers['User-Agent']).toBe('codewiki-mcp/1.0.0');
    });
  });

  describe('searchDocumentation', () => {
    it('should return search results from Code Wiki', async () => {
      const service = createCodeWikiService(config);
      const html = `
        <html><body>
          <h2>Authentication</h2>
          <p>The authentication module handles user login and token management.</p>
          <h2>Authorization</h2>
          <p>Authorization is handled via role-based access control.</p>
        </body></html>
      `;

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(html, { status: 200 })
      );

      const results = await service.searchDocumentation(
        'https://github.com/owner/repo',
        'authentication'
      );

      expect(results.status).toBe('available');
      expect(results.results.length).toBeGreaterThan(0);
      expect(results.results[0].title).toBeDefined();
      expect(results.results[0].snippet).toBeDefined();
      expect(results.results[0].url).toBeDefined();
      expect(results.results[0].relevance).toBeGreaterThanOrEqual(0);
      expect(results.results[0].relevance).toBeLessThanOrEqual(1);
    });

    it('should return empty array when fetch fails', async () => {
      const service = createCodeWikiService(config);

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response('Not Found', { status: 404, statusText: 'Not Found' })
      );

      const results = await service.searchDocumentation(
        'https://github.com/owner/repo',
        'test query'
      );

      expect(results).toEqual({ status: 'not_indexed', results: [] });
    });

    it('should return empty array for invalid repo URL', async () => {
      const service = createCodeWikiService(config);

      const results = await service.searchDocumentation('invalid-url', 'query');

      expect(results).toEqual({ status: 'not_indexed', results: [] });
    });

    it('should encode query parameter in URL', async () => {
      const service = createCodeWikiService(config);

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response('<html><body></body></html>', { status: 200 })
      );

      await service.searchDocumentation(
        'https://github.com/owner/repo',
        'hello world & special=chars'
      );

      const url = fetchSpy.mock.calls[0][0] as string;
      expect(url).toContain('q=hello%20world%20%26%20special%3Dchars');
    });

    it('should sort results by relevance descending', async () => {
      const service = createCodeWikiService(config);
      const html = `
        <html><body>
          <h2>Unrelated Topic</h2>
          <p>This section has nothing to do with the query.</p>
          <h2>Authentication Guide</h2>
          <p>Authentication is the process of verifying identity.</p>
        </body></html>
      `;

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(html, { status: 200 })
      );

      const results = await service.searchDocumentation(
        'https://github.com/owner/repo',
        'authentication'
      );

      if (results.results.length > 1) {
        for (let i = 0; i < results.results.length - 1; i++) {
          expect(results.results[i].relevance).toBeGreaterThanOrEqual(results.results[i + 1].relevance);
        }
      }
    });

    it('should truncate snippets to 500 characters', async () => {
      const service = createCodeWikiService(config);
      const longContent = 'A'.repeat(600);
      const html = `
        <html><body>
          <h2>Long Section</h2>
          <p>${longContent}</p>
        </body></html>
      `;

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(html, { status: 200 })
      );

      const results = await service.searchDocumentation(
        'https://github.com/owner/repo',
        'long'
      );

      if (results.results.length > 0) {
        expect(results.results[0].snippet.length).toBeLessThanOrEqual(500);
      }
    });
  });

  describe('getArchitectureInfo', () => {
    it('should return architecture info from Code Wiki', async () => {
      const service = createCodeWikiService(config);
      const html = `
        <html><body>
          <h1>Architecture Overview</h1>
          <p>The system uses a microservices architecture with event-driven communication.</p>
          <h2>Components</h2>
          <p>API Gateway; User Service; Payment Service</p>
          <h2>Interactions</h2>
          <p>API Gateway routes requests to services. Services communicate via message queue.</p>
        </body></html>
      `;

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(html, { status: 200 })
      );

      const result = await service.getArchitectureInfo('https://github.com/owner/repo');

      expect(result.status).toBe('available');
      expect(result.architecture).not.toBeNull();
      expect(result.architecture!.overview).toContain('microservices');
      expect(result.architecture!.components.length).toBeGreaterThan(0);
      expect(result.architecture!.interactions.length).toBeGreaterThan(0);
    });

    it('should return null when fetch fails', async () => {
      const service = createCodeWikiService(config);

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response('Not Found', { status: 404, statusText: 'Not Found' })
      );

      const result = await service.getArchitectureInfo('https://github.com/owner/repo');

      expect(result).toEqual({ status: 'not_indexed', architecture: null });
    });

    it('should return null for invalid repo URL', async () => {
      const service = createCodeWikiService(config);

      const result = await service.getArchitectureInfo('invalid-url');

      expect(result).toEqual({ status: 'not_indexed', architecture: null });
    });

    it('should return null when HTML has no meaningful content', async () => {
      const service = createCodeWikiService(config);
      const html = '<html><body></body></html>';

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(html, { status: 200 })
      );

      const result = await service.getArchitectureInfo('https://github.com/owner/repo');

      expect(result).toEqual({ status: 'empty', architecture: null });
    });

    it('should construct the correct architecture URL', async () => {
      const service = createCodeWikiService(config);

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response('<html><body><p>arch info</p></body></html>', { status: 200 })
      );

      await service.getArchitectureInfo('https://github.com/facebook/react');

      expect(fetchSpy.mock.calls[0][0]).toBe('https://codewiki.dev/architecture/facebook/react');
    });

    it('should return null when network error occurs', async () => {
      const service = createCodeWikiService(config);

      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network error'));

      const result = await service.getArchitectureInfo('https://github.com/owner/repo');

      expect(result).toEqual({ status: 'unreachable', architecture: null });
    });
  });
});

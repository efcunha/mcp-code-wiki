/**
 * GitHubService - Fetches repository metadata, directory structure,
 * file content, and dependency files from the GitHub API.
 *
 * Implements retry with exponential backoff for transient failures
 * and configurable request timeouts.
 */

import type {
  RepoMetadata,
  DirectoryNode,
  DependencyFile,
  SearchResult,
} from '../types/index.js';

// --- Configuration ---

export interface GitHubServiceConfig {
  requestTimeout: number;
  maxRetries: number;
  serverVersion: string;
  token?: string;
}

// --- Retry Configuration ---

interface RetryConfig {
  maxRetries: number;
  baseDelay: number;
  multiplier: number;
  maxDelay: number;
}

const RETRYABLE_STATUS_CODES = [500, 502, 503, 504];
const RETRYABLE_ERROR_CODES = ['ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET'];

const DEPENDENCY_FILENAMES = [
  'package.json',
  'requirements.txt',
  'go.mod',
  'Cargo.toml',
  'pom.xml',
  'build.gradle',
];

// --- Interfaces ---

export interface GitHubService {
  getRepoMetadata(owner: string, repo: string): Promise<RepoMetadata>;
  getDirectoryTree(owner: string, repo: string, depth: number): Promise<DirectoryNode[]>;
  getFileContent(owner: string, repo: string, path: string): Promise<string>;
  getDependencyFiles(owner: string, repo: string): Promise<DependencyFile[]>;
  searchCode(owner: string, repo: string, query: string): Promise<SearchResult[]>;
}

// GitHub Code Search API response types
interface GitHubCodeSearchItem {
  name: string;
  path: string;
  text_matches?: Array<{ fragment: string }>;
}

interface GitHubCodeSearchResponse {
  total_count: number;
  items: GitHubCodeSearchItem[];
}

// --- Error Helpers ---

/**
 * Determines if an error is retryable based on its code or cause.
 */
function isRetryableError(error: unknown): boolean {
  if (error instanceof Error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code && RETRYABLE_ERROR_CODES.includes(code)) {
      return true;
    }
    // Check for abort errors (timeout)
    if (error.name === 'AbortError' || error.name === 'TimeoutError') {
      return true;
    }
    // Check cause for network errors
    const cause = (error as { cause?: unknown }).cause;
    if (cause instanceof Error) {
      const causeCode = (cause as NodeJS.ErrnoException).code;
      if (causeCode && RETRYABLE_ERROR_CODES.includes(causeCode)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Custom error for non-retryable HTTP responses (4xx).
 */
export class GitHubApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly statusText: string,
    message?: string
  ) {
    super(message ?? `GitHub API error: ${statusCode} ${statusText}`);
    this.name = 'GitHubApiError';
  }
}

/**
 * Custom error for when all retries are exhausted.
 */
export class GitHubRetryExhaustedError extends Error {
  constructor(
    public readonly attempts: number,
    public readonly lastError: unknown
  ) {
    super(`GitHub API request failed after ${attempts} attempts`);
    this.name = 'GitHubRetryExhaustedError';
  }
}

// --- Fetch with Retry ---

/**
 * Performs an HTTP fetch with exponential backoff retry logic.
 * Retries on 5xx status codes, timeout errors, and connection errors.
 * Does NOT retry on 4xx status codes.
 *
 * Exported for reuse by CodeWikiService.
 */
export async function fetchWithRetry(
  url: string,
  options: RequestInit & { timeout?: number },
  retryConfig: RetryConfig
): Promise<Response> {
  const { maxRetries, baseDelay, multiplier, maxDelay } = retryConfig;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const controller = new AbortController();
      let timeoutId: ReturnType<typeof setTimeout> | undefined;

      if (options.timeout) {
        timeoutId = setTimeout(() => controller.abort(), options.timeout);
      }

      const fetchOptions: RequestInit = {
        ...options,
        signal: controller.signal,
      };
      // Remove non-standard 'timeout' from options passed to fetch
      delete (fetchOptions as Record<string, unknown>)['timeout'];

      const response = await fetch(url, fetchOptions);

      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }

      // Non-retryable client errors (4xx)
      if (response.status >= 400 && response.status < 500) {
        let message: string | undefined;
        if (response.status === 401) {
          message = 'GitHub API error: 401 Unauthorized - verifique se o GITHUB_TOKEN está configurado corretamente';
        } else if (response.status === 403) {
          message = 'GitHub API error: 403 Forbidden - o token pode não ter permissões suficientes para este repositório';
        }
        throw new GitHubApiError(response.status, response.statusText, message);
      }

      // Retryable server errors (5xx)
      if (RETRYABLE_STATUS_CODES.includes(response.status)) {
        lastError = new GitHubApiError(response.status, response.statusText);
        if (attempt < maxRetries) {
          const delay = Math.min(baseDelay * Math.pow(multiplier, attempt), maxDelay);
          await sleep(delay);
          continue;
        }
        throw new GitHubRetryExhaustedError(attempt + 1, lastError);
      }

      return response;
    } catch (error) {
      // Don't retry non-retryable errors
      if (error instanceof GitHubApiError) {
        throw error;
      }
      if (error instanceof GitHubRetryExhaustedError) {
        throw error;
      }

      lastError = error;

      if (isRetryableError(error) && attempt < maxRetries) {
        const delay = Math.min(baseDelay * Math.pow(multiplier, attempt), maxDelay);
        await sleep(delay);
        continue;
      }

      if (attempt >= maxRetries) {
        throw new GitHubRetryExhaustedError(attempt + 1, lastError);
      }

      // Non-retryable error on first attempt
      if (!isRetryableError(error)) {
        throw error;
      }
    }
  }

  throw new GitHubRetryExhaustedError(maxRetries + 1, lastError);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// --- GitHub API Response Types ---

interface GitHubRepoResponse {
  description: string | null;
  default_branch: string;
}

interface GitHubLanguagesResponse {
  [language: string]: number;
}

interface GitHubTreeItem {
  path: string;
  type: 'blob' | 'tree';
}

interface GitHubTreeResponse {
  tree: GitHubTreeItem[];
  truncated: boolean;
}

interface GitHubContentItem {
  name: string;
  type: 'file' | 'dir';
  download_url: string | null;
}

// --- Factory Function ---

/**
 * Creates a GitHubService instance with the given configuration.
 */
export function createGitHubService(config: GitHubServiceConfig): GitHubService {
  const { requestTimeout, maxRetries, serverVersion, token } = config;

  const userAgent = `codewiki-mcp/${serverVersion}`;

  const retryConfig: RetryConfig = {
    maxRetries,
    baseDelay: 1000,
    multiplier: 2,
    maxDelay: 8000,
  };

  function getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': userAgent,
    };
    if (token && token.length > 0) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  }

  function getFetchOptions(): RequestInit & { timeout?: number } {
    return {
      headers: getHeaders(),
      timeout: requestTimeout,
    };
  }

  async function githubFetch(url: string): Promise<Response> {
    return fetchWithRetry(url, getFetchOptions(), retryConfig);
  }

  async function getRepoMetadata(owner: string, repo: string): Promise<RepoMetadata> {
    const repoUrl = `https://api.github.com/repos/${owner}/${repo}`;
    const langUrl = `https://api.github.com/repos/${owner}/${repo}/languages`;

    const [repoResponse, langResponse] = await Promise.all([
      githubFetch(repoUrl),
      githubFetch(langUrl),
    ]);

    const repoData = (await repoResponse.json()) as GitHubRepoResponse;
    const languages = (await langResponse.json()) as GitHubLanguagesResponse;

    return {
      owner,
      repo,
      description: repoData.description ?? '',
      defaultBranch: repoData.default_branch,
      languages,
    };
  }

  async function getDirectoryTree(
    owner: string,
    repo: string,
    depth: number
  ): Promise<DirectoryNode[]> {
    // Use the Git Trees API with recursive option
    const metadata = await getRepoMetadata(owner, repo);
    const treeUrl = `https://api.github.com/repos/${owner}/${repo}/git/trees/${metadata.defaultBranch}?recursive=1`;

    const response = await githubFetch(treeUrl);
    const data = (await response.json()) as GitHubTreeResponse;

    return buildDirectoryTree(data.tree, depth);
  }

  async function getFileContent(
    owner: string,
    repo: string,
    path: string
  ): Promise<string> {
    const url = `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;
    const response = await githubFetch(url);
    const data = (await response.json()) as { content?: string; encoding?: string; download_url?: string | null };

    // GitHub returns base64-encoded content for files
    if (data.content && data.encoding === 'base64') {
      return Buffer.from(data.content, 'base64').toString('utf-8');
    }

    // Fallback: use download_url if available
    if (data.download_url) {
      const rawResponse = await githubFetch(data.download_url);
      return rawResponse.text();
    }

    return '';
  }

  async function getDependencyFiles(
    owner: string,
    repo: string
  ): Promise<DependencyFile[]> {
    const results: DependencyFile[] = [];

    // Fetch each dependency file individually, ignoring 404s
    const fetchPromises = DEPENDENCY_FILENAMES.map(async (filename) => {
      try {
        const content = await getFileContent(owner, repo, filename);
        if (content) {
          return { filename, content };
        }
      } catch (error) {
        // 404 means the file doesn't exist - that's expected
        if (error instanceof GitHubApiError && error.statusCode === 404) {
          return null;
        }
        // Re-throw other errors
        throw error;
      }
      return null;
    });

    const settled = await Promise.all(fetchPromises);
    for (const result of settled) {
      if (result !== null) {
        results.push(result);
      }
    }

    return results;
  }

  async function searchCode(
    owner: string,
    repo: string,
    query: string
  ): Promise<SearchResult[]> {
    const q = encodeURIComponent(`${query} repo:${owner}/${repo}`);
    const url = `https://api.github.com/search/code?q=${q}&per_page=20`;
    const options = {
      headers: {
        ...getHeaders(),
        Accept: 'application/vnd.github.v3.text-match+json',
      },
      timeout: requestTimeout,
    };
    const response = await fetchWithRetry(url, options, retryConfig);
    if (!response.ok) {
      return [];
    }
    const data = (await response.json()) as GitHubCodeSearchResponse;
    return (data.items ?? []).map((item) => ({
      filePath: item.path,
      snippet: item.text_matches?.[0]?.fragment ?? '',
      explanation: `Found in ${item.path}`,
    }));
  }

  return {
    getRepoMetadata,
    getDirectoryTree,
    getFileContent,
    getDependencyFiles,
    searchCode,
  };
}

// --- Tree Building Utility ---

/**
 * Builds a depth-limited directory tree from GitHub's flat tree response.
 * Limits the tree to the specified depth (number of levels from root).
 */
export function buildDirectoryTree(
  items: GitHubTreeItem[],
  maxDepth: number
): DirectoryNode[] {
  const root: DirectoryNode[] = [];

  for (const item of items) {
    const parts = item.path.split('/');

    // Skip items deeper than maxDepth
    if (parts.length > maxDepth) {
      continue;
    }

    // Navigate/create the tree structure
    let currentLevel = root;
    for (let i = 0; i < parts.length; i++) {
      const name = parts[i];
      const isLast = i === parts.length - 1;

      if (isLast) {
        // Add the node at this level
        const nodeType = item.type === 'tree' ? 'directory' : 'file';
        const existingNode = currentLevel.find(
          (n) => n.name === name && n.type === nodeType
        );
        if (!existingNode) {
          const node: DirectoryNode = { name, type: nodeType };
          if (nodeType === 'directory') {
            node.children = [];
          }
          currentLevel.push(node);
        }
      } else {
        // Navigate into the directory
        let dirNode = currentLevel.find(
          (n) => n.name === name && n.type === 'directory'
        );
        if (!dirNode) {
          dirNode = { name, type: 'directory', children: [] };
          currentLevel.push(dirNode);
        }
        currentLevel = dirNode.children!;
      }
    }
  }

  return root;
}

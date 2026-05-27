/**
 * CodeWikiService - Queries Google Code Wiki for repository documentation,
 * search results, and architecture information.
 *
 * Uses the shared fetchWithRetry utility for HTTP requests with retry/timeout,
 * and ParserService for HTML response parsing.
 */

import type {
  WikiDocumentation,
  WikiSearchResult,
  WikiArchitecture,
} from '../types/index.js';
import { fetchWithRetry } from './github.js';
import { parserService } from './parser.js';

// --- Configuration ---

export interface CodeWikiServiceConfig {
  requestTimeout: number;
  maxRetries: number;
  serverVersion: string;
}

// --- Interface ---

export interface CodeWikiService {
  getDocumentation(repoUrl: string): Promise<WikiDocumentation>;
  searchDocumentation(repoUrl: string, query: string): Promise<WikiSearchResult[]>;
  getArchitectureInfo(repoUrl: string): Promise<WikiArchitecture | null>;
}

// --- Constants ---

const DEFAULT_BASE_URL = 'https://codewiki.dev';

// --- Helpers ---

/**
 * Extracts owner and repo from a GitHub URL.
 * Expects format: https://github.com/{owner}/{repo}
 * Returns null if the URL doesn't match the expected format.
 */
export function extractOwnerRepo(repoUrl: string): { owner: string; repo: string } | null {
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

// --- Factory Function ---

/**
 * Creates a CodeWikiService instance with the given configuration.
 * The base URL defaults to https://codewiki.dev but can be overridden
 * via the CODEWIKI_BASE_URL environment variable.
 */
export function createCodeWikiService(config: CodeWikiServiceConfig): CodeWikiService {
  const { requestTimeout, maxRetries, serverVersion } = config;
  const baseUrl = process.env.CODEWIKI_BASE_URL || DEFAULT_BASE_URL;

  const userAgent = `codewiki-mcp/${serverVersion}`;

  const retryConfig = {
    maxRetries,
    baseDelay: 1000,
    multiplier: 2,
    maxDelay: 8000,
  };

  function getFetchOptions(): RequestInit & { timeout?: number } {
    return {
      headers: {
        'Accept': 'text/html',
        'User-Agent': userAgent,
      },
      timeout: requestTimeout,
    };
  }

  /**
   * Fetches a URL using the shared retry logic.
   * Returns null if the request fails (service unavailable, 404, etc.)
   * so callers can gracefully degrade.
   */
  async function safeFetch(url: string): Promise<string | null> {
    try {
      const response = await fetchWithRetry(url, getFetchOptions(), retryConfig);
      if (!response.ok) {
        return null;
      }
      return await response.text();
    } catch {
      return null;
    }
  }

  async function getDocumentation(repoUrl: string): Promise<WikiDocumentation> {
    const parsed = extractOwnerRepo(repoUrl);
    if (!parsed) {
      return { sections: [], rawText: '' };
    }

    const { owner, repo } = parsed;
    const url = `${baseUrl}/docs/${owner}/${repo}`;
    const html = await safeFetch(url);

    if (!html) {
      return { sections: [], rawText: '' };
    }

    const document = parserService.parseHtml(html);
    return {
      sections: document.sections,
      rawText: document.textContent,
    };
  }

  async function searchDocumentation(repoUrl: string, query: string): Promise<WikiSearchResult[]> {
    const parsed = extractOwnerRepo(repoUrl);
    if (!parsed) {
      return [];
    }

    const { owner, repo } = parsed;
    const encodedQuery = encodeURIComponent(query);
    const url = `${baseUrl}/search/${owner}/${repo}?q=${encodedQuery}`;
    const html = await safeFetch(url);

    if (!html) {
      return [];
    }

    const document = parserService.parseHtml(html);

    // Map parsed sections to search results
    // Each section represents a search result with its heading as title
    // and content as snippet
    const results: WikiSearchResult[] = document.sections.map((section, index) => {
      const snippet = section.content.length > 500
        ? section.content.slice(0, 500)
        : section.content;

      return {
        title: section.heading.text,
        snippet,
        url: `${baseUrl}/docs/${owner}/${repo}#${encodeURIComponent(section.heading.text.toLowerCase().replace(/\s+/g, '-'))}`,
        relevance: computeRelevance(section.heading.text, section.content, query, index),
      };
    });

    // Sort by relevance descending
    results.sort((a, b) => b.relevance - a.relevance);

    return results;
  }

  async function getArchitectureInfo(repoUrl: string): Promise<WikiArchitecture | null> {
    const parsed = extractOwnerRepo(repoUrl);
    if (!parsed) {
      return null;
    }

    const { owner, repo } = parsed;
    const url = `${baseUrl}/architecture/${owner}/${repo}`;
    const html = await safeFetch(url);

    if (!html) {
      return null;
    }

    const document = parserService.parseHtml(html);

    // If no meaningful content was extracted, return null
    if (document.sections.length === 0 && document.textContent.trim().length === 0) {
      return null;
    }

    // Extract architecture information from parsed document
    const overview = document.textContent || '';
    const components: string[] = [];
    const interactions: string[] = [];

    for (const section of document.sections) {
      const headingLower = section.heading.text.toLowerCase();

      if (headingLower.includes('component') || headingLower.includes('module') || headingLower.includes('service')) {
        // Extract component names from section content
        const lines = section.content.split(/[.;,]/).map(l => l.trim()).filter(Boolean);
        components.push(...lines);
      } else if (headingLower.includes('interaction') || headingLower.includes('flow') || headingLower.includes('communication')) {
        // Extract interaction descriptions from section content
        const lines = section.content.split(/[.;]/).map(l => l.trim()).filter(Boolean);
        interactions.push(...lines);
      }
    }

    return {
      overview,
      components,
      interactions,
    };
  }

  return {
    getDocumentation,
    searchDocumentation,
    getArchitectureInfo,
  };
}

/**
 * Computes a simple relevance score for a search result based on
 * how well the query matches the title and content.
 */
function computeRelevance(title: string, content: string, query: string, index: number): number {
  const queryLower = query.toLowerCase();
  const titleLower = title.toLowerCase();
  const contentLower = content.toLowerCase();

  let score = 0;

  // Exact title match gets highest score
  if (titleLower === queryLower) {
    score += 1.0;
  } else if (titleLower.includes(queryLower)) {
    score += 0.8;
  }

  // Content contains query
  if (contentLower.includes(queryLower)) {
    score += 0.5;
  }

  // Individual query words matching
  const queryWords = queryLower.split(/\s+/);
  const matchingWords = queryWords.filter(
    word => titleLower.includes(word) || contentLower.includes(word)
  );
  score += (matchingWords.length / queryWords.length) * 0.3;

  // Position penalty - earlier results get slight boost
  score -= index * 0.01;

  // Clamp to [0, 1]
  return Math.max(0, Math.min(1, score));
}

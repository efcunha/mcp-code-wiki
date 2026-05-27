import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import {
  AnalyzeRepoInput,
  AskRepoInput,
  SummarizeArchitectureInput,
  SearchInRepoInput,
} from '../../src/validators.js';

/**
 * Feature: codewiki-mcp, Property 1: Input validation rejects invalid inputs and accepts valid inputs
 *
 * Validates: Requirements 2.2, 2.3, 3.3, 3.4, 3.6, 4.4, 4.5, 5.3, 5.4, 5.6, 6.1, 6.2, 6.3
 *
 * For any tool input object, the Zod validation schema SHALL accept the input if and only if:
 * the repoUrl matches https://github.com/{owner}/{repo} format, the question field (when present)
 * is a non-empty string of at most 1000 characters, and the query field (when present) is a
 * non-empty string of at most 500 characters. All other inputs SHALL be rejected with a structured
 * error containing the failing field name and reason.
 */
describe('Feature: codewiki-mcp, Property 1: Input validation rejects invalid inputs and accepts valid inputs', () => {
  // --- Generators ---

  /** Generates valid GitHub owner/repo segments (alphanumeric + hyphens, non-empty) */
  const validSegment = fc
    .stringOf(
      fc.constantFrom(
        ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-'.split('')
      ),
      { minLength: 1, maxLength: 30 }
    )
    .filter((s) => !s.startsWith('-') && !s.endsWith('-'));

  /** Generates valid GitHub repository URLs */
  const validGithubUrl = fc
    .tuple(validSegment, validSegment)
    .map(([owner, repo]) => `https://github.com/${owner}/${repo}`);

  /** Generates invalid URLs: random strings, non-GitHub URLs, extra segments, trailing slashes */
  const invalidUrl = fc.oneof(
    // Random non-URL strings
    fc.string({ minLength: 1, maxLength: 50 }).filter((s) => !s.startsWith('https://github.com/')),
    // Non-GitHub URLs
    fc.constantFrom(
      'https://gitlab.com/owner/repo',
      'https://bitbucket.org/owner/repo',
      'http://github.com/owner/repo',
      'ftp://github.com/owner/repo'
    ),
    // GitHub URLs with extra path segments
    fc
      .tuple(validSegment, validSegment, validSegment)
      .map(([owner, repo, extra]) => `https://github.com/${owner}/${repo}/${extra}`),
    // GitHub URLs with trailing slash
    fc
      .tuple(validSegment, validSegment)
      .map(([owner, repo]) => `https://github.com/${owner}/${repo}/`),
    // GitHub URLs missing repo
    validSegment.map((owner) => `https://github.com/${owner}`),
    // Empty string
    fc.constant('')
  );

  /** Generates valid question strings (non-empty, max 1000 chars) */
  const validQuestion = fc.string({ minLength: 1, maxLength: 1000 });

  /** Generates invalid question strings (empty or > 1000 chars) */
  const invalidQuestion = fc.oneof(
    fc.constant(''),
    fc.string({ minLength: 1001, maxLength: 1500 })
  );

  /** Generates valid query strings (non-empty, max 500 chars) */
  const validQuery = fc.string({ minLength: 1, maxLength: 500 });

  /** Generates invalid query strings (empty or > 500 chars) */
  const invalidQuery = fc.oneof(
    fc.constant(''),
    fc.string({ minLength: 501, maxLength: 1000 })
  );

  // --- AnalyzeRepoInput ---

  /**
   * **Validates: Requirements 2.2, 6.1, 6.3**
   */
  it('AnalyzeRepoInput accepts valid GitHub URLs', () => {
    fc.assert(
      fc.property(validGithubUrl, (repoUrl) => {
        const result = AnalyzeRepoInput.safeParse({ repoUrl });
        expect(result.success).toBe(true);
      }),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 2.2, 2.3, 6.2**
   */
  it('AnalyzeRepoInput rejects invalid URLs with structured error containing field name', () => {
    fc.assert(
      fc.property(invalidUrl, (repoUrl) => {
        const result = AnalyzeRepoInput.safeParse({ repoUrl });
        expect(result.success).toBe(false);
        if (!result.success) {
          const hasRepoUrlError = result.error.issues.some(
            (issue) => issue.path.includes('repoUrl')
          );
          expect(hasRepoUrlError).toBe(true);
          // Verify structured error has a message (reason)
          const repoUrlIssue = result.error.issues.find(
            (issue) => issue.path.includes('repoUrl')
          );
          expect(repoUrlIssue?.message).toBeDefined();
          expect(repoUrlIssue!.message.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 100 }
    );
  });

  // --- AskRepoInput ---

  /**
   * **Validates: Requirements 3.3, 6.1, 6.3**
   */
  it('AskRepoInput accepts valid GitHub URL and valid question', () => {
    fc.assert(
      fc.property(validGithubUrl, validQuestion, (repoUrl, question) => {
        const result = AskRepoInput.safeParse({ repoUrl, question });
        expect(result.success).toBe(true);
      }),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 3.3, 3.6, 6.2**
   */
  it('AskRepoInput rejects invalid URL with structured error', () => {
    fc.assert(
      fc.property(invalidUrl, validQuestion, (repoUrl, question) => {
        const result = AskRepoInput.safeParse({ repoUrl, question });
        expect(result.success).toBe(false);
        if (!result.success) {
          const hasRepoUrlError = result.error.issues.some(
            (issue) => issue.path.includes('repoUrl')
          );
          expect(hasRepoUrlError).toBe(true);
        }
      }),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 3.3, 3.4, 6.2, 6.3**
   */
  it('AskRepoInput rejects invalid question with structured error', () => {
    fc.assert(
      fc.property(validGithubUrl, invalidQuestion, (repoUrl, question) => {
        const result = AskRepoInput.safeParse({ repoUrl, question });
        expect(result.success).toBe(false);
        if (!result.success) {
          const hasQuestionError = result.error.issues.some(
            (issue) => issue.path.includes('question')
          );
          expect(hasQuestionError).toBe(true);
          const questionIssue = result.error.issues.find(
            (issue) => issue.path.includes('question')
          );
          expect(questionIssue?.message).toBeDefined();
          expect(questionIssue!.message.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 100 }
    );
  });

  // --- SummarizeArchitectureInput ---

  /**
   * **Validates: Requirements 4.5, 6.1, 6.3**
   */
  it('SummarizeArchitectureInput accepts valid GitHub URLs', () => {
    fc.assert(
      fc.property(validGithubUrl, (repoUrl) => {
        const result = SummarizeArchitectureInput.safeParse({ repoUrl });
        expect(result.success).toBe(true);
      }),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 4.4, 4.5, 6.2**
   */
  it('SummarizeArchitectureInput rejects invalid URLs with structured error', () => {
    fc.assert(
      fc.property(invalidUrl, (repoUrl) => {
        const result = SummarizeArchitectureInput.safeParse({ repoUrl });
        expect(result.success).toBe(false);
        if (!result.success) {
          const hasRepoUrlError = result.error.issues.some(
            (issue) => issue.path.includes('repoUrl')
          );
          expect(hasRepoUrlError).toBe(true);
        }
      }),
      { numRuns: 100 }
    );
  });

  // --- SearchInRepoInput ---

  /**
   * **Validates: Requirements 5.3, 6.1, 6.3**
   */
  it('SearchInRepoInput accepts valid GitHub URL and valid query', () => {
    fc.assert(
      fc.property(validGithubUrl, validQuery, (repoUrl, query) => {
        const result = SearchInRepoInput.safeParse({ repoUrl, query });
        expect(result.success).toBe(true);
      }),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 5.3, 5.6, 6.2**
   */
  it('SearchInRepoInput rejects invalid URL with structured error', () => {
    fc.assert(
      fc.property(invalidUrl, validQuery, (repoUrl, query) => {
        const result = SearchInRepoInput.safeParse({ repoUrl, query });
        expect(result.success).toBe(false);
        if (!result.success) {
          const hasRepoUrlError = result.error.issues.some(
            (issue) => issue.path.includes('repoUrl')
          );
          expect(hasRepoUrlError).toBe(true);
        }
      }),
      { numRuns: 100 }
    );
  });

  /**
   * **Validates: Requirements 5.3, 5.4, 6.2, 6.3**
   */
  it('SearchInRepoInput rejects invalid query with structured error', () => {
    fc.assert(
      fc.property(validGithubUrl, invalidQuery, (repoUrl, query) => {
        const result = SearchInRepoInput.safeParse({ repoUrl, query });
        expect(result.success).toBe(false);
        if (!result.success) {
          const hasQueryError = result.error.issues.some(
            (issue) => issue.path.includes('query')
          );
          expect(hasQueryError).toBe(true);
          const queryIssue = result.error.issues.find(
            (issue) => issue.path.includes('query')
          );
          expect(queryIssue?.message).toBeDefined();
          expect(queryIssue!.message.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 100 }
    );
  });
});

import { describe, it, expect } from 'vitest';
import {
  AnalyzeRepoInput,
  AskRepoInput,
  SummarizeArchitectureInput,
  SearchInRepoInput,
} from '../../src/validators.js';

describe('validators', () => {
  const validRepoUrl = 'https://github.com/owner/repo';

  describe('AnalyzeRepoInput', () => {
    it('accepts a valid GitHub repo URL', () => {
      const result = AnalyzeRepoInput.safeParse({ repoUrl: validRepoUrl });
      expect(result.success).toBe(true);
    });

    it('accepts URL with hyphens and numbers in owner/repo', () => {
      const result = AnalyzeRepoInput.safeParse({
        repoUrl: 'https://github.com/my-org123/my-repo456',
      });
      expect(result.success).toBe(true);
    });

    it('rejects URL with trailing slash', () => {
      const result = AnalyzeRepoInput.safeParse({
        repoUrl: 'https://github.com/owner/repo/',
      });
      expect(result.success).toBe(false);
    });

    it('rejects URL with extra path segments', () => {
      const result = AnalyzeRepoInput.safeParse({
        repoUrl: 'https://github.com/owner/repo/tree/main',
      });
      expect(result.success).toBe(false);
    });

    it('rejects non-GitHub URL', () => {
      const result = AnalyzeRepoInput.safeParse({
        repoUrl: 'https://gitlab.com/owner/repo',
      });
      expect(result.success).toBe(false);
    });

    it('rejects URL missing repo name', () => {
      const result = AnalyzeRepoInput.safeParse({
        repoUrl: 'https://github.com/owner',
      });
      expect(result.success).toBe(false);
    });

    it('rejects non-URL string', () => {
      const result = AnalyzeRepoInput.safeParse({
        repoUrl: 'not-a-url',
      });
      expect(result.success).toBe(false);
    });

    it('rejects empty string', () => {
      const result = AnalyzeRepoInput.safeParse({ repoUrl: '' });
      expect(result.success).toBe(false);
    });

    it('rejects http (non-https) URL', () => {
      const result = AnalyzeRepoInput.safeParse({
        repoUrl: 'http://github.com/owner/repo',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('AskRepoInput', () => {
    it('accepts valid repoUrl and question', () => {
      const result = AskRepoInput.safeParse({
        repoUrl: validRepoUrl,
        question: 'How does authentication work?',
      });
      expect(result.success).toBe(true);
    });

    it('accepts question at max length (1000 chars)', () => {
      const result = AskRepoInput.safeParse({
        repoUrl: validRepoUrl,
        question: 'a'.repeat(1000),
      });
      expect(result.success).toBe(true);
    });

    it('rejects question exceeding 1000 chars', () => {
      const result = AskRepoInput.safeParse({
        repoUrl: validRepoUrl,
        question: 'a'.repeat(1001),
      });
      expect(result.success).toBe(false);
    });

    it('rejects empty question', () => {
      const result = AskRepoInput.safeParse({
        repoUrl: validRepoUrl,
        question: '',
      });
      expect(result.success).toBe(false);
    });

    it('rejects missing question field', () => {
      const result = AskRepoInput.safeParse({
        repoUrl: validRepoUrl,
      });
      expect(result.success).toBe(false);
    });

    it('rejects invalid repoUrl with valid question', () => {
      const result = AskRepoInput.safeParse({
        repoUrl: 'https://github.com/owner',
        question: 'What is this?',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('SummarizeArchitectureInput', () => {
    it('accepts a valid GitHub repo URL', () => {
      const result = SummarizeArchitectureInput.safeParse({ repoUrl: validRepoUrl });
      expect(result.success).toBe(true);
    });

    it('rejects URL with extra path segments', () => {
      const result = SummarizeArchitectureInput.safeParse({
        repoUrl: 'https://github.com/owner/repo/issues',
      });
      expect(result.success).toBe(false);
    });

    it('rejects missing repoUrl', () => {
      const result = SummarizeArchitectureInput.safeParse({});
      expect(result.success).toBe(false);
    });
  });

  describe('SearchInRepoInput', () => {
    it('accepts valid repoUrl and query', () => {
      const result = SearchInRepoInput.safeParse({
        repoUrl: validRepoUrl,
        query: 'authentication',
      });
      expect(result.success).toBe(true);
    });

    it('accepts query at max length (500 chars)', () => {
      const result = SearchInRepoInput.safeParse({
        repoUrl: validRepoUrl,
        query: 'q'.repeat(500),
      });
      expect(result.success).toBe(true);
    });

    it('rejects query exceeding 500 chars', () => {
      const result = SearchInRepoInput.safeParse({
        repoUrl: validRepoUrl,
        query: 'q'.repeat(501),
      });
      expect(result.success).toBe(false);
    });

    it('rejects empty query', () => {
      const result = SearchInRepoInput.safeParse({
        repoUrl: validRepoUrl,
        query: '',
      });
      expect(result.success).toBe(false);
    });

    it('rejects missing query field', () => {
      const result = SearchInRepoInput.safeParse({
        repoUrl: validRepoUrl,
      });
      expect(result.success).toBe(false);
    });

    it('rejects invalid repoUrl with valid query', () => {
      const result = SearchInRepoInput.safeParse({
        repoUrl: 'not-a-url',
        query: 'search term',
      });
      expect(result.success).toBe(false);
    });
  });
});

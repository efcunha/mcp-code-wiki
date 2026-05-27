import { z } from 'zod';

/**
 * Regex pattern for valid GitHub repository URLs.
 * Matches exactly: https://github.com/{owner}/{repo}
 * No trailing slash, no extra path segments.
 */
const githubRepoUrlRegex = /^https:\/\/github\.com\/[^/]+\/[^/]+$/;

/**
 * Reusable Zod schema for a GitHub repository URL.
 */
const repoUrlSchema = z.string().url().regex(githubRepoUrlRegex, {
  message: 'URL must match format https://github.com/{owner}/{repo}',
});

/**
 * Input schema for the analyze_repo tool.
 * Requires a valid GitHub repository URL.
 */
export const AnalyzeRepoInput = z.object({
  repoUrl: repoUrlSchema,
});

/**
 * Input schema for the ask_repo tool.
 * Requires a valid GitHub repository URL and a non-empty question (max 1000 chars).
 */
export const AskRepoInput = z.object({
  repoUrl: repoUrlSchema,
  question: z.string().min(1).max(1000),
});

/**
 * Input schema for the summarize_architecture tool.
 * Requires a valid GitHub repository URL.
 */
export const SummarizeArchitectureInput = z.object({
  repoUrl: repoUrlSchema,
});

/**
 * Input schema for the search_in_repo tool.
 * Requires a valid GitHub repository URL and a non-empty query (max 500 chars).
 */
export const SearchInRepoInput = z.object({
  repoUrl: repoUrlSchema,
  query: z.string().min(1).max(500),
});

/** Inferred type for analyze_repo input */
export type AnalyzeRepoInputType = z.infer<typeof AnalyzeRepoInput>;

/** Inferred type for ask_repo input */
export type AskRepoInputType = z.infer<typeof AskRepoInput>;

/** Inferred type for summarize_architecture input */
export type SummarizeArchitectureInputType = z.infer<typeof SummarizeArchitectureInput>;

/** Inferred type for search_in_repo input */
export type SearchInRepoInputType = z.infer<typeof SearchInRepoInput>;

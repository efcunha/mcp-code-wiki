// Domain Models

export interface StackInfo {
  frameworks: FrameworkInfo[];
  languages: string[];
  warnings: string[];
}

export interface FrameworkInfo {
  name: string;
  version: string | null;
}

export interface ModuleInfo {
  name: string;
  path: string;
  description: string;
}

export interface DirectoryNode {
  name: string;
  type: 'file' | 'directory';
  children?: DirectoryNode[];
}

export interface Dependency {
  name: string;
  version: string;
}

export interface DependencyFile {
  filename: string;
  content: string;
}

export interface RepoMetadata {
  owner: string;
  repo: string;
  description: string;
  defaultBranch: string;
  languages: Record<string, number>;
}

// Parser Models

export interface ParsedDocument {
  headings: Heading[];
  codeBlocks: CodeBlock[];
  textContent: string;
  sections: Section[];
}

export interface Heading {
  level: number;
  text: string;
}

export interface CodeBlock {
  code: string;
  language: string | null;
}

export interface Section {
  heading: Heading;
  content: string;
  codeBlocks: CodeBlock[];
}

export interface WikiDocumentation {
  sections: Section[];
  rawText: string;
}

export type CodeWikiStatus = 'available' | 'empty' | 'not_indexed' | 'unreachable';

export interface WikiDocumentationResult {
  status: CodeWikiStatus;
  documentation: WikiDocumentation;
}

export interface WikiSearchResult {
  title: string;
  snippet: string;
  url: string;
  relevance: number;
}

export interface WikiSearchResponse {
  status: CodeWikiStatus;
  results: WikiSearchResult[];
}

export interface WikiArchitecture {
  overview: string;
  components: string[];
  interactions: string[];
}

export interface WikiArchitectureResult {
  status: CodeWikiStatus;
  architecture: WikiArchitecture | null;
}

// Cache Models

export interface CacheEntry<T> {
  value: T;
  createdAt: number;
  lastAccessedAt: number;
}

export interface CacheConfig {
  ttlSeconds: number;
  maxEntries: number;
}

// Configuration Model

export interface ServerConfig {
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  cacheTtl: number;
  requestTimeout: number;
  maxRetries: number;
  serverVersion: string;
}

// Response Types

export interface AnalyzeRepoResponse {
  summary: string;
  stack: StackInfo;
  mainModules: ModuleInfo[];
  architectureOverview: string;
  languages: string[];
  directoryStructure: DirectoryNode[];
  codeWikiStatus: CodeWikiStatus;
  codeWikiAvailable: boolean;
}

export interface AskRepoResponse {
  answer: string;
  relevantFiles: string[];
  explanation: string;
  codeWikiStatus: CodeWikiStatus;
}

export interface SummarizeArchitectureResponse {
  architectureOverview: string;
  systemFlow: string;
  externalDependencies: Dependency[];
  internalModules: string[];
  services: string[];
  codeWikiStatus: CodeWikiStatus;
  codeWikiAvailable: boolean;
}

export interface SearchInRepoResponse {
  results: SearchResult[];
  totalMatches: number;
}

export interface SearchResult {
  filePath: string;
  snippet: string;
  explanation: string;
}

export interface ErrorPayload {
  error: string;
  message: string;
  tool: string;
  details?: {
    field: string;
    reason: string;
  }[];
}

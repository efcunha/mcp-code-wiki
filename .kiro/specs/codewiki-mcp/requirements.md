# Requirements Document

## Introduction

The codewiki-mcp feature is a Model Context Protocol (MCP) server built with Node.js and TypeScript that integrates Google Code Wiki with MCP-compatible clients such as Kiro, Cursor, and Claude Desktop. The server receives GitHub repository URLs, queries Google Code Wiki to extract documentation and architecture information, and returns structured responses via the stdio transport. It exposes four MCP tools: analyze_repo, ask_repo, summarize_architecture, and search_in_repo.

## Glossary

- **MCP_Server**: The Node.js + TypeScript application that implements the Model Context Protocol and exposes tools to MCP clients via stdio transport
- **MCP_Client**: Any application that connects to the MCP_Server using the official MCP protocol (e.g., Kiro, Cursor, Claude Desktop)
- **Code_Wiki_Service**: The service layer responsible for querying Google Code Wiki and extracting documentation content for a given repository
- **GitHub_Service**: The service layer responsible for fetching repository metadata, structure, and files from GitHub
- **Parser_Service**: The service layer responsible for parsing HTML responses from Code Wiki into structured data
- **Tool_Handler**: A registered MCP tool that processes incoming requests and returns structured responses
- **Repository_URL**: A valid GitHub repository URL in the format https://github.com/owner/repo
- **Response_Cache**: An in-memory cache that stores previously fetched results to avoid redundant network requests
- **Stack_Detector**: A component that identifies the technology stack of a repository based on configuration files and dependencies
- **Stdio_Transport**: The communication channel using standard input/output streams as defined by the MCP protocol

## Requirements

### Requirement 1: MCP Server Initialization

**User Story:** As a developer, I want the MCP server to initialize correctly using the official MCP SDK, so that MCP clients can discover and invoke available tools.

#### Acceptance Criteria

1. WHEN the MCP_Server process starts, THE MCP_Server SHALL register all four tools (analyze_repo, ask_repo, summarize_architecture, search_in_repo) with each tool providing a name, description, and inputSchema as a valid JSON Schema object via ListToolsRequestSchema
2. WHEN the MCP_Server process starts, THE MCP_Server SHALL establish communication via StdioServerTransport by accepting requests on stdin and writing responses to stdout
3. WHEN the MCP_Server process starts, THE MCP_Server SHALL log a structured JSON startup message to stderr including the server version and number of registered tools
4. IF the MCP_Server fails to initialize due to missing dependencies, invalid configuration, or transport binding failure, THEN THE MCP_Server SHALL log a structured error message to stderr containing the failure reason and exit with a non-zero exit code
5. WHEN the MCP_Server process starts, THE MCP_Server SHALL complete initialization and be ready to accept requests within 5 seconds

### Requirement 2: Repository Analysis Tool

**User Story:** As a developer using an MCP client, I want to analyze a GitHub repository, so that I can understand its structure, stack, and main modules.

#### Acceptance Criteria

1. WHEN the analyze_repo tool receives a valid Repository_URL, THE Tool_Handler SHALL return a structured response containing: project summary (maximum 500 characters), detected stack, main modules, architecture overview, languages used, and directory structure limited to 2 levels of depth
2. WHEN the analyze_repo tool receives a Repository_URL, THE Tool_Handler SHALL validate the input using zod schema validation to confirm the URL matches the format https://github.com/owner/repo before processing
3. IF the analyze_repo tool receives an invalid Repository_URL or the target repository is not accessible (404 or private), THEN THE Tool_Handler SHALL return a structured error response with a message indicating whether the URL format is invalid or the repository is unreachable
4. WHEN the analyze_repo tool processes a repository, THE Stack_Detector SHALL identify the technology stack by examining package.json, requirements.txt, go.mod, Cargo.toml, pom.xml, and build.gradle
5. WHEN the analyze_repo tool processes a repository, THE GitHub_Service SHALL extract the directory structure up to 2 levels deep and identify main modules defined as top-level directories that contain source code files or their own dependency configuration file
6. IF the Code_Wiki_Service returns no documentation for the given repository, THEN THE Tool_Handler SHALL return a partial response containing only the GitHub-derived data (directory structure, detected stack, and languages) with an indication that no Code Wiki documentation was found

### Requirement 3: Repository Question Tool

**User Story:** As a developer using an MCP client, I want to ask questions about a repository, so that I can get contextual answers based on the project documentation.

#### Acceptance Criteria

1. WHEN the ask_repo tool receives a valid Repository_URL and a question string, THE Tool_Handler SHALL return a structured response containing: an answer derived from the repository documentation, a list of relevant file paths referenced in the documentation, and an explanation describing how the answer relates to the repository context
2. WHEN the ask_repo tool receives a question, THE Code_Wiki_Service SHALL query Google Code Wiki for documentation associated with the provided Repository_URL and matching the question topic
3. WHEN the ask_repo tool receives a Repository_URL, THE Tool_Handler SHALL validate the repoUrl as a valid URL string and the question field as a non-empty string with a maximum length of 1000 characters using zod schema validation
4. IF the ask_repo tool receives an empty question string, THEN THE Tool_Handler SHALL return a structured error response indicating the question field is required
5. IF the Code_Wiki_Service finds no relevant documentation, THEN THE Tool_Handler SHALL return a structured response with an empty relevant files list and an answer indicating no documentation was found for the given question
6. IF the ask_repo tool receives an invalid Repository_URL, THEN THE Tool_Handler SHALL return a structured error response with a descriptive message indicating the URL format is invalid

### Requirement 4: Architecture Summary Tool

**User Story:** As a developer using an MCP client, I want to get an architectural summary of a repository, so that I can understand the system design, dependencies, and service interactions.

#### Acceptance Criteria

1. WHEN the summarize_architecture tool receives a valid Repository_URL, THE Tool_Handler SHALL return a structured response containing: an architectural overview describing the high-level system design, a system flow describing how components interact, a list of external dependencies with their names and versions, a list of internal modules, and a list of identified services
2. WHEN the summarize_architecture tool processes a repository, THE Code_Wiki_Service SHALL extract architecture-related documentation from Google Code Wiki including system design descriptions, component diagrams references, and service interaction documentation
3. WHEN the summarize_architecture tool processes a repository, THE GitHub_Service SHALL analyze dependency files (package.json, requirements.txt, go.mod, Cargo.toml, pom.xml, and build.gradle) to identify external dependencies and internal module relationships
4. IF the summarize_architecture tool receives an invalid Repository_URL, THEN THE Tool_Handler SHALL return a structured error response with a message indicating the URL failed validation
5. WHEN the summarize_architecture tool receives a Repository_URL, THE Tool_Handler SHALL validate the input using zod schema validation before processing
6. IF the Code_Wiki_Service finds no architecture-related documentation for the repository, THEN THE Tool_Handler SHALL return a response containing only the dependency and module information extracted from the GitHub_Service, with an indication that no architecture documentation was found

### Requirement 5: Repository Search Tool

**User Story:** As a developer using an MCP client, I want to search for specific terms within a repository, so that I can find relevant code files and documentation snippets.

#### Acceptance Criteria

1. WHEN the search_in_repo tool receives a valid Repository_URL and a query string, THE Tool_Handler SHALL return a structured response containing: a list of matching files (maximum 20 results), code or documentation snippets (each no longer than 500 characters), and explanations describing why each result matched the query
2. WHEN the search_in_repo tool receives a query, THE Code_Wiki_Service SHALL search Google Code Wiki documentation for content matching the query
3. WHEN the search_in_repo tool receives a Repository_URL, THE Tool_Handler SHALL validate both the repoUrl and query fields using zod schema validation
4. IF the search_in_repo tool receives an empty query string or a query string exceeding 500 characters, THEN THE Tool_Handler SHALL return a structured error response indicating the query field is required and must be between 1 and 500 characters
5. IF the search_in_repo tool finds no results for the query, THEN THE Tool_Handler SHALL return a response indicating no matches were found with an empty results list
6. IF the search_in_repo tool receives an invalid Repository_URL, THEN THE Tool_Handler SHALL return a structured error response with a descriptive message indicating the URL format is invalid

### Requirement 6: Input Validation

**User Story:** As a developer, I want all tool inputs to be validated with zod schemas, so that invalid requests are rejected with clear error messages before processing.

#### Acceptance Criteria

1. THE MCP_Server SHALL validate all tool inputs using zod schemas before executing tool logic
2. WHEN a tool receives input that fails zod validation, THE Tool_Handler SHALL return a structured error response with isError set to true containing field-level validation error details including the field name and the reason for failure
3. THE MCP_Server SHALL define zod schemas for each tool that enforce: repoUrl as a valid URL string matching the GitHub repository format (https://github.com/owner/repo), question as a non-empty string with a maximum length of 1000 characters (for ask_repo), and query as a non-empty string with a maximum length of 500 characters (for search_in_repo)

### Requirement 7: Response Caching

**User Story:** As a developer, I want responses to be cached in memory, so that repeated requests for the same repository do not trigger redundant network calls.

#### Acceptance Criteria

1. WHEN a tool receives a request that has been previously processed with identical parameters, THE Response_Cache SHALL return the cached result without making network requests
2. WHEN a tool receives a request that has not been cached and processing completes successfully, THE Response_Cache SHALL store the result in memory
3. IF a tool request fails during processing, THEN THE Response_Cache SHALL NOT store the failed response and SHALL NOT overwrite any previously cached successful result for the same key
4. THE Response_Cache SHALL use a cache key derived from the tool name and a deterministic serialization of input parameters such that identical parameter values always produce the same key regardless of property order
5. THE Response_Cache SHALL support a configurable time-to-live (TTL) for cached entries via the CACHE_TTL environment variable with a default of 300 seconds
6. IF a cached entry has exceeded its TTL, THEN THE Response_Cache SHALL treat the request as uncached and fetch fresh data
7. THE Response_Cache SHALL enforce a maximum of 100 cached entries and SHALL evict the least-recently-used entry when the limit is reached

### Requirement 8: Error Handling and Resilience

**User Story:** As a developer, I want the server to handle errors gracefully with retries and timeouts, so that transient network failures do not cause permanent tool failures.

#### Acceptance Criteria

1. WHEN an HTTP request to an external service fails with a transient error (5xx status code, network timeout, or connection refused), THE MCP_Server SHALL retry the request up to 3 times with exponential backoff starting at 1 second (multiplied by 2 on each subsequent attempt, with a maximum delay of 8 seconds between attempts)
2. THE MCP_Server SHALL enforce a configurable per-request network timeout on all outbound HTTP requests (default: 30 seconds, configurable range: 1 to 120 seconds via the REQUEST_TIMEOUT environment variable)
3. IF all retry attempts for an HTTP request fail, THEN THE MCP_Server SHALL return a structured error response to the MCP_Client containing an error indicator, the tool name that failed, and a message indicating the external service is unavailable without exposing the underlying error details
4. THE MCP_Server SHALL set a custom User-Agent header on all outbound HTTP requests identifying the codewiki-mcp server and version
5. IF an unexpected error occurs during tool execution, THEN THE MCP_Server SHALL log the error including tool name, input parameters, error type, and stack trace, and return a structured error response to the MCP_Client that indicates an internal error occurred without exposing stack traces, file paths, or environment details

### Requirement 9: Structured Logging

**User Story:** As a developer operating the server, I want structured JSON logs, so that I can monitor server activity and diagnose issues.

#### Acceptance Criteria

1. THE MCP_Server SHALL output all log messages in structured JSON format to stderr, where each entry includes at minimum a timestamp in ISO 8601 format, a log level, and a message field
2. WHEN a tool is invoked, THE MCP_Server SHALL log the tool name, input parameter names and values (excluding any parameter whose name contains "secret", "password", "token", or "key"), and execution duration in milliseconds
3. WHEN an error occurs, THE MCP_Server SHALL log the error type, message, stack trace, the tool name that caused the error, and the request ID if available
4. THE MCP_Server SHALL support configurable log levels (debug, info, warn, error) via the LOG_LEVEL environment variable, defaulting to "info" when the variable is unset
5. IF the LOG_LEVEL environment variable is set to an unrecognized value, THEN THE MCP_Server SHALL log a warning indicating the invalid value and fall back to the "info" log level

### Requirement 10: HTML Parsing

**User Story:** As a developer, I want the server to parse HTML responses from Code Wiki reliably, so that documentation content is extracted accurately even when page structure varies.

#### Acceptance Criteria

1. WHEN the Parser_Service receives an HTML response from Code Wiki, THE Parser_Service SHALL extract text content, code blocks, and headings (h1 through h6) preserving their hierarchical nesting order
2. IF the Parser_Service receives malformed HTML (unclosed tags, missing elements, or invalid nesting), THEN THE Parser_Service SHALL extract all parseable text content from valid portions of the document without throwing an error
3. WHEN the Parser_Service extracts code blocks, THE Parser_Service SHALL preserve original whitespace, indentation, and line breaks, and SHALL identify the programming language from the code element's class attribute (e.g., class="language-*" or class="lang-*") when present
4. THE Parser_Service SHALL remove navigation elements (nav, header, and footer menus), script tags, style tags, hidden elements, metadata elements, and advertisement containers from parsed output
5. IF the Parser_Service receives an HTML response that contains no extractable text content or code blocks after removing non-content elements, THEN THE Parser_Service SHALL return an empty result structure without throwing an error

### Requirement 11: Stack Detection

**User Story:** As a developer, I want the server to automatically detect the technology stack of a repository, so that analysis results include accurate technology information.

#### Acceptance Criteria

1. WHEN the Stack_Detector processes a repository, THE Stack_Detector SHALL identify frameworks and libraries by examining configuration files at the repository root: package.json, requirements.txt, go.mod, Cargo.toml, pom.xml, and build.gradle
2. WHEN the Stack_Detector examines a configuration file, THE Stack_Detector SHALL identify a framework by matching dependency names listed in the file against the supported framework list: React, Next.js, NestJS, Express, Python, FastAPI, Go, Rust, Django, Spring Boot, and Angular
3. WHEN the Stack_Detector identifies one or more frameworks, THE Stack_Detector SHALL report all detected frameworks and include the version string for each framework when a version is explicitly specified in the corresponding configuration file
4. IF the Stack_Detector cannot identify any framework from configuration files, THEN THE Stack_Detector SHALL report the detected programming languages by mapping file extensions found in the repository to their corresponding languages (e.g., .py to Python, .go to Go, .rs to Rust, .java to Java, .ts to TypeScript, .js to JavaScript)
5. IF a configuration file is present but cannot be parsed, THEN THE Stack_Detector SHALL skip that file, continue processing remaining configuration files, and include a warning indicating which file could not be parsed

### Requirement 12: MCP Protocol Compliance

**User Story:** As a developer, I want the server to be fully compliant with the official MCP protocol, so that it works with all MCP-compatible clients without modification.

#### Acceptance Criteria

1. THE MCP_Server SHALL implement CallToolRequestSchema to handle incoming tool invocation requests and dispatch them to the corresponding Tool_Handler based on the tool name
2. THE MCP_Server SHALL implement ListToolsRequestSchema to respond to tool discovery requests with metadata for all registered tools, where each tool entry includes: name, description, and inputSchema as a valid JSON Schema object
3. THE MCP_Server SHALL communicate exclusively via stdio transport using the StdioServerTransport class from @modelcontextprotocol/sdk, with no non-protocol output written to stdout
4. THE MCP_Server SHALL return successful tool results as a content array where each element contains a type field set to "text" and a text field containing the response payload
5. IF a tool invocation request references an unknown tool name, THEN THE MCP_Server SHALL return a tool result with isError set to true and a content array containing an error message indicating the requested tool name is not registered
6. IF a Tool_Handler encounters an error during execution, THEN THE MCP_Server SHALL return a tool result with isError set to true and a content array containing an error message describing the failure, without exposing internal stack traces or implementation details

### Requirement 13: Configuration and Deployment

**User Story:** As a developer, I want the server to be configurable via environment variables and deployable via Docker, so that it can run in different environments without code changes.

#### Acceptance Criteria

1. THE MCP_Server SHALL read configuration values from environment variables including: LOG_LEVEL (valid values: debug, info, warn, error; default: info), CACHE_TTL (integer in seconds, range: 0 to 86400; default: 300), REQUEST_TIMEOUT (integer in milliseconds, range: 1000 to 120000; default: 30000), and MAX_RETRIES (integer, range: 0 to 10; default: 3)
2. THE MCP_Server SHALL provide a .env.example file documenting all supported environment variables with default values
3. THE MCP_Server SHALL include a Dockerfile that uses a multi-stage build based on Node.js 20 Alpine, excludes dev dependencies and source files from the final image, and installs only production dependencies
4. THE MCP_Server SHALL include npm scripts for: build (TypeScript compilation), dev (development with watch mode), start (production execution), and lint (code quality checks)
5. WHEN the MCP_Server is built, THE MCP_Server SHALL produce a single entry point JavaScript file that can be referenced as a command in MCP client configuration
6. IF an environment variable is set to a value outside its valid range or of an invalid type, THEN THE MCP_Server SHALL fail to start and output an error message indicating which variable is invalid and what values are accepted
7. IF an environment variable is not set, THEN THE MCP_Server SHALL use the documented default value for that variable

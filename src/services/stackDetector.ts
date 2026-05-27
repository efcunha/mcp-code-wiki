import type { DependencyFile, FrameworkInfo, StackInfo } from "../types/index.js";

/**
 * Mapping of dependency names to framework info, keyed by config file type.
 */
const PACKAGE_JSON_FRAMEWORKS: Record<string, string> = {
  react: "React",
  next: "Next.js",
  "@nestjs/core": "NestJS",
  express: "Express",
  "@angular/core": "Angular",
};

const REQUIREMENTS_TXT_FRAMEWORKS: Record<string, string> = {
  django: "Django",
  fastapi: "FastAPI",
};

/** File extension to language mapping for fallback detection. */
const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  ".py": "Python",
  ".go": "Go",
  ".rs": "Rust",
  ".java": "Java",
  ".ts": "TypeScript",
  ".js": "JavaScript",
};

interface StackDetector {
  detect(dependencyFiles: DependencyFile[], fileExtensions?: string[]): StackInfo;
}

/**
 * Parse package.json and extract matching frameworks with versions.
 */
function parsePackageJson(content: string): { frameworks: FrameworkInfo[]; languages: string[] } {
  const parsed = JSON.parse(content);
  const frameworks: FrameworkInfo[] = [];
  const languages: string[] = [];

  const allDeps: Record<string, string> = {
    ...(parsed.dependencies ?? {}),
    ...(parsed.devDependencies ?? {}),
  };

  for (const [depName, frameworkName] of Object.entries(PACKAGE_JSON_FRAMEWORKS)) {
    if (depName in allDeps) {
      const versionRaw = allDeps[depName];
      // Strip leading ^, ~, >=, etc. to get the version string
      const version = typeof versionRaw === "string" ? versionRaw.replace(/^[\^~>=<]*/, "") || null : null;
      frameworks.push({ name: frameworkName, version });
    }
  }

  return { frameworks, languages };
}

/**
 * Parse requirements.txt and extract matching frameworks with versions.
 * Format: package==version, package>=version, package~=version, or just package
 */
function parseRequirementsTxt(content: string): { frameworks: FrameworkInfo[]; languages: string[] } {
  const frameworks: FrameworkInfo[] = [];
  const lines = content.split("\n");

  for (const line of lines) {
    const trimmed = line.trim();
    // Skip comments and empty lines
    if (!trimmed || trimmed.startsWith("#")) continue;

    // Parse package name and optional version specifier
    const match = trimmed.match(/^([a-zA-Z0-9_.-]+)\s*(?:[=~!><]+\s*(.+))?$/);
    if (!match) continue;

    const packageName = match[1].toLowerCase();
    const version = match[2]?.trim() || null;

    for (const [depName, frameworkName] of Object.entries(REQUIREMENTS_TXT_FRAMEWORKS)) {
      if (packageName === depName.toLowerCase()) {
        frameworks.push({ name: frameworkName, version });
      }
    }
  }

  return { frameworks, languages: [] };
}

/**
 * Parse go.mod - presence indicates Go language/framework.
 */
function parseGoMod(content: string): { frameworks: FrameworkInfo[]; languages: string[] } {
  // Extract module version if present in go directive
  const goVersionMatch = content.match(/^go\s+(\S+)/m);
  const version = goVersionMatch ? goVersionMatch[1] : null;

  return {
    frameworks: [{ name: "Go", version }],
    languages: ["Go"],
  };
}

/**
 * Parse Cargo.toml - presence indicates Rust language/framework.
 */
function parseCargoToml(content: string): { frameworks: FrameworkInfo[]; languages: string[] } {
  // Try to extract version from [package] section
  const versionMatch = content.match(/^\s*version\s*=\s*"([^"]+)"/m);
  // We report Rust as a framework detected from Cargo.toml presence
  return {
    frameworks: [{ name: "Rust", version: null }],
    languages: ["Rust"],
  };
}

/**
 * Parse pom.xml for Spring Boot dependency.
 */
function parsePomXml(content: string): { frameworks: FrameworkInfo[]; languages: string[] } {
  const frameworks: FrameworkInfo[] = [];

  if (content.includes("spring-boot")) {
    // Try to extract Spring Boot version from parent or dependency
    const versionMatch = content.match(/<artifactId>spring-boot[^<]*<\/artifactId>\s*<version>([^<]+)<\/version>/);
    const parentVersionMatch = content.match(/<parent>[^]*?spring-boot[^]*?<version>([^<]+)<\/version>/);
    const version = versionMatch?.[1] ?? parentVersionMatch?.[1] ?? null;
    frameworks.push({ name: "Spring Boot", version });
  }

  return { frameworks, languages: [] };
}

/**
 * Parse build.gradle for Spring Boot dependency.
 */
function parseBuildGradle(content: string): { frameworks: FrameworkInfo[]; languages: string[] } {
  const frameworks: FrameworkInfo[] = [];

  // Check for spring-boot in dependencies or org.springframework.boot in plugins
  if (content.includes("spring-boot") || content.includes("springframework.boot")) {
    // Try to extract version from plugin or dependency declaration
    const pluginVersionMatch = content.match(/id\s+['"]org\.springframework\.boot['"]\s+version\s+['"]([^'"]+)['"]/);
    const versionMatch = content.match(/spring-boot[^'"]*['"]([^'"]*)['"]/);
    const version = pluginVersionMatch?.[1] ?? versionMatch?.[1] ?? null;
    frameworks.push({ name: "Spring Boot", version });
  }

  return { frameworks, languages: [] };
}

/**
 * Map of filename to parser function.
 */
const FILE_PARSERS: Record<string, (content: string) => { frameworks: FrameworkInfo[]; languages: string[] }> = {
  "package.json": parsePackageJson,
  "requirements.txt": parseRequirementsTxt,
  "go.mod": parseGoMod,
  "Cargo.toml": parseCargoToml,
  "pom.xml": parsePomXml,
  "build.gradle": parseBuildGradle,
};

/**
 * Detect languages from file extensions.
 */
function detectLanguagesFromExtensions(fileExtensions: string[]): string[] {
  const languages = new Set<string>();

  for (const ext of fileExtensions) {
    const normalizedExt = ext.startsWith(".") ? ext : `.${ext}`;
    const language = EXTENSION_LANGUAGE_MAP[normalizedExt];
    if (language) {
      languages.add(language);
    }
  }

  return [...languages];
}

/**
 * Detect languages implied by dependency files themselves.
 */
function detectLanguagesFromFiles(filenames: string[]): string[] {
  const languages = new Set<string>();

  for (const filename of filenames) {
    switch (filename) {
      case "requirements.txt":
        languages.add("Python");
        break;
      case "go.mod":
        languages.add("Go");
        break;
      case "Cargo.toml":
        languages.add("Rust");
        break;
      case "pom.xml":
      case "build.gradle":
        languages.add("Java");
        break;
      case "package.json":
        languages.add("JavaScript");
        break;
    }
  }

  return [...languages];
}

class StackDetectorImpl implements StackDetector {
  detect(dependencyFiles: DependencyFile[], fileExtensions?: string[]): StackInfo {
    const frameworks: FrameworkInfo[] = [];
    const warnings: string[] = [];
    const detectedLanguages = new Set<string>();

    for (const file of dependencyFiles) {
      const parser = FILE_PARSERS[file.filename];
      if (!parser) continue;

      try {
        const result = parser(file.content);
        for (const fw of result.frameworks) {
          // Avoid duplicates
          if (!frameworks.some((f) => f.name === fw.name)) {
            frameworks.push(fw);
          }
        }
        for (const lang of result.languages) {
          detectedLanguages.add(lang);
        }
      } catch {
        warnings.push(`Could not parse ${file.filename}`);
      }
    }

    // If no frameworks detected, fall back to language detection
    let languages: string[];
    if (frameworks.length === 0) {
      // Use file extensions if provided, otherwise infer from dependency file names
      if (fileExtensions && fileExtensions.length > 0) {
        languages = detectLanguagesFromExtensions(fileExtensions);
      } else {
        languages = detectLanguagesFromFiles(dependencyFiles.map((f) => f.filename));
      }
    } else {
      languages = [...detectedLanguages];
    }

    return { frameworks, languages, warnings };
  }
}

/**
 * Factory function to create a StackDetector instance.
 */
export function createStackDetector(): StackDetector {
  return new StackDetectorImpl();
}

export type { StackDetector };

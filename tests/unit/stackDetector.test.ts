import { describe, it, expect } from "vitest";
import { createStackDetector } from "../../src/services/stackDetector.js";
import type { DependencyFile } from "../../src/types/index.js";

describe("StackDetector", () => {
  const detector = createStackDetector();

  describe("package.json parsing", () => {
    it("detects React with version", () => {
      const files: DependencyFile[] = [
        {
          filename: "package.json",
          content: JSON.stringify({
            dependencies: { react: "^18.2.0" },
          }),
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "React", version: "18.2.0" }]);
      expect(result.warnings).toEqual([]);
    });

    it("detects Next.js from dependencies", () => {
      const files: DependencyFile[] = [
        {
          filename: "package.json",
          content: JSON.stringify({
            dependencies: { next: "14.0.0" },
          }),
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Next.js", version: "14.0.0" }]);
    });

    it("detects NestJS from @nestjs/core", () => {
      const files: DependencyFile[] = [
        {
          filename: "package.json",
          content: JSON.stringify({
            dependencies: { "@nestjs/core": "~10.3.0" },
          }),
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "NestJS", version: "10.3.0" }]);
    });

    it("detects Express from dependencies", () => {
      const files: DependencyFile[] = [
        {
          filename: "package.json",
          content: JSON.stringify({
            dependencies: { express: "^4.18.2" },
          }),
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Express", version: "4.18.2" }]);
    });

    it("detects Angular from @angular/core", () => {
      const files: DependencyFile[] = [
        {
          filename: "package.json",
          content: JSON.stringify({
            dependencies: { "@angular/core": "^17.0.0" },
          }),
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Angular", version: "17.0.0" }]);
    });

    it("detects multiple frameworks from same package.json", () => {
      const files: DependencyFile[] = [
        {
          filename: "package.json",
          content: JSON.stringify({
            dependencies: { react: "^18.2.0", next: "^14.0.0" },
          }),
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toHaveLength(2);
      expect(result.frameworks).toContainEqual({ name: "React", version: "18.2.0" });
      expect(result.frameworks).toContainEqual({ name: "Next.js", version: "14.0.0" });
    });

    it("detects frameworks from devDependencies", () => {
      const files: DependencyFile[] = [
        {
          filename: "package.json",
          content: JSON.stringify({
            devDependencies: { react: "^18.0.0" },
          }),
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "React", version: "18.0.0" }]);
    });
  });

  describe("requirements.txt parsing", () => {
    it("detects Django with version", () => {
      const files: DependencyFile[] = [
        {
          filename: "requirements.txt",
          content: "django==4.2.0\nrequests==2.31.0",
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Django", version: "4.2.0" }]);
    });

    it("detects FastAPI with version", () => {
      const files: DependencyFile[] = [
        {
          filename: "requirements.txt",
          content: "fastapi>=0.100.0\nuvicorn==0.23.0",
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "FastAPI", version: "0.100.0" }]);
    });

    it("detects Django without version", () => {
      const files: DependencyFile[] = [
        {
          filename: "requirements.txt",
          content: "django\nrequests",
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Django", version: null }]);
    });

    it("skips comments and empty lines", () => {
      const files: DependencyFile[] = [
        {
          filename: "requirements.txt",
          content: "# This is a comment\n\nfastapi==0.100.0\n# another comment",
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "FastAPI", version: "0.100.0" }]);
    });

    it("handles case-insensitive Django matching", () => {
      const files: DependencyFile[] = [
        {
          filename: "requirements.txt",
          content: "Django==4.2.0",
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Django", version: "4.2.0" }]);
    });
  });

  describe("go.mod parsing", () => {
    it("detects Go with version from go directive", () => {
      const files: DependencyFile[] = [
        {
          filename: "go.mod",
          content: "module github.com/user/project\n\ngo 1.21\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n)",
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Go", version: "1.21" }]);
      expect(result.languages).toContain("Go");
    });

    it("detects Go without version when go directive missing", () => {
      const files: DependencyFile[] = [
        {
          filename: "go.mod",
          content: "module github.com/user/project\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n)",
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Go", version: null }]);
    });
  });

  describe("Cargo.toml parsing", () => {
    it("detects Rust from Cargo.toml presence", () => {
      const files: DependencyFile[] = [
        {
          filename: "Cargo.toml",
          content: '[package]\nname = "my-project"\nversion = "0.1.0"\n\n[dependencies]\nserde = "1.0"',
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Rust", version: null }]);
      expect(result.languages).toContain("Rust");
    });
  });

  describe("pom.xml parsing", () => {
    it("detects Spring Boot with version from artifactId", () => {
      const files: DependencyFile[] = [
        {
          filename: "pom.xml",
          content: `<project>
  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>3.1.0</version>
  </parent>
</project>`,
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Spring Boot", version: "3.1.0" }]);
    });

    it("detects Spring Boot without extractable version", () => {
      const files: DependencyFile[] = [
        {
          filename: "pom.xml",
          content: `<project>
  <dependencies>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-web</artifactId>
    </dependency>
  </dependencies>
</project>`,
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Spring Boot", version: null }]);
    });
  });

  describe("build.gradle parsing", () => {
    it("detects Spring Boot with version from plugin", () => {
      const files: DependencyFile[] = [
        {
          filename: "build.gradle",
          content: `plugins {
    id 'org.springframework.boot' version '3.1.0'
    id 'java'
}`,
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Spring Boot", version: "3.1.0" }]);
    });

    it("detects Spring Boot without version", () => {
      const files: DependencyFile[] = [
        {
          filename: "build.gradle",
          content: `dependencies {
    implementation 'org.springframework.boot:spring-boot-starter-web'
}`,
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Spring Boot", version: null }]);
    });
  });

  describe("language fallback", () => {
    it("falls back to language detection from file extensions when no frameworks found", () => {
      const files: DependencyFile[] = [];
      const result = detector.detect(files, [".py", ".ts", ".js"]);
      expect(result.frameworks).toEqual([]);
      expect(result.languages).toContain("Python");
      expect(result.languages).toContain("TypeScript");
      expect(result.languages).toContain("JavaScript");
    });

    it("falls back to language detection from dependency file names when no extensions provided", () => {
      const files: DependencyFile[] = [
        {
          filename: "requirements.txt",
          content: "requests==2.31.0", // no framework match
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([]);
      expect(result.languages).toContain("Python");
    });

    it("does not fall back to language detection when frameworks are found", () => {
      const files: DependencyFile[] = [
        {
          filename: "package.json",
          content: JSON.stringify({ dependencies: { react: "^18.0.0" } }),
        },
      ];
      const result = detector.detect(files, [".py", ".go"]);
      expect(result.frameworks).toHaveLength(1);
      // Languages should not include Python/Go from extensions since frameworks were found
      expect(result.languages).not.toContain("Python");
      expect(result.languages).not.toContain("Go");
    });
  });

  describe("error handling", () => {
    it("skips unparseable package.json and adds warning", () => {
      const files: DependencyFile[] = [
        {
          filename: "package.json",
          content: "this is not valid json {{{",
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([]);
      expect(result.warnings).toContain("Could not parse package.json");
    });

    it("continues processing other files when one fails", () => {
      const files: DependencyFile[] = [
        {
          filename: "package.json",
          content: "invalid json",
        },
        {
          filename: "requirements.txt",
          content: "django==4.2.0",
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([{ name: "Django", version: "4.2.0" }]);
      expect(result.warnings).toContain("Could not parse package.json");
    });

    it("ignores unknown file types", () => {
      const files: DependencyFile[] = [
        {
          filename: "unknown.config",
          content: "some content",
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toEqual([]);
      expect(result.warnings).toEqual([]);
    });
  });

  describe("multiple dependency files", () => {
    it("detects frameworks from multiple file types", () => {
      const files: DependencyFile[] = [
        {
          filename: "package.json",
          content: JSON.stringify({ dependencies: { react: "^18.0.0" } }),
        },
        {
          filename: "requirements.txt",
          content: "django==4.2.0",
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toHaveLength(2);
      expect(result.frameworks).toContainEqual({ name: "React", version: "18.0.0" });
      expect(result.frameworks).toContainEqual({ name: "Django", version: "4.2.0" });
    });

    it("does not duplicate frameworks", () => {
      const files: DependencyFile[] = [
        {
          filename: "package.json",
          content: JSON.stringify({ dependencies: { react: "^18.0.0" } }),
        },
        {
          filename: "package.json",
          content: JSON.stringify({ dependencies: { react: "^18.0.0" } }),
        },
      ];
      const result = detector.detect(files);
      expect(result.frameworks).toHaveLength(1);
    });
  });
});

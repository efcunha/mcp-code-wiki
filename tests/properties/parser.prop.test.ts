import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { parserService } from '../../src/services/parser.js';

/**
 * Property-based tests for ParserService behavior.
 * Validates: Requirements 10.1, 10.2, 10.3, 10.4
 */

// Arbitrary for generating random strings including malformed HTML and binary-like data
const anyStringArb = fc.oneof(
  fc.string(),
  fc.string({ minLength: 0, maxLength: 0 }),
  // Malformed HTML with unclosed tags
  fc.string().map((s) => `<div><p>${s}`),
  fc.string().map((s) => `<html><body>${s}</div></span>`),
  // Invalid nesting
  fc.string().map((s) => `<p><div>${s}</div></p>`),
  // Binary-like data
  fc.uint8Array({ minLength: 0, maxLength: 100 }).map((arr) =>
    String.fromCharCode(...arr)
  ),
  // Empty and whitespace
  fc.constantFrom('', ' ', '\n', '\t', '\r\n'),
  // Valid HTML fragments
  fc.string().map((s) => `<html><head><title>Test</title></head><body><p>${s}</p></body></html>`),
  // Just tags with no content
  fc.constantFrom('<div></div>', '<br/>', '<!DOCTYPE html>', '<!-- comment -->')
);

// Arbitrary for generating code content with whitespace/indentation
const codeContentArb = fc.array(
  fc.tuple(
    fc.nat({ max: 8 }).map((n) => ' '.repeat(n)), // indentation
    fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789(){}[];=+-*/. '.split('')), {
      minLength: 1,
      maxLength: 50,
    })
  ).map(([indent, line]) => indent + line),
  { minLength: 1, maxLength: 10 }
).map((lines) => lines.join('\n'));

// Arbitrary for generating language names
const languageNameArb = fc.oneof(
  fc.constantFrom('javascript', 'typescript', 'python', 'rust', 'go', 'java', 'cpp', 'ruby', 'html', 'css'),
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-'.split('')), {
    minLength: 1,
    maxLength: 15,
  })
);

// Non-content element tags that should be removed
const nonContentElements = [
  'nav',
  'header',
  'footer',
  'script',
  'style',
] as const;

// Arbitrary for generating random text that won't appear in HTML tag names
const uniqueTextArb = fc.stringOf(
  fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('')),
  { minLength: 5, maxLength: 20 }
);

describe('Feature: codewiki-mcp, Property 6: HTML parser extracts content without throwing on any input', () => {
  /**
   * Validates: Requirements 10.1, 10.2
   *
   * For any HTML string (including malformed HTML with unclosed tags, invalid nesting,
   * or empty content), the ParserService SHALL return a valid ParsedDocument without
   * throwing an exception.
   */

  it('parseHtml never throws and always returns a valid ParsedDocument structure', () => {
    fc.assert(
      fc.property(anyStringArb, (input) => {
        // Should never throw
        const result = parserService.parseHtml(input);

        // Should always return an object with the expected shape
        expect(result).toBeDefined();
        expect(result).toHaveProperty('headings');
        expect(result).toHaveProperty('codeBlocks');
        expect(result).toHaveProperty('textContent');
        expect(result).toHaveProperty('sections');

        // headings should be an array
        expect(Array.isArray(result.headings)).toBe(true);

        // codeBlocks should be an array
        expect(Array.isArray(result.codeBlocks)).toBe(true);

        // textContent should be a string
        expect(typeof result.textContent).toBe('string');

        // sections should be an array
        expect(Array.isArray(result.sections)).toBe(true);

        // Each heading should have level (1-6) and text (string)
        for (const heading of result.headings) {
          expect(heading.level).toBeGreaterThanOrEqual(1);
          expect(heading.level).toBeLessThanOrEqual(6);
          expect(typeof heading.text).toBe('string');
        }

        // Each code block should have code (string) and language (string | null)
        for (const block of result.codeBlocks) {
          expect(typeof block.code).toBe('string');
          expect(block.language === null || typeof block.language === 'string').toBe(true);
        }

        // Each section should have heading, content, and codeBlocks
        for (const section of result.sections) {
          expect(section.heading).toBeDefined();
          expect(typeof section.content).toBe('string');
          expect(Array.isArray(section.codeBlocks)).toBe(true);
        }
      }),
      { numRuns: 100 }
    );
  });
});

describe('Feature: codewiki-mcp, Property 7: HTML parser preserves code block whitespace and detects language', () => {
  /**
   * Validates: Requirements 10.3
   *
   * For any HTML code block element, the ParserService SHALL preserve the original
   * whitespace, indentation, and line breaks in the extracted code. When the code
   * element has a class attribute matching `language-*` or `lang-*`, the detected
   * language SHALL be reported.
   */

  it('code blocks preserve original whitespace and indentation', () => {
    fc.assert(
      fc.property(codeContentArb, (codeContent) => {
        const html = `<html><body><pre><code>${escapeHtml(codeContent)}</code></pre></body></html>`;
        const result = parserService.parseHtml(html);

        expect(result.codeBlocks.length).toBeGreaterThanOrEqual(1);

        // The extracted code should preserve the original whitespace
        const extractedCode = result.codeBlocks[0].code;
        expect(extractedCode).toBe(codeContent);
      }),
      { numRuns: 100 }
    );
  });

  it('language is detected from language-* class attribute', () => {
    fc.assert(
      fc.property(
        codeContentArb,
        languageNameArb,
        (codeContent, language) => {
          const html = `<html><body><pre><code class="language-${language}">${escapeHtml(codeContent)}</code></pre></body></html>`;
          const result = parserService.parseHtml(html);

          expect(result.codeBlocks.length).toBeGreaterThanOrEqual(1);
          expect(result.codeBlocks[0].language).toBe(language);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('language is detected from lang-* class attribute', () => {
    fc.assert(
      fc.property(
        codeContentArb,
        languageNameArb,
        (codeContent, language) => {
          const html = `<html><body><pre><code class="lang-${language}">${escapeHtml(codeContent)}</code></pre></body></html>`;
          const result = parserService.parseHtml(html);

          expect(result.codeBlocks.length).toBeGreaterThanOrEqual(1);
          expect(result.codeBlocks[0].language).toBe(language);
        }
      ),
      { numRuns: 100 }
    );
  });
});

describe('Feature: codewiki-mcp, Property 8: HTML parser removes non-content elements', () => {
  /**
   * Validates: Requirements 10.4
   *
   * For any HTML document containing nav, header, footer, script, style, hidden,
   * metadata, or advertisement elements, none of the text content from those
   * elements SHALL appear in the parsed output.
   */

  it('text inside nav, header, footer, script, style elements does not appear in output', () => {
    fc.assert(
      fc.property(
        uniqueTextArb,
        fc.constantFrom(...nonContentElements),
        (uniqueText, tag) => {
          const html = `<html><body><${tag}>${uniqueText}</${tag}><p>visible content</p></body></html>`;
          const result = parserService.parseHtml(html);

          // The unique text from the non-content element should NOT appear in textContent
          expect(result.textContent).not.toContain(uniqueText);

          // It should also not appear in any section content
          for (const section of result.sections) {
            expect(section.content).not.toContain(uniqueText);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it('text inside hidden elements does not appear in output', () => {
    fc.assert(
      fc.property(uniqueTextArb, (uniqueText) => {
        const html = `<html><body><div hidden>${uniqueText}</div><div aria-hidden="true">${uniqueText}2</div><p>visible</p></body></html>`;
        const result = parserService.parseHtml(html);

        expect(result.textContent).not.toContain(uniqueText);
      }),
      { numRuns: 100 }
    );
  });

  it('text inside advertisement elements does not appear in output', () => {
    fc.assert(
      fc.property(uniqueTextArb, (uniqueText) => {
        const html = `<html><body><div class="ad">${uniqueText}</div><div class="advertisement">${uniqueText}AD</div><p>visible</p></body></html>`;
        const result = parserService.parseHtml(html);

        expect(result.textContent).not.toContain(uniqueText);
        expect(result.textContent).not.toContain(uniqueText + 'AD');
      }),
      { numRuns: 100 }
    );
  });

  it('text inside metadata elements does not appear in output', () => {
    fc.assert(
      fc.property(uniqueTextArb, (uniqueText) => {
        const html = `<html><head><meta name="description" content="${uniqueText}"></head><body><p>visible</p></body></html>`;
        const result = parserService.parseHtml(html);

        // Meta content attributes should not appear in text output
        expect(result.textContent).not.toContain(uniqueText);
      }),
      { numRuns: 100 }
    );
  });
});

/**
 * Helper to escape HTML special characters in code content
 * so that the generated HTML is well-formed around the code.
 */
function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

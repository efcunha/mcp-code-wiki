import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import type { ParsedDocument, Heading, CodeBlock, Section } from '../types/index.js';

/**
 * Selectors for elements that should be removed before content extraction.
 * Includes navigation, scripts, styles, hidden elements, metadata, and ads.
 */
const NON_CONTENT_SELECTORS = [
  'nav',
  'header',
  'footer',
  'script',
  'style',
  'noscript',
  '[aria-hidden="true"]',
  '[style*="display:none"]',
  '[style*="display: none"]',
  '[hidden]',
  'meta',
  'link',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '.ad',
  '.ads',
  '.advertisement',
  '[class*="advert"]',
  '[id*="advert"]',
  '[class*="sponsor"]',
  '[data-ad]',
  '[data-ads]',
].join(', ');

/**
 * Detects the programming language from a code element's class attribute.
 * Supports `language-*` and `lang-*` class patterns.
 */
function detectLanguage($el: cheerio.Cheerio<Element>): string | null {
  const classAttr = $el.attr('class') || '';
  const classes = classAttr.split(/\s+/);

  for (const cls of classes) {
    const langMatch = cls.match(/^(?:language-|lang-)(.+)$/);
    if (langMatch) {
      return langMatch[1];
    }
  }

  return null;
}

/**
 * Parses an HTML string into a cheerio instance after removing non-content elements.
 * Returns null if the input is not a usable string.
 */
function loadAndClean(html: string): cheerio.CheerioAPI | null {
  if (typeof html !== 'string') {
    return null;
  }

  try {
    const $ = cheerio.load(html);
    $(NON_CONTENT_SELECTORS).remove();
    return $;
  } catch {
    return null;
  }
}

/**
 * Creates an empty ParsedDocument for cases where no content can be extracted.
 */
function emptyDocument(): ParsedDocument {
  return {
    headings: [],
    codeBlocks: [],
    textContent: '',
    sections: [],
  };
}

/**
 * Extracts headings (h1-h6) from a cheerio instance, preserving document order.
 */
function extractHeadingsFromDom($: cheerio.CheerioAPI): Heading[] {
  const headings: Heading[] = [];

  $('h1, h2, h3, h4, h5, h6').each((_i, el) => {
    const tagName = (el as Element).tagName?.toLowerCase() || '';
    const level = parseInt(tagName.replace('h', ''), 10);
    const text = $(el).text().trim();

    if (!isNaN(level) && level >= 1 && level <= 6 && text.length > 0) {
      headings.push({ level, text });
    }
  });

  return headings;
}

/**
 * Extracts code blocks from a cheerio instance, preserving whitespace and detecting language.
 */
function extractCodeBlocksFromDom($: cheerio.CheerioAPI): CodeBlock[] {
  const codeBlocks: CodeBlock[] = [];

  $('pre code, pre').each((_i, el) => {
    const $el = $(el);
    const tagName = (el as Element).tagName?.toLowerCase() || '';

    // If this is a <pre> that contains a <code>, skip it (we'll handle the <code> inside)
    if (tagName === 'pre' && $el.find('code').length > 0) {
      return;
    }

    // For <code> inside <pre>, or standalone <pre>
    let language: string | null = null;

    if (tagName === 'code') {
      language = detectLanguage($el);
      // Also check parent <pre> for language class
      if (!language) {
        language = detectLanguage($el.parent());
      }
    } else {
      // standalone <pre> without <code>
      language = detectLanguage($el);
    }

    // Use .text() to get content preserving whitespace structure from cheerio
    const code = $el.text();

    if (code.length > 0) {
      codeBlocks.push({ code, language });
    }
  });

  return codeBlocks;
}

/**
 * Extracts text content from a cheerio instance, excluding code blocks.
 */
function extractTextContentFromDom($: cheerio.CheerioAPI): string {
  // Clone to avoid mutating the original
  const $clone = cheerio.load($.html() || '');
  // Remove code blocks from the clone for text extraction
  $clone('pre').remove();
  $clone('code').remove();

  const text = $clone('body').text() || $clone.root().text() || '';
  // Normalize whitespace: collapse multiple spaces/newlines into single spaces
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Builds sections from headings and the content between them.
 */
function buildSections($: cheerio.CheerioAPI, headings: Heading[]): Section[] {
  if (headings.length === 0) {
    return [];
  }

  const sections: Section[] = [];
  const headingElements = $('h1, h2, h3, h4, h5, h6').toArray();

  for (let i = 0; i < headingElements.length; i++) {
    const headingEl = headingElements[i];
    const $heading = $(headingEl);
    const tagName = (headingEl as Element).tagName?.toLowerCase() || '';
    const level = parseInt(tagName.replace('h', ''), 10);
    const text = $heading.text().trim();

    if (isNaN(level) || level < 1 || level > 6 || text.length === 0) {
      continue;
    }

    // Collect content between this heading and the next heading
    const contentParts: string[] = [];
    const sectionCodeBlocks: CodeBlock[] = [];

    let $next = $heading.next();
    while ($next.length > 0) {
      const nextTag = ($next[0] as Element).tagName?.toLowerCase() || '';
      // Stop at the next heading
      if (/^h[1-6]$/.test(nextTag)) {
        break;
      }

      // Check for code blocks in this element
      if (nextTag === 'pre') {
        const $code = $next.find('code');
        if ($code.length > 0) {
          const language = detectLanguage($code) || detectLanguage($next);
          const code = $code.text();
          if (code.length > 0) {
            sectionCodeBlocks.push({ code, language });
          }
        } else {
          const language = detectLanguage($next);
          const code = $next.text();
          if (code.length > 0) {
            sectionCodeBlocks.push({ code, language });
          }
        }
      } else {
        const partText = $next.text().trim();
        if (partText.length > 0) {
          contentParts.push(partText);
        }
      }

      $next = $next.next();
    }

    sections.push({
      heading: { level, text },
      content: contentParts.join(' ').replace(/\s+/g, ' ').trim(),
      codeBlocks: sectionCodeBlocks,
    });
  }

  return sections;
}

/**
 * ParserService implementation using cheerio.
 * Parses HTML responses from Code Wiki into structured data.
 * Handles malformed HTML gracefully and never throws.
 */
export const parserService = {
  /**
   * Parses HTML into a full ParsedDocument with headings, code blocks, text, and sections.
   */
  parseHtml(html: string): ParsedDocument {
    const $ = loadAndClean(html);
    if (!$) {
      return emptyDocument();
    }

    try {
      const headings = extractHeadingsFromDom($);
      const codeBlocks = extractCodeBlocksFromDom($);
      const textContent = extractTextContentFromDom($);
      const sections = buildSections($, headings);

      return { headings, codeBlocks, textContent, sections };
    } catch {
      return emptyDocument();
    }
  },

  /**
   * Extracts code blocks from HTML, preserving whitespace and detecting language.
   */
  extractCodeBlocks(html: string): CodeBlock[] {
    const $ = loadAndClean(html);
    if (!$) {
      return [];
    }

    try {
      return extractCodeBlocksFromDom($);
    } catch {
      return [];
    }
  },

  /**
   * Extracts headings (h1-h6) from HTML, preserving hierarchy.
   */
  extractHeadings(html: string): Heading[] {
    const $ = loadAndClean(html);
    if (!$) {
      return [];
    }

    try {
      return extractHeadingsFromDom($);
    } catch {
      return [];
    }
  },

  /**
   * Extracts text content from HTML, excluding code blocks and non-content elements.
   */
  extractTextContent(html: string): string {
    const $ = loadAndClean(html);
    if (!$) {
      return '';
    }

    try {
      return extractTextContentFromDom($);
    } catch {
      return '';
    }
  },
};

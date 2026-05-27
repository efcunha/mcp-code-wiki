import { describe, it, expect } from 'vitest';
import { parserService } from '../../src/services/parser.js';

describe('ParserService', () => {
  describe('parseHtml', () => {
    it('returns empty document for empty string', () => {
      const result = parserService.parseHtml('');
      expect(result).toEqual({
        headings: [],
        codeBlocks: [],
        textContent: '',
        sections: [],
      });
    });

    it('returns empty document for non-string input', () => {
      const result = parserService.parseHtml(null as unknown as string);
      expect(result).toEqual({
        headings: [],
        codeBlocks: [],
        textContent: '',
        sections: [],
      });
    });

    it('extracts headings, code blocks, text, and sections from valid HTML', () => {
      const html = `
        <html><body>
          <h1>Title</h1>
          <p>Some paragraph text.</p>
          <pre><code class="language-python">print("hello")</code></pre>
          <h2>Subtitle</h2>
          <p>More text here.</p>
        </body></html>
      `;
      const result = parserService.parseHtml(html);

      expect(result.headings).toEqual([
        { level: 1, text: 'Title' },
        { level: 2, text: 'Subtitle' },
      ]);
      expect(result.codeBlocks).toEqual([
        { code: 'print("hello")', language: 'python' },
      ]);
      expect(result.textContent).toContain('Some paragraph text');
      expect(result.textContent).toContain('More text here');
      expect(result.sections.length).toBe(2);
      expect(result.sections[0].heading.text).toBe('Title');
      expect(result.sections[1].heading.text).toBe('Subtitle');
    });

    it('handles malformed HTML without throwing', () => {
      const html = '<div><p>Unclosed paragraph<h1>Heading</h1><span>text</div>';
      const result = parserService.parseHtml(html);
      expect(result.headings).toEqual([{ level: 1, text: 'Heading' }]);
      expect(result.textContent).toContain('Unclosed paragraph');
    });

    it('removes non-content elements', () => {
      const html = `
        <html><body>
          <nav><a href="/">Home</a></nav>
          <header><h1>Site Header</h1></header>
          <main>
            <h1>Real Content</h1>
            <p>Actual text.</p>
          </main>
          <footer>Footer info</footer>
          <script>alert("xss")</script>
          <style>.hidden { display: none; }</style>
        </body></html>
      `;
      const result = parserService.parseHtml(html);

      expect(result.textContent).not.toContain('Home');
      expect(result.textContent).not.toContain('Site Header');
      expect(result.textContent).not.toContain('Footer info');
      expect(result.textContent).not.toContain('alert');
      expect(result.textContent).not.toContain('.hidden');
      expect(result.textContent).toContain('Actual text');
      expect(result.headings).toEqual([{ level: 1, text: 'Real Content' }]);
    });

    it('removes hidden elements', () => {
      const html = `
        <div>
          <p aria-hidden="true">Hidden from screen readers</p>
          <p style="display:none">Invisible</p>
          <p hidden>Also hidden</p>
          <p>Visible content</p>
        </div>
      `;
      const result = parserService.parseHtml(html);

      expect(result.textContent).not.toContain('Hidden from screen readers');
      expect(result.textContent).not.toContain('Invisible');
      expect(result.textContent).not.toContain('Also hidden');
      expect(result.textContent).toContain('Visible content');
    });

    it('removes advertisement containers', () => {
      const html = `
        <div>
          <div class="advertisement">Buy now!</div>
          <div class="ad">Ad content</div>
          <div data-ad="true">Sponsored</div>
          <p>Real content here.</p>
        </div>
      `;
      const result = parserService.parseHtml(html);

      expect(result.textContent).not.toContain('Buy now');
      expect(result.textContent).not.toContain('Ad content');
      expect(result.textContent).not.toContain('Sponsored');
      expect(result.textContent).toContain('Real content here');
    });
  });

  describe('extractCodeBlocks', () => {
    it('returns empty array for empty string', () => {
      expect(parserService.extractCodeBlocks('')).toEqual([]);
    });

    it('extracts code blocks with language detection from language-* class', () => {
      const html = '<pre><code class="language-javascript">const x = 1;</code></pre>';
      const result = parserService.extractCodeBlocks(html);
      expect(result).toEqual([{ code: 'const x = 1;', language: 'javascript' }]);
    });

    it('extracts code blocks with language detection from lang-* class', () => {
      const html = '<pre><code class="lang-ts">type A = string;</code></pre>';
      const result = parserService.extractCodeBlocks(html);
      expect(result).toEqual([{ code: 'type A = string;', language: 'ts' }]);
    });

    it('returns null language when no language class present', () => {
      const html = '<pre><code>plain code</code></pre>';
      const result = parserService.extractCodeBlocks(html);
      expect(result).toEqual([{ code: 'plain code', language: null }]);
    });

    it('preserves whitespace and indentation', () => {
      const code = '  function hello() {\n    return "world";\n  }';
      const html = `<pre><code class="language-js">${code}</code></pre>`;
      const result = parserService.extractCodeBlocks(html);
      expect(result[0].code).toBe(code);
    });

    it('preserves line breaks', () => {
      const html = '<pre><code>line1\nline2\nline3</code></pre>';
      const result = parserService.extractCodeBlocks(html);
      expect(result[0].code).toBe('line1\nline2\nline3');
    });

    it('extracts multiple code blocks', () => {
      const html = `
        <pre><code class="language-python">print("a")</code></pre>
        <pre><code class="language-ruby">puts "b"</code></pre>
      `;
      const result = parserService.extractCodeBlocks(html);
      expect(result.length).toBe(2);
      expect(result[0].language).toBe('python');
      expect(result[1].language).toBe('ruby');
    });

    it('detects language from parent pre element', () => {
      const html = '<pre class="language-go"><code>fmt.Println("hi")</code></pre>';
      const result = parserService.extractCodeBlocks(html);
      expect(result[0].language).toBe('go');
    });

    it('handles standalone pre without code element', () => {
      const html = '<pre>standalone preformatted text</pre>';
      const result = parserService.extractCodeBlocks(html);
      expect(result).toEqual([{ code: 'standalone preformatted text', language: null }]);
    });
  });

  describe('extractHeadings', () => {
    it('returns empty array for empty string', () => {
      expect(parserService.extractHeadings('')).toEqual([]);
    });

    it('extracts all heading levels', () => {
      const html = `
        <h1>Level 1</h1>
        <h2>Level 2</h2>
        <h3>Level 3</h3>
        <h4>Level 4</h4>
        <h5>Level 5</h5>
        <h6>Level 6</h6>
      `;
      const result = parserService.extractHeadings(html);
      expect(result).toEqual([
        { level: 1, text: 'Level 1' },
        { level: 2, text: 'Level 2' },
        { level: 3, text: 'Level 3' },
        { level: 4, text: 'Level 4' },
        { level: 5, text: 'Level 5' },
        { level: 6, text: 'Level 6' },
      ]);
    });

    it('preserves document order', () => {
      const html = '<h3>Third</h3><h1>First</h1><h2>Second</h2>';
      const result = parserService.extractHeadings(html);
      expect(result).toEqual([
        { level: 3, text: 'Third' },
        { level: 1, text: 'First' },
        { level: 2, text: 'Second' },
      ]);
    });

    it('skips empty headings', () => {
      const html = '<h1></h1><h2>Valid</h2><h3>   </h3>';
      const result = parserService.extractHeadings(html);
      expect(result).toEqual([{ level: 2, text: 'Valid' }]);
    });

    it('does not include headings from removed non-content elements', () => {
      const html = '<nav><h1>Nav Heading</h1></nav><h2>Content Heading</h2>';
      const result = parserService.extractHeadings(html);
      expect(result).toEqual([{ level: 2, text: 'Content Heading' }]);
    });
  });

  describe('extractTextContent', () => {
    it('returns empty string for empty input', () => {
      expect(parserService.extractTextContent('')).toBe('');
    });

    it('extracts text from paragraphs', () => {
      const html = '<p>Hello world</p><p>Second paragraph</p>';
      const result = parserService.extractTextContent(html);
      expect(result).toContain('Hello world');
      expect(result).toContain('Second paragraph');
    });

    it('normalizes whitespace', () => {
      const html = '<p>  Multiple   spaces   here  </p>';
      const result = parserService.extractTextContent(html);
      expect(result).toBe('Multiple spaces here');
    });

    it('excludes code block content', () => {
      const html = '<p>Text before</p><pre><code>code here</code></pre><p>Text after</p>';
      const result = parserService.extractTextContent(html);
      expect(result).toContain('Text before');
      expect(result).toContain('Text after');
      expect(result).not.toContain('code here');
    });

    it('excludes non-content elements', () => {
      const html = '<nav>Navigation</nav><p>Content</p><script>var x;</script>';
      const result = parserService.extractTextContent(html);
      expect(result).not.toContain('Navigation');
      expect(result).not.toContain('var x');
      expect(result).toContain('Content');
    });

    it('handles non-string input gracefully', () => {
      expect(parserService.extractTextContent(undefined as unknown as string)).toBe('');
      expect(parserService.extractTextContent(123 as unknown as string)).toBe('');
    });
  });

  describe('robustness', () => {
    it('handles deeply nested malformed HTML', () => {
      const html = '<div>'.repeat(100) + '<p>Deep content</p>' + '</div>'.repeat(50);
      const result = parserService.parseHtml(html);
      expect(result.textContent).toContain('Deep content');
    });

    it('handles HTML with only non-content elements', () => {
      const html = '<nav>Nav</nav><script>code</script><style>css</style>';
      const result = parserService.parseHtml(html);
      expect(result).toEqual({
        headings: [],
        codeBlocks: [],
        textContent: '',
        sections: [],
      });
    });

    it('handles HTML with special characters', () => {
      const html = '<p>Special chars: &amp; &lt; &gt; &quot;</p>';
      const result = parserService.extractTextContent(html);
      expect(result).toContain('&');
      expect(result).toContain('<');
      expect(result).toContain('>');
    });

    it('handles very large HTML without crashing', () => {
      const html = '<p>' + 'x'.repeat(10000) + '</p>';
      const result = parserService.parseHtml(html);
      expect(result.textContent.length).toBeGreaterThan(0);
    });
  });
});

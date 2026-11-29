import { describe, expect, it } from 'vitest';
import { renderMarkdown, extractToc } from '@/lib/markdown';

describe('renderMarkdown', () => {
  it('renders headings with slugged ids', () => {
    const html = renderMarkdown('# Title One\n\n## Sub Section');
    expect(html).toContain('<h1 id="title-one"');
    expect(html).toContain('>Title One</h1>');
    expect(html).toContain('<h2 id="sub-section"');
    expect(html).toContain('>Sub Section</h2>');
    expect(html).toContain('class="md-h md-h1"');
  });

  it('renders paragraphs, emphasis, code and lists', () => {
    const html = renderMarkdown('Some **bold** and *italic* and `code`.\n\n- one\n- two\n\n1. first\n2. second');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>italic</em>');
    expect(html).toContain('<code>code</code>');
    expect(html).toContain('<ul class="md-list">');
    expect(html).toContain('<li>one</li>');
    expect(html).toContain('<ol class="md-list">');
  });

  it('renders fenced code blocks without interpreting their contents', () => {
    const html = renderMarkdown('```ts\nconst x = "<script>alert(1)</script>";\n```');
    expect(html).toContain('<pre');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('renders tables', () => {
    const html = renderMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |');
    expect(html).toContain('<table');
    expect(html).toContain('<th>a</th>');
    expect(html).toContain('<td>1</td>');
  });

  it('renders blockquotes and horizontal rules', () => {
    const html = renderMarkdown('> quoted\n\n---\n');
    expect(html).toContain('<blockquote');
    expect(html).toContain('<hr');
  });

  describe('escaping (the security property that matters)', () => {
    it('escapes raw HTML in body text', () => {
      const html = renderMarkdown('Hello <script>alert(1)</script> <img src=x onerror=alert(1)>');
      // No live element may survive: the markup becomes inert text.
      expect(html).not.toContain('<script>');
      expect(html).not.toContain('<img');
      expect(html).not.toMatch(/<\s*onerror/i);
      expect(html).toContain('&lt;script&gt;');
      expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    });

    it('escapes HTML inside headings, list items and table cells', () => {
      const html = renderMarkdown('# <img src=x onerror=alert(1)>\n\n- <script>x</script>\n\n| <b>h</b> |\n| --- |\n| <i>c</i> |');
      expect(html).not.toContain('<img');
      expect(html).not.toContain('<script>');
      expect(html).not.toContain('<b>h</b>');
    });

    it('refuses javascript: and data: link targets', () => {
      const html = renderMarkdown('[click](javascript:alert(1)) and [file](data:text/html;base64,PHNjcmlwdD4=)');
      expect(html).not.toContain('href="javascript:');
      expect(html).not.toContain('href="data:text/html');
    });

    it('keeps safe relative links', () => {
      const html = renderMarkdown('[docs](/docs/api)');
      expect(html).toContain('href="/docs/api"');
    });

    it('marks external links as no-opener and honours the allowExternalLinks option', () => {
      const html = renderMarkdown('[ext](https://example.com)');
      expect(html).toContain('href="https://example.com"');
      expect(html).toContain('rel=');
      expect(html).toContain('noopener');
      const explicit = renderMarkdown('[ext](https://example.com)', { allowExternalLinks: true });
      expect(explicit).toContain('href="https://example.com"');
    });

    it('never lets a crafted link target break out of its attribute', () => {
      const html = renderMarkdown('[x](/a" onmouseover="alert(1))');
      // Either the link is not produced at all, or the quote is escaped — in no
      // case may a raw attribute boundary survive.
      const anchor = html.match(/<a\s[^>]*>/);
      if (anchor) {
        expect(anchor[0]).not.toContain('onmouseover');
        expect(anchor[0]).not.toMatch(/href="[^"]*"/.source.replace('href="[^"]*"', 'href="[^"]*"\s'));
      }
      expect(html).not.toMatch(/<a[^>]+href="[^"]*"[^>]*onmouseover/i);
    });
  });
});

describe('extractToc', () => {
  it('collects h2 and h3 headings with slugs', () => {
    const toc = extractToc('# Title\n\n## Section A\n\n### Nested\n\n## Section B');
    expect(toc.map((t) => t.text)).toEqual(['Section A', 'Nested', 'Section B']);
    expect(toc.map((t) => t.slug)).toEqual(['section-a', 'nested', 'section-b']);
    expect(toc.map((t) => t.level)).toEqual([2, 3, 2]);
  });

  it('ignores headings inside fenced code blocks', () => {
    const toc = extractToc('## Real\n\n```\n## Not a heading\n```\n\n## Also real');
    expect(toc.map((t) => t.text)).toEqual(['Real', 'Also real']);
  });

  it('returns an empty list for a document without sub-headings', () => {
    expect(extractToc('# Only a title\n\nBody text.')).toEqual([]);
  });
});

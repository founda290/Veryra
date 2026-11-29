// Minimal, dependency-free Markdown → HTML renderer for in-app documentation.
// All input text is HTML-escaped before emission, so rendered docs cannot inject
// markup or scripts. Supports the subset the repository docs use: headings,
// paragraphs, emphasis, inline code, links, lists, task lists, code fences,
// blockquotes, tables and horizontal rules.
export interface RenderOptions {
  /** Allow absolute http(s) links; relative links always allowed. */ allowExternalLinks?: boolean;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function safeHref(href: string, opts: RenderOptions): string | null {
  const h = href.trim();
  if (!h) return null;
  if (/^(javascript|data|vbscript|file):/i.test(h)) return null;
  if (/^https?:\/\//i.test(h)) return opts.allowExternalLinks === false ? null : esc(h);
  if (/^mailto:/i.test(h)) return esc(h);
  return esc(h); // relative or anchor
}

function inline(text: string, opts: RenderOptions): string {
  let out = esc(text);
  // inline code first (protect its contents from further formatting)
  const codes: string[] = [];
  out = out.replace(/`([^`]+)`/g, (_m, c: string) => {
    codes.push(c);
    return `\u0000${codes.length - 1}\u0000`;
  });
  // links [label](href)
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => {
    const safe = safeHref(href, opts);
    if (!safe) return label;
    const external = /^https?:\/\//i.test(href);
    return `<a href="${safe}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`;
  });
  // autolinks
  out = out.replace(/(^|[\s(])((?:https?:\/\/)[^\s<)]+[^\s<).,;:])/g, (_m, pre: string, url: string) => {
    const safe = safeHref(url, opts);
    return safe ? `${pre}<a href="${safe}" target="_blank" rel="noopener noreferrer">${url}</a>` : `${pre}${url}`;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  out = out.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => `<code>${codes[Number(i)]}</code>`);
  return out;
}

export function renderMarkdown(source: string, opts: RenderOptions = {}): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const html: string[] = [];
  let i = 0;
  let headingCount = 0;

  const slug = (t: string) =>
    t
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-');

  while (i < lines.length) {
    const line = lines[i];

    // fenced code
    const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)\s*$/);
    if (fence) {
      const marker = fence[1];
      const lang = fence[2] || '';
      const buf: string[] = [];
      i++;
      while (i < lines.length && !new RegExp(`^\\s*${marker}`).test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      i++; // closing fence
      html.push(`<pre class="md-pre"${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }

    // table
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const parseRow = (r: string) =>
        r
          .replace(/^\s*\|/, '')
          .replace(/\|\s*$/, '')
          .split('|')
          .map((c) => c.trim());
      const header = parseRow(line);
      const aligns = parseRow(lines[i + 1]).map((c) =>
        c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : '',
      );
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      const th = header.map((h, ci) => `<th${aligns[ci] ? ` style="text-align:${aligns[ci]}"` : ''}>${inline(h, opts)}</th>`).join('');
      const trs = rows
        .map(
          (r) =>
            `<tr>${header.map((_h, ci) => `<td${aligns[ci] ? ` style="text-align:${aligns[ci]}"` : ''}>${inline(r[ci] ?? '', opts)}</td>`).join('')}</tr>`,
        )
        .join('');
      html.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table></div>`);
      continue;
    }

    // heading
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2].trim();
      headingCount++;
      html.push(`<h${level} id="${slug(text)}" class="md-h md-h${level}">${inline(text, opts)}</h${level}>`);
      i++;
      continue;
    }

    // hr
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) {
      html.push('<hr class="md-hr" />');
      i++;
      continue;
    }

    // blockquote
    if (/^\s*>/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      html.push(`<blockquote class="md-quote">${renderMarkdown(buf.join('\n'), opts)}</blockquote>`);
      continue;
    }

    // list (ordered / unordered / task)
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
        let content = lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, '');
        i++;
        // continuation lines (indented, not a new item)
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
          content += `\n${lines[i].trim()}`;
          i++;
        }
        const task = content.match(/^\[([ xX])\]\s*(.*)$/s);
        if (task) {
          const checked = task[1].toLowerCase() === 'x';
          items.push(
            `<li class="md-task"><span class="md-checkbox" aria-hidden="true">${checked ? '✓' : ''}</span><span${checked ? ' class="md-done"' : ''}>${inline(task[2], opts)}</span></li>`,
          );
        } else {
          items.push(`<li>${inline(content, opts)}</li>`);
        }
      }
      html.push(`<${ordered ? 'ol' : 'ul'} class="md-list">${items.join('')}</${ordered ? 'ol' : 'ul'}>`);
      continue;
    }

    // blank
    if (!line.trim()) {
      i++;
      continue;
    }

    // paragraph
    const buf: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(#{1,6}\s|>|```|~~~|([-*+]|\d+[.)])\s)/.test(lines[i]) &&
      !/^\s*([-*_])\s*(\1\s*){2,}$/.test(lines[i])
    ) {
      buf.push(lines[i]);
      i++;
    }
    html.push(`<p class="md-p">${inline(buf.join(' '), opts)}</p>`);
  }

  void headingCount;
  return html.join('\n');
}

/** Table of contents from headings (h2/h3 only) — used by the docs reader. */
export function extractToc(source: string): { level: number; text: string; slug: string }[] {
  const out: { level: number; text: string; slug: string }[] = [];
  let inFence = false;
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = line.match(/^(#{2,3})\s+(.*)$/);
    if (m) {
      const text = m[2].trim().replace(/`/g, '');
      out.push({
        level: m[1].length,
        text,
        slug: text
          .toLowerCase()
          .replace(/[^a-z0-9\s-]/g, '')
          .trim()
          .replace(/\s+/g, '-'),
      });
    }
  }
  return out;
}

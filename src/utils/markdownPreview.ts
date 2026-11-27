import DOMPurify from 'dompurify';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function stripYamlFrontmatter(markdown: string): {
  frontmatter: Record<string, string>;
  body: string;
} {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, body: markdown };
  }
  const frontmatter: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const colonIdx = line.indexOf(':');
    if (colonIdx > 0) {
      const k = line.slice(0, colonIdx).trim();
      const v = line.slice(colonIdx + 1).trim().replace(/^"(.*)"$/, '$1');
      frontmatter[k] = v;
    }
  }
  return { frontmatter, body: match[2] };
}

function renderInlineMarkdown(
  text: string,
  folderName: string,
  localAssetUrls?: Record<string, string>
): string {
  let out = escapeHtml(text);

  // Images: ![alt](./assets/img_01.jpg) -> resolve locally!
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt: string, rawSrc: string) => {
    const trimmedSrc = rawSrc.trim().replace(/^&quot;|&quot;$/g, '');
    let finalSrc = trimmedSrc;
    if (trimmedSrc.startsWith('./assets/')) {
      const file = trimmedSrc.slice('./assets/'.length);
      if (localAssetUrls && localAssetUrls[file]) {
        finalSrc = localAssetUrls[file];
      } else {
        finalSrc = `/api/clips/${encodeURIComponent(folderName)}/assets/${encodeURIComponent(file)}`;
      }
    } else if (!/^https?:\/\//i.test(trimmedSrc)) {
      finalSrc = '';
    }
    if (!finalSrc) {
      return `<span>[${alt || 'Hình ảnh'}]</span>`;
    }
    return `<img src="${escapeHtml(finalSrc)}" alt="${alt}" referrerpolicy="no-referrer" loading="lazy" />`;
  });

  // Links: [label](url)
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

  // Inline code
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bold
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');

  return out;
}

export function renderOfflineMarkdownToHtml(
  markdown: string,
  folderName: string,
  localAssetUrls?: Record<string, string>
): string {
  const { body } = stripYamlFrontmatter(markdown);
  const lines = body.split(/\r?\n/);
  const htmlBlocks: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      htmlBlocks.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      i += 1;
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      htmlBlocks.push('<hr />');
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      htmlBlocks.push(
        `<h${level}>${renderInlineMarkdown(headingMatch[2], folderName, localAssetUrls)}</h${level}>`
      );
      i += 1;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      htmlBlocks.push(
        `<blockquote>${renderInlineMarkdown(quoteLines.join(' '), folderName, localAssetUrls)}</blockquote>`
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(
          `<li>${renderInlineMarkdown(lines[i].replace(/^\s*[-*+]\s+/, ''), folderName, localAssetUrls)}</li>`
        );
        i += 1;
      }
      htmlBlocks.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(
          `<li>${renderInlineMarkdown(lines[i].replace(/^\s*\d+\.\s+/, ''), folderName, localAssetUrls)}</li>`
        );
        i += 1;
      }
      htmlBlocks.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (collect consecutive non-empty plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('>') &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    htmlBlocks.push(
      `<p>${renderInlineMarkdown(paraLines.join(' '), folderName, localAssetUrls)}</p>`
    );
  }

  return DOMPurify.sanitize(htmlBlocks.join('\n'), {
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'style'],
    ADD_ATTR: ['referrerpolicy', 'loading', 'target', 'rel'],
  });
}

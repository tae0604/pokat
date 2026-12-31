import { marked, type Tokens } from 'marked';
import DOMPurify from 'dompurify';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const NUMERIC_CELL_RE =
  /^[+-]?[\$₩€£]?[\d,]+(\.\d+)?\s*(%|원|만|억|분|초|시간|일|개|건|GB|MB|KB|ms|fps|px)?$/i;

function isSafeHref(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) return trimmed;
  return null;
}

const renderer = new marked.Renderer();

renderer.code = ({ text, lang }: { text: string; lang?: string }) => {
  const safeLang = escapeHtml((lang || 'code').trim());
  const safeCode = escapeHtml(text);
  const attrCode = encodeURIComponent(text);
  return `<div class="code-frame"><div class="code-frame-head"><span class="code-frame-lang">${safeLang}</span><button type="button" class="code-copy-btn" data-copy-code="${attrCode}">복사</button></div><pre><code>${safeCode}</code></pre></div>`;
};

renderer.link = function ({ href, tokens, text }: Tokens.Link) {
  const label = this.parser ? this.parser.parseInline(tokens) : escapeHtml(text);
  const safeHref = isSafeHref(href);
  if (!safeHref) return label;
  return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
};

renderer.table = function ({ header, rows }: Tokens.Table) {
  const colCount = header.length;
  const isNumCol: boolean[] = Array.from({ length: colCount }, (_, colIdx) => {
    if (header[colIdx]?.align) return false;
    const nonEmpty = rows
      .map((r) => (r[colIdx]?.text ?? '').trim())
      .filter((t) => t.length > 0 && t !== '-' && t !== 'N/A');
    if (nonEmpty.length === 0) return false;
    const numHits = nonEmpty.filter((t) => NUMERIC_CELL_RE.test(t)).length;
    return numHits / nonEmpty.length >= 0.6;
  });

  const cellAttrs = (align: Tokens.TableCell['align'], colIdx: number): string => {
    if (align === 'left' || align === 'center' || align === 'right') {
      return ` align="${align}"`;
    }
    return isNumCol[colIdx] ? ' class="md-num"' : '';
  };

  const thead = header
    .map((cell, idx) => `<th${cellAttrs(cell.align, idx)}>${this.parser.parseInline(cell.tokens)}</th>`)
    .join('');

  const tbody = rows
    .map((row) => {
      const tds = row
        .map(
          (cell, idx) =>
            `<td${cellAttrs(header[idx]?.align ?? cell.align, idx)}>${this.parser.parseInline(cell.tokens)}</td>`,
        )
        .join('');
      return `<tr>${tds}</tr>`;
    })
    .join('');

  return `<div class="md-table-wrap"><table><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></div>`;
};

marked.use({
  breaks: true,
  gfm: true,
  renderer,
});

function normalizeKoreanBold(md: string): string {
  // CommonMark fails to close `**` after punctuation when immediately followed by a Hangul particle
  // (e.g. `**NMIXX(엔믹스)**는`) or when inner spaces wrap angle brackets (`** 〈DASH〉 **`).
  return md
    .split(/(```[\s\S]*?```|`[^`\n]+`)/g)
    .map((part, idx) =>
      idx % 2 === 1
        ? part
        : part.replace(/\*\*[ \t]*(\S(?:[^*\n]*?\S)?)[ \t]*\*\*/g, '<strong>$1</strong>'),
    )
    .join('');
}

export function renderSafeMarkdown(md: string): string {
  const raw = marked.parse(normalizeKoreanBold(md || ''), { async: false }) as string;
  return DOMPurify.sanitize(raw, {
    ADD_ATTR: ['target', 'rel', 'data-copy-code', 'type', 'class', 'align'],
  });
}

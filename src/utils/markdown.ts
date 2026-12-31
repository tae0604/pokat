import { marked } from 'marked';
import DOMPurify from 'dompurify';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const renderer = new marked.Renderer();
renderer.code = ({ text, lang }: { text: string; lang?: string }) => {
  const safeLang = escapeHtml((lang || 'code').trim());
  const safeCode = escapeHtml(text);
  const attrCode = encodeURIComponent(text);
  return `<div class="code-frame"><div class="code-frame-head"><span class="code-frame-lang">${safeLang}</span><button type="button" class="code-copy-btn" data-copy-code="${attrCode}">복사</button></div><pre><code>${safeCode}</code></pre></div>`;
};

marked.use({
  breaks: true,
  gfm: true,
  renderer,
});

function normalizeKoreanBold(md: string): string {
  // CommonMark fails to close `**` after punctuation when immediately followed by a Hangul particle
  // (e.g. `**NMIXX(엔믹스)**는`). Rewrite outside fenced/inline code spans only.
  return md
    .split(/(```[\s\S]*?```|`[^`\n]+`)/g)
    .map((part, idx) =>
      idx % 2 === 1
        ? part
        : part.replace(/\*\*(\S(?:[^*\n]*?\S)?)\*\*/g, '<strong>$1</strong>'),
    )
    .join('');
}

export function renderSafeMarkdown(md: string): string {
  const raw = marked.parse(normalizeKoreanBold(md || ''), { async: false }) as string;
  return DOMPurify.sanitize(raw, {
    ADD_ATTR: ['target', 'rel', 'data-copy-code', 'type'],
  });
}

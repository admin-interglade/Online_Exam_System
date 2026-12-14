import DOMPurify from 'dompurify';

/*
 * Article content arrives already sanitized by the backend (allowlist, no script, style, event
 * handlers or iframes). It is sanitized again here with the same allowlist before it is put into
 * the page, so a faulty or bypassed server rule can never become script in the browser, and the
 * admin editor's live preview shows exactly what students would see.
 */

const ALLOWED_TAGS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'hr',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'sub',
  'sup',
  'blockquote',
  'code',
  'pre',
  'span',
  'a',
  'img',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
];
const ALLOWED_ATTR = ['href', 'src', 'alt', 'title', 'rel', 'colspan', 'rowspan'];

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName === 'A' && node.hasAttribute('href')) {
    node.setAttribute('rel', 'noopener noreferrer');
    node.setAttribute('target', '_blank');
  }
  // Images only from https.
  if (node.nodeName === 'IMG' && !/^https:\/\//i.test(node.getAttribute('src') ?? '')) {
    node.removeAttribute('src');
  }
});

export function sanitizeArticleHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
  });
}

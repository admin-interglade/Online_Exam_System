import { describe, expect, it } from 'vitest';

import { sanitizeArticleHtml } from './sanitize-html';
import { openableUrl } from './signed-url';
import { toEmbedUrl } from './video-embed';

describe('sanitizeArticleHtml', () => {
  it('keeps basic formatting and safe links', () => {
    const html = sanitizeArticleHtml(
      '<h2>Title</h2><p>Read <strong>this</strong> <a href="https://example.com/a">link</a></p>',
    );
    expect(html).toContain('<h2>Title</h2>');
    expect(html).toContain('<strong>this</strong>');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('removes scripts, handlers, frames, styles and javascript links', () => {
    const html = sanitizeArticleHtml(
      '<script>alert(1)</script><p onclick="x()" style="color:red">Hi</p><iframe src="https://x.example"></iframe><a href="javascript:alert(1)">bad</a>',
    );
    expect(html).not.toMatch(/script|onclick|style=|iframe|javascript:/i);
    expect(html).toContain('Hi');
  });

  it('allows images only from https', () => {
    expect(sanitizeArticleHtml('<img src="https://cdn.example.com/a.png" alt="a">')).toContain(
      'src="https://cdn.example.com/a.png"',
    );
    expect(sanitizeArticleHtml('<img src="http://cdn.example.com/a.png" alt="a">')).not.toContain(
      'src=',
    );
    expect(sanitizeArticleHtml('<img src="data:image/png;base64,AAAA" alt="a">')).not.toContain(
      'data:',
    );
  });
});

describe('toEmbedUrl', () => {
  it('turns provider links into player URLs', () => {
    expect(toEmbedUrl('https://www.youtube.com/watch?v=abcDEF12345')).toBe(
      'https://www.youtube-nocookie.com/embed/abcDEF12345',
    );
    expect(toEmbedUrl('https://youtu.be/abcDEF12345')).toBe(
      'https://www.youtube-nocookie.com/embed/abcDEF12345',
    );
    expect(toEmbedUrl('https://vimeo.com/123456789')).toBe(
      'https://player.vimeo.com/video/123456789',
    );
  });

  it('refuses other hosts, other schemes and bad ids', () => {
    expect(toEmbedUrl('https://evil.example.com/watch?v=abcDEF12345')).toBeNull();
    expect(toEmbedUrl('http://www.youtube.com/watch?v=abcDEF12345')).toBeNull();
    expect(toEmbedUrl('https://www.youtube.com/watch?v=<script>')).toBeNull();
    expect(toEmbedUrl(null)).toBeNull();
  });
});

describe('openableUrl', () => {
  it('accepts https, and http only when allowed', () => {
    expect(openableUrl('https://files.example.com/a.pdf')).toBe('https://files.example.com/a.pdf');
    expect(openableUrl('http://localhost:8080/a.pdf')).toBeNull();
    expect(openableUrl('http://localhost:8080/a.pdf', true)).toBe('http://localhost:8080/a.pdf');
  });

  it('never accepts script or data URLs or relative paths', () => {
    expect(openableUrl('javascript:alert(1)', true)).toBeNull();
    expect(openableUrl('data:text/html,x', true)).toBeNull();
    expect(openableUrl('/files/a.pdf', true)).toBeNull();
    expect(openableUrl(null)).toBeNull();
  });
});

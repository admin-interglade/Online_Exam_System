/**
 * The email template engine. Templates are plain text or HTML with `{{placeholderName}}` tokens;
 * there are no expressions, conditions, loops or partials, so a template can never run code or
 * read anything but the values it is given. The preview, the test email and the delivery job all
 * render through {@link renderTemplate}, so what an admin previews is what is sent.
 */

const TOKEN = /\{\{([^{}]*)\}\}/g;
const PLACEHOLDER_NAME = /^[A-Za-z][A-Za-z0-9]*$/;

export type TemplateValue = string | number | boolean;
export type TemplateData = Readonly<Record<string, TemplateValue | null | undefined>>;

export interface TemplateScan {
  /** Well-formed placeholder names, in order of first use, without duplicates. */
  readonly placeholders: readonly string[];
  /** Tokens that are not a plain name, e.g. `{{student name}}` or `{{#if score}}`, as written. */
  readonly invalidTokens: readonly string[];
  /** True when a `{{` or `}}` is left over after the tokens are taken out. */
  readonly unbalanced: boolean;
}

/** Finds the placeholders a template uses and anything that is not a valid placeholder. */
export function scanTemplate(source: string): TemplateScan {
  const placeholders = new Set<string>();
  const invalidTokens = new Set<string>();
  const remainder = source.replace(TOKEN, (token: string, inner: string) => {
    const name = inner.trim();
    if (PLACEHOLDER_NAME.test(name)) placeholders.add(name);
    else invalidTokens.add(token);
    return '';
  });
  return {
    placeholders: [...placeholders],
    invalidTokens: [...invalidTokens],
    unbalanced: remainder.includes('{{') || remainder.includes('}}'),
  };
}

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

export interface RenderOptions {
  /** `html` escapes every value, so data can never add markup to the email. */
  readonly format: 'html' | 'text';
  /** What to write for a placeholder without a value. Default: nothing. */
  readonly onMissing?: (name: string) => string;
}

export interface RenderResult {
  readonly output: string;
  /** Placeholders that had no value. */
  readonly missing: readonly string[];
}

/**
 * Replaces every well-formed placeholder with its value. Malformed tokens are left as written
 * (validation refuses to activate a template that has any).
 */
export function renderTemplate(
  source: string,
  data: TemplateData,
  options: RenderOptions,
): RenderResult {
  const missing = new Set<string>();
  const output = source.replace(TOKEN, (token: string, inner: string) => {
    const name = inner.trim();
    if (!PLACEHOLDER_NAME.test(name)) return token;
    const value = Object.hasOwn(data, name) ? data[name] : undefined;
    if (value === undefined || value === null || value === '') {
      missing.add(name);
      const fallback = options.onMissing ? options.onMissing(name) : '';
      return options.format === 'html' ? escapeHtml(fallback) : fallback;
    }
    const text = String(value);
    return options.format === 'html' ? escapeHtml(text) : text;
  });
  return { output, missing: [...missing] };
}

/** A subject is one line: line breaks in a value must not add headers or break the subject. */
export function singleLine(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Placeholder origin used only to parse a relative link; it is never requested. */
const PARSE_BASE = 'https://app.invalid';

/**
 * An in-app destination from the server, or null. Only an absolute app path is accepted: it must
 * start with a single `/` and carry no other host, protocol, backslash or control character.
 * The result is rebuilt from the parsed parts, so what is returned is always a path inside this
 * app. A link is taken from the server's answer and never assembled from user input.
 */
export function safeInAppLink(link: string | null | undefined): string | null {
  if (typeof link !== 'string' || link.length > 2048) return null;
  if (!link.startsWith('/') || link.startsWith('//') || link.includes('\\')) return null;
  for (const character of link) {
    const code = character.charCodeAt(0);
    if (code <= 0x1f || code === 0x7f) return null;
  }
  try {
    const parsed = new URL(link, PARSE_BASE);
    if (parsed.origin !== PARSE_BASE) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

/**
 * A link from the backend (a study material, for example) may only be opened when it is an
 * absolute `https:` URL with a host and no embedded credentials. Everything else (`javascript:`,
 * `data:`, `http:`, relative paths, protocol-relative `//host`, `user:pass@host`) is refused, so
 * a bad record can never become a clickable link. Returns the normalized URL, or null.
 */
export function safeHttpsUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const candidate = value.trim();
  if (candidate === '' || candidate.length > 2048) return null;
  // Control characters and spaces are never part of a link we want to open.
  for (const character of candidate) {
    const code = character.charCodeAt(0);
    if (code <= 0x20 || code === 0x7f) return null;
  }
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:') return null;
    if (url.hostname === '' || url.username !== '' || url.password !== '') return null;
    return url.href;
  } catch {
    return null;
  }
}

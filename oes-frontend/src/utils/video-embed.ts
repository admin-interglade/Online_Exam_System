import { safeHttpsUrl } from './safe-url';

const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const YOUTUBE_ID = /^[\w-]{6,20}$/;
const VIMEO_ID = /^\d{4,15}$/;

/**
 * The player URL for a video link from a supported provider, or null when the link cannot be
 * embedded (the page then offers "open in a new tab"). Only these hosts are ever framed.
 */
export function toEmbedUrl(link: string | null | undefined): string | null {
  const safe = safeHttpsUrl(link);
  if (safe === null) return null;
  const url = new URL(safe);
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);
  let youtubeId: string | null = null;
  if (host === 'youtu.be') youtubeId = parts[0] ?? null;
  else if (YOUTUBE_HOSTS.has(host)) {
    if (parts[0] === 'watch') youtubeId = url.searchParams.get('v');
    else if (parts[0] === 'embed' || parts[0] === 'shorts') youtubeId = parts[1] ?? null;
  }
  if (youtubeId !== null) {
    return YOUTUBE_ID.test(youtubeId)
      ? `https://www.youtube-nocookie.com/embed/${youtubeId}`
      : null;
  }
  if (host === 'vimeo.com' || host === 'www.vimeo.com') {
    const id = parts[0] ?? '';
    return VIMEO_ID.test(id) ? `https://player.vimeo.com/video/${id}` : null;
  }
  if (host === 'player.vimeo.com' && parts[0] === 'video' && VIMEO_ID.test(parts[1] ?? '')) {
    return `https://player.vimeo.com/video/${parts[1] ?? ''}`;
  }
  return null;
}

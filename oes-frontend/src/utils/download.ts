/** Saves a Blob as a file through a temporary object URL (revoked right after the click). */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

/** Opens a (validated) URL in a new tab without giving the page access to this window. */
export function openInNewTab(url: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.append(link);
  link.click();
  link.remove();
}

/**
 * Starts the download of a short-lived signed link. The server answers with
 * `Content-Disposition: attachment`, so the page stays where it is. Only http(s) links are
 * followed, and no referrer or opener is passed on.
 */
export function openDownloadLink(url: string): void {
  if (!/^https?:\/\//i.test(url)) throw new Error('Refusing a non-http download link');
  const link = document.createElement('a');
  link.href = url;
  link.rel = 'noopener noreferrer';
  link.referrerPolicy = 'no-referrer';
  document.body.append(link);
  link.click();
  link.remove();
}

/**
 * Notification rules. `link` is an in-app path or nothing: the frontend only opens same-app
 * paths, and the server refuses anything else when a notification is created, so a bad link can
 * never reach a student (the database repeats the check).
 */
export function isInAppLink(value: string): boolean {
  if (value.length === 0 || value.length > 500) return false;
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return false;
  // eslint-disable-next-line no-control-regex -- the point is to refuse control characters
  return !/[\u0000-\u001f\u007f]/.test(value);
}

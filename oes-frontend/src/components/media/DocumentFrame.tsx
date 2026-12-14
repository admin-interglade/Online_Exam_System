import { cn } from '@/utils/class-names';

import styles from './Media.module.css';

export interface DocumentFrameProps {
  src: string;
  /** Accessible name of the viewer, e.g. the material's title. */
  title: string;
  className?: string;
}

/**
 * Inline viewer for a PDF or an image through the browser's own viewer. The caller passes a URL
 * that already passed `openableUrl`. It is not sandboxed because the browser's PDF viewer does
 * not run inside a sandboxed frame; the signed URL serves a file, never a page.
 */
export function DocumentFrame({ src, title, className }: DocumentFrameProps) {
  return <iframe src={src} title={title} className={cn(styles.frame, className)} />;
}

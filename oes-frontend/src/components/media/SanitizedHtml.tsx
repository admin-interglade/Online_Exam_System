import { useMemo } from 'react';

import { cn } from '@/utils/class-names';
import { sanitizeArticleHtml } from '@/utils/sanitize-html';

import styles from './Media.module.css';

export interface SanitizedHtmlProps {
  html: string;
  className?: string;
}

/**
 * Renders article HTML after sanitizing it with an allowlist (DOMPurify). It is the only place in
 * the app that sets inner HTML.
 */
export function SanitizedHtml({ html, className }: SanitizedHtmlProps) {
  const clean = useMemo(() => sanitizeArticleHtml(html), [html]);
  // Safe: `clean` was sanitized above with a strict allowlist.
  return (
    <div className={cn(styles.article, className)} dangerouslySetInnerHTML={{ __html: clean }} />
  );
}

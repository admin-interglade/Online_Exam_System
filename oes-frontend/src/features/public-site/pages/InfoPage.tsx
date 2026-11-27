import { FileText, Mail } from 'lucide-react';

import { env } from '@/app/configuration/env';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';

import { INFO_PAGES } from '../content/info-pages';
import { type InfoPageId } from '../types';

import styles from './InfoPage.module.css';

export interface InfoPageProps {
  pageId: InfoPageId;
}

/**
 * Shell for a public information or legal page. The body is pending the approved content
 * source (OES-30), so it shows a friendly "not published yet" state instead of guessed text.
 */
export function InfoPage({ pageId }: InfoPageProps) {
  const page = INFO_PAGES[pageId];
  const showEmail = pageId === 'contact' && env.contactEmail !== undefined;

  return (
    <article className={styles.page}>
      <PageHeader title={page.title} description={page.description} />
      {showEmail ? (
        <EmptyState
          icon={Mail}
          title="Email the program office"
          description={<a href={`mailto:${env.contactEmail ?? ''}`}>{env.contactEmail}</a>}
        />
      ) : (
        <EmptyState
          icon={FileText}
          title={page.unavailableTitle}
          description={page.unavailableText}
        />
      )}
    </article>
  );
}

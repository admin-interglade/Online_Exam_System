import { CheckCircle2 } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useSmsTemplateVersions } from '@/hooks/use-messaging-queries';
import { type SmsTemplateVersionSummary } from '@/types/messaging';
import { cn } from '@/utils/class-names';

import { formatDateTime, orDash, person, QUEUED_MESSAGES_TEXT } from '../template-labels';
import { TemplateStatusBadge } from './TemplateStatusBadge';

import styles from '../SmsTemplates.module.css';

export interface VersionHistoryProps {
  templateId: string;
  /** Omitted when the viewer may not change templates. */
  onActivate?: (version: SmsTemplateVersionSummary) => void;
}

/** Every saved version, newest first, with the one new messages use clearly marked. */
export function VersionHistory({ templateId, onActivate }: VersionHistoryProps) {
  const versions = useSmsTemplateVersions(templateId);
  const rows = [...(versions.data ?? [])].sort((a, b) => b.version - a.version);
  const active = rows.find((row) => row.isActive);

  return (
    <Card
      as="section"
      aria-label="Version history"
      title="Version history"
      description={
        active
          ? `Version ${String(active.version)} is active: new messages are created with it.`
          : 'No version is active, so no new messages are created from this template.'
      }
    >
      <div className={styles.column}>
        <p className={styles.muted}>{QUEUED_MESSAGES_TEXT}</p>
        {versions.isPending ? (
          <Skeleton height="var(--size-control-lg)" />
        ) : versions.isError ? (
          <ErrorState
            title="The version history could not be loaded"
            onRetry={() => void versions.refetch()}
            retrying={versions.isFetching}
          />
        ) : rows.length === 0 ? (
          <EmptyState title="No versions yet" />
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption className="srOnly">Versions of this template, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Version</th>
                  <th scope="col">Template text</th>
                  <th scope="col">DLT template ID</th>
                  <th scope="col">Status</th>
                  <th scope="col">Created by</th>
                  <th scope="col">Created</th>
                  <th scope="col">Last updated</th>
                  {onActivate && <th scope="col">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.version} className={cn(row.isActive && styles.activeRow)}>
                    <th scope="row">
                      <span className={styles.inline}>
                        Version {String(row.version)}
                        {row.isActive && (
                          <Badge tone="success" size="sm" icon={<CheckCircle2 />}>
                            In use
                          </Badge>
                        )}
                      </span>
                    </th>
                    <td>{row.templateText}</td>
                    <td>{orDash(row.dltTemplateId)}</td>
                    <td>
                      <span className={styles.stack}>
                        <TemplateStatusBadge status={row.status} />
                        {row.activatedAt && (
                          <span className={styles.muted}>
                            {row.isActive ? 'Active since' : 'Last activated'}{' '}
                            {formatDateTime(row.activatedAt)}
                          </span>
                        )}
                      </span>
                    </td>
                    <td>{person(row.createdBy)}</td>
                    <td>{formatDateTime(row.createdAt)}</td>
                    <td>{formatDateTime(row.updatedAt)}</td>
                    {onActivate && (
                      <td>
                        {!row.isActive && (
                          <Button
                            variant="link"
                            aria-label={`Activate version ${String(row.version)}`}
                            onClick={() => {
                              onActivate(row);
                            }}
                          >
                            Activate
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}

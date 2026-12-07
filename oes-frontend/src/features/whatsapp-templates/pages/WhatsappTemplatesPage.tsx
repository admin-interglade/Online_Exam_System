import { useState } from 'react';
import { CheckCircle2, CircleSlash, MessageCircle, RefreshCw } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useSyncWhatsappTemplates, useWhatsappTemplates } from '@/hooks/use-messaging-queries';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import { type WhatsappTemplate } from '@/types/messaging';

import { ApprovalBadge } from '../components/ApprovalBadge';
import { MappingDialog } from '../components/MappingDialog';
import { formatDateTime, syncFailure, variableToken } from '../template-model';

import styles from '../WhatsappTemplates.module.css';

/**
 * The WhatsApp templates the provider holds, with the approval status it reports. Templates are
 * written and approved with the provider; here they are linked to an event and switched on.
 */
export function WhatsappTemplatesPage() {
  const notify = useNotify();
  const templates = useWhatsappTemplates();
  const sync = useSyncWhatsappTemplates();
  const [mapping, setMapping] = useState<WhatsappTemplate | null>(null);

  if (templates.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (templates.isError) {
    const kind = normalizeApiError(templates.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="WhatsApp templates" />
        <ErrorState
          title="The WhatsApp templates could not be loaded"
          message={
            kind === 'forbidden'
              ? 'You do not have permission to view WhatsApp templates.'
              : undefined
          }
          onRetry={kind === 'forbidden' ? undefined : () => void templates.refetch()}
          retrying={templates.isFetching}
        />
      </div>
    );
  }

  const data = templates.data;
  if (!data.available) {
    return (
      <div className={styles.page}>
        <PageHeader title="WhatsApp templates" />
        <EmptyState
          icon={MessageCircle}
          title="WhatsApp is not set up"
          description="This deployment has no WhatsApp integration, so there are no templates to show. Once the integration is enabled for the platform, the provider's templates appear here."
        />
      </div>
    );
  }

  const refresh = () => {
    if (sync.isPending) return;
    sync.mutate(undefined, {
      onSuccess: (result) => {
        notify.success(
          `${String(result.templates.length)} ${result.templates.length === 1 ? 'template' : 'templates'} read from the provider.`,
          { title: 'Templates refreshed' },
        );
      },
      onError: (error) => {
        notify.error(syncFailure(error), { title: 'Not refreshed' });
      },
    });
  };
  const refreshButton = data.canManage && (
    <Button
      variant="secondary"
      loading={sync.isPending}
      leadingIcon={<RefreshCw aria-hidden="true" />}
      onClick={refresh}
    >
      {sync.isPending ? 'Refreshing…' : 'Refresh from provider'}
    </Button>
  );

  const columns: DataTableColumn<WhatsappTemplate>[] = [
    {
      id: 'templateName',
      header: 'Template name',
      hideable: false,
      cell: (template) => (
        <span className={styles.stack}>
          <span className={styles.name}>{template.templateName}</span>
          {!template.listedByProvider && (
            <span className={styles.muted}>No longer listed by the provider</span>
          )}
        </span>
      ),
    },
    {
      id: 'eventType',
      header: 'Event type',
      cell: (template) => template.eventLabel ?? template.eventType ?? 'Not linked',
    },
    { id: 'language', header: 'Language', cell: (template) => template.languageLabel },
    {
      id: 'approvalStatus',
      header: 'Provider approval',
      cell: (template) => <ApprovalBadge status={template.approvalStatus} />,
    },
    {
      id: 'isActive',
      header: 'In use',
      cell: (template) =>
        template.isActive ? (
          <Badge tone="success" icon={<CheckCircle2 />}>
            Active
          </Badge>
        ) : (
          <span className={styles.stack}>
            <Badge tone="neutral" icon={<CircleSlash />}>
              Inactive
            </Badge>
            {template.activationBlockers.map((blocker) => (
              <span key={blocker} className={styles.muted}>
                {blocker}
              </span>
            ))}
          </span>
        ),
    },
    {
      id: 'body',
      header: 'Template text and variables',
      cell: (template) => (
        <span className={styles.stack}>
          <span>{template.body}</span>
          {template.variableCount > 0 && (
            <span className={styles.muted}>
              {Array.from({ length: template.variableCount }, (_, index) => {
                const name = template.variables[index];
                return `${variableToken(index)} = ${name ?? 'not mapped'}`;
              }).join(' · ')}
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'updatedAt',
      header: 'Last updated',
      cell: (template) => (
        <span className={styles.stack}>
          <span>{formatDateTime(template.updatedAt)}</span>
          <span className={styles.muted}>Synced {formatDateTime(template.syncedAt)}</span>
        </span>
      ),
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="WhatsApp templates"
        description="Templates are written and approved with the WhatsApp provider. The approval status shown here is the provider's and cannot be changed in the portal."
        actions={refreshButton}
      />
      {!data.enabled && (
        <Alert status="info" title="The WhatsApp channel is switched off">
          Templates can be prepared now. No WhatsApp message is sent until the channel is enabled in
          the channel configuration.
        </Alert>
      )}
      <DataTable
        caption="WhatsApp templates"
        hideCaption
        columns={columns}
        rows={data.templates}
        getRowId={(template) => template.templateId}
        getRowLabel={(template) => template.templateName}
        showColumnToggle={false}
        loading={false}
        rowActions={
          data.canManage
            ? (template) => [
                {
                  id: 'map',
                  label: template.isActive ? 'Change or deactivate' : 'Link to an event',
                  onSelect: () => {
                    setMapping(template);
                  },
                },
              ]
            : undefined
        }
        toolbar={
          <span className={styles.muted} role="status">
            {data.provider ? `Provider: ${data.provider} · ` : ''}
            {data.lastSyncedAt
              ? `Last refreshed ${formatDateTime(data.lastSyncedAt)}`
              : 'Not read from the provider yet'}
          </span>
        }
        emptyState={
          <EmptyState
            icon={MessageCircle}
            title="No templates yet"
            description={
              data.canManage
                ? 'Refresh to read the templates and their approval status from the provider.'
                : 'A Portal Admin has not read the templates from the provider yet.'
            }
            action={refreshButton || undefined}
          />
        }
      />
      {mapping && (
        <MappingDialog
          key={mapping.templateId}
          template={mapping}
          eventTypes={data.eventTypes}
          onClose={() => {
            setMapping(null);
          }}
        />
      )}
    </div>
  );
}

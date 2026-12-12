import { useState } from 'react';
import { FileBadge, Plus } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Toggle } from '@/components/inputs/Toggle';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useCertificateTemplates, useTemplateStatus } from '@/hooks/use-certificates';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import { type CertificateTemplate } from '@/types/certificates';

import { TEMPLATES_MANAGE } from '../access';
import {
  type ActionFailure,
  describeFailure,
  formatDate,
  levelLabel,
  TEMPLATE_STATUS_META,
  TYPE_LABELS,
} from '../certificate-model';
import { AdminTabs } from '../components/AdminTabs';
import { TemplateFormDialog } from '../components/TemplateFormDialog';

import styles from '../Certificates.module.css';

/**
 * Admin → Certificate Management → Templates. One template per type and level is active; the
 * versions that issued certificates are kept unchanged (shown with "Show earlier versions").
 */
export function CertificateTemplatesPage() {
  const can = useAccess();
  const manage = can(TEMPLATES_MANAGE);
  const [includeHistory, setIncludeHistory] = useState(false);
  const list = useCertificateTemplates(includeHistory);
  const setStatus = useTemplateStatus();
  const notify = useNotify();
  const [editing, setEditing] = useState<CertificateTemplate | 'new' | null>(null);
  const [toggling, setToggling] = useState<CertificateTemplate | null>(null);
  const [failure, setFailure] = useState<ActionFailure | null>(null);

  const columns: DataTableColumn<CertificateTemplate>[] = [
    {
      id: 'name',
      header: 'Template',
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <span className={styles.name}>{item.name}</span>
          <span className={styles.muted}>{item.configuration.title}</span>
        </span>
      ),
    },
    { id: 'type', header: 'Certificate type', cell: (item) => TYPE_LABELS[item.certificateType] },
    { id: 'level', header: 'Level', cell: (item) => levelLabel(item.level) },
    {
      id: 'version',
      header: 'Version',
      align: 'end',
      cell: (item) => `v${String(item.templateVersion)}${item.isLatest ? '' : ' (earlier)'}`,
    },
    {
      id: 'status',
      header: 'Status',
      cell: (item) => (
        <Badge tone={TEMPLATE_STATUS_META[item.status].tone} dot>
          {TEMPLATE_STATUS_META[item.status].label}
        </Badge>
      ),
    },
    { id: 'issued', header: 'Issued with it', align: 'end', cell: (item) => item.issuedCount },
    { id: 'updated', header: 'Last changed', cell: (item) => formatDate(item.updatedAt) },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Certificate management"
        description="Templates used to generate participation, qualification, winner and merit certificates."
        actions={
          manage ? (
            <Button
              leadingIcon={<Plus aria-hidden="true" />}
              onClick={() => {
                setFailure(null);
                setEditing('new');
              }}
            >
              New template
            </Button>
          ) : undefined
        }
      />
      <AdminTabs />
      {failure && (
        <Alert status="error" title={failure.title} onDismiss={() => setFailure(null)}>
          {failure.message}
        </Alert>
      )}
      <DataTable
        caption="Certificate templates"
        hideCaption
        columns={columns}
        rows={[...(list.data ?? [])]}
        getRowId={(item) => item.templateId}
        getRowLabel={(item) => `${item.name} version ${String(item.templateVersion)}`}
        loading={list.isPending || (list.isPlaceholderData && list.isFetching)}
        error={list.isError ? normalizeApiError(list.error).userMessage : false}
        onRetry={() => void list.refetch()}
        showColumnToggle={false}
        rowActions={
          manage
            ? (item) =>
                item.isLatest
                  ? [
                      {
                        id: 'edit',
                        label: item.issuedCount > 0 ? 'Edit (new version)' : 'Edit',
                        onSelect: () => {
                          setFailure(null);
                          setEditing(item);
                        },
                      },
                      {
                        id: 'status',
                        label: item.status === 'ACTIVE' ? 'Deactivate' : 'Activate',
                        onSelect: () => {
                          setFailure(null);
                          setToggling(item);
                        },
                      },
                    ]
                  : []
            : undefined
        }
        toolbar={
          <Toggle
            label="Show earlier versions"
            checked={includeHistory}
            onChange={(event) => {
              setIncludeHistory(event.target.checked);
            }}
          />
        }
        emptyState={
          <EmptyState
            icon={FileBadge}
            title="No templates yet"
            description="Create a template for each certificate type and level so certificates can be generated."
          />
        }
      />
      {editing && (
        <TemplateFormDialog
          template={editing === 'new' ? null : editing}
          onStale={() => void list.refetch()}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      <ConfirmDialog
        open={toggling !== null}
        title={
          toggling?.status === 'ACTIVE'
            ? `Deactivate ${toggling.name}?`
            : `Activate ${toggling?.name ?? 'template'}?`
        }
        description={
          toggling?.status === 'ACTIVE'
            ? 'No new certificates of this type and level are generated until a template is active again. Issued certificates are not affected.'
            : 'New certificates of this type and level will use this template. The template active now for the same type and level is deactivated.'
        }
        confirmLabel={toggling?.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
        tone={toggling?.status === 'ACTIVE' ? 'danger' : 'default'}
        onCancel={() => {
          setToggling(null);
        }}
        onConfirm={async () => {
          if (!toggling) return;
          const result = await setStatus.mutateAsync({
            templateId: toggling.templateId,
            status: toggling.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
          });
          notify.success(result.message || 'Template updated.');
          setToggling(null);
        }}
        onError={(error) => {
          const described = describeFailure(normalizeApiError(error), 'change the template');
          setFailure(described);
          setToggling(null);
          if (described.reload) void list.refetch();
        }}
      />
    </div>
  );
}

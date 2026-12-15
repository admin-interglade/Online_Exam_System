import { type ReactNode } from 'react';
import { Link } from 'react-router';
import { CopyPlus, ShieldCheck, UploadCloud } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { type ExamTemplate } from '@/types/exam-templates';

import { EXAM_TEMPLATE_PATHS, PUBLICATION_ANCHOR } from '../access';
import { formatDateTime } from '../template-labels';
import { TemplateStatusBadge } from './TemplateStatusBadge';
import { ValidationPanel } from './ValidationPanel';

import styles from '../ExamTemplates.module.css';

/** One action of the Publication card: shown, and either enabled or disabled with the reason. */
export interface PublicationAction {
  readonly visible: boolean;
  /** Why the action cannot be used now; null when it can. */
  readonly blocked: string | null;
  readonly pending: boolean;
  readonly run: () => void;
}

export interface PublicationCardProps {
  /** The saved version, or null for a template that has not been saved yet. */
  template: ExamTemplate | null;
  dirty: boolean;
  sectionCount: number;
  validate: PublicationAction;
  publish: PublicationAction;
  createVersion: PublicationAction;
}

function ActionButton({
  action,
  label,
  pendingLabel,
  icon,
  primary = false,
}: {
  action: PublicationAction;
  label: string;
  pendingLabel: string;
  icon: ReactNode;
  primary?: boolean;
}) {
  if (!action.visible) return null;
  return (
    <span className={styles.stack}>
      <Button
        variant={primary ? 'primary' : 'secondary'}
        leadingIcon={icon}
        loading={action.pending}
        disabled={action.blocked !== null}
        onClick={action.run}
      >
        {action.pending ? pendingLabel : label}
      </Button>
      {action.blocked !== null && <span className={styles.muted}>{action.blocked}</span>}
    </span>
  );
}

/**
 * Version, status, question bank validation and the publication actions. Status and version
 * numbers are the backend's; this card never changes them itself.
 */
export function PublicationCard({
  template,
  dirty,
  sectionCount,
  validate,
  publish,
  createVersion,
}: PublicationCardProps) {
  return (
    <Card
      as="section"
      id={PUBLICATION_ANCHOR}
      aria-label="Publication"
      title="Publication"
      className={styles.anchor}
    >
      <div className={styles.column}>
        {template === null ? (
          <p className={styles.muted}>
            Save the draft first. A saved draft can be validated against the approved question bank
            and then published.
          </p>
        ) : (
          <>
            <dl className={styles.facts}>
              <div className={styles.fact}>
                <dt>Version</dt>
                <dd>Version {String(template.version)}</dd>
              </div>
              <div className={styles.fact}>
                <dt>Status</dt>
                <dd>
                  <TemplateStatusBadge status={template.status} />
                </dd>
              </div>
              <div className={styles.fact}>
                <dt>Published</dt>
                <dd>
                  {template.publishedAt ? formatDateTime(template.publishedAt) : 'Not published'}
                </dd>
              </div>
              <div className={styles.fact}>
                <dt>Last saved</dt>
                <dd>{formatDateTime(template.updatedAt)}</dd>
              </div>
            </dl>
            <ValidationPanel
              validation={template.validation}
              outdated={dirty}
              sectionCount={sectionCount}
              linkFields={template.allowedActions.edit}
              scope={{ categoryId: template.category.id, examLevelId: template.level.id }}
            />
          </>
        )}
        <div className={styles.inline}>
          <ActionButton
            action={validate}
            label="Validate template"
            pendingLabel="Validating…"
            icon={<ShieldCheck aria-hidden="true" />}
          />
          <ActionButton
            action={publish}
            label="Publish template"
            pendingLabel="Publishing…"
            icon={<UploadCloud aria-hidden="true" />}
            primary
          />
          <ActionButton
            action={createVersion}
            label="Create new version"
            pendingLabel="Creating version…"
            icon={<CopyPlus aria-hidden="true" />}
          />
        </div>
        {template !== null && template.versions.length > 1 && (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption className="srOnly">Version history</caption>
              <thead>
                <tr>
                  <th scope="col">Version</th>
                  <th scope="col">Status</th>
                  <th scope="col">Published</th>
                  <th scope="col">Last saved</th>
                  <th scope="col">Exams using it</th>
                </tr>
              </thead>
              <tbody>
                {template.versions.map((item) => (
                  <tr key={item.version}>
                    <th scope="row">
                      {item.version === template.version ? (
                        `Version ${String(item.version)} (shown)`
                      ) : (
                        <Link
                          to={EXAM_TEMPLATE_PATHS.detail(
                            template.id,
                            item.version === template.latestVersion ? undefined : item.version,
                          )}
                        >
                          Version {String(item.version)}
                        </Link>
                      )}
                    </th>
                    <td>
                      <TemplateStatusBadge status={item.status} />
                    </td>
                    <td>{item.publishedAt ? formatDateTime(item.publishedAt) : '—'}</td>
                    <td>{formatDateTime(item.updatedAt)}</td>
                    <td>{String(item.examCount)}</td>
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

import { Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { IconButton } from '@/components/buttons/IconButton';
import { Checkbox } from '@/components/inputs/Checkbox';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import {
  type CertificateType,
  type TemplateConfiguration,
  type TemplateInput,
} from '@/types/certificates';

import {
  FIXED_LEVEL,
  LEVEL_OPTIONS,
  PLACEHOLDERS,
  type TemplateFormErrors,
  TYPE_OPTIONS,
} from '../certificate-model';

import styles from '../Certificates.module.css';

const MAX_SIGNATORIES = 3;
const PLACEHOLDER_HELP = `Placeholders: ${PLACEHOLDERS.map((name) => `{{${name}}}`).join(', ')}`;

/** The inputs of a certificate template. Type and level are locked once certificates were issued. */
export function TemplateFields({
  values,
  errors,
  lockTypeAndLevel,
  onChange,
}: {
  values: TemplateInput;
  errors: TemplateFormErrors;
  lockTypeAndLevel: boolean;
  onChange: (next: TemplateInput) => void;
}) {
  const config = values.configuration;
  const set = (patch: Partial<TemplateInput>) => {
    onChange({ ...values, ...patch });
  };
  const configure = (patch: Partial<TemplateConfiguration>) => {
    onChange({ ...values, configuration: { ...config, ...patch } });
  };
  const signatories = config.signatories;

  return (
    <div className={styles.column}>
      <TextInput
        label="Template name"
        required
        maxLength={120}
        value={values.name}
        error={errors.name}
        onChange={(event) => {
          set({ name: event.target.value });
        }}
      />
      <div className={styles.formGrid}>
        <Select
          label="Certificate type"
          required
          options={TYPE_OPTIONS}
          value={values.certificateType}
          disabled={lockTypeAndLevel}
          error={errors.certificateType}
          onChange={(value) => {
            if (!value) return;
            const certificateType = value as CertificateType;
            set({ certificateType, level: FIXED_LEVEL[certificateType] ?? values.level });
          }}
        />
        <Select
          label="Exam level"
          required
          options={LEVEL_OPTIONS}
          value={values.level}
          disabled={lockTypeAndLevel || FIXED_LEVEL[values.certificateType] !== undefined}
          error={errors.level}
          onChange={(value) => {
            if (value) set({ level: value });
          }}
        />
      </div>
      <TextInput
        label="Certificate title"
        required
        maxLength={120}
        value={config.title}
        error={errors.title}
        onChange={(event) => {
          configure({ title: event.target.value });
        }}
      />
      <Textarea
        label="Achievement text"
        required
        showCounter
        maxLength={500}
        helperText={PLACEHOLDER_HELP}
        value={config.achievementText}
        error={errors.achievementText}
        onChange={(event) => {
          configure({ achievementText: event.target.value });
        }}
      />
      <fieldset className={styles.column}>
        <legend className={styles.name}>Shown on the certificate</legend>
        <Checkbox
          label="Rank"
          checked={config.showRank}
          onChange={(event) => {
            configure({ showRank: event.target.checked });
          }}
        />
        {config.showRank && (
          <TextInput
            label="Rank text"
            maxLength={200}
            placeholder="Overall rank {{rank}}"
            value={config.rankText}
            error={errors.rankText}
            onChange={(event) => {
              configure({ rankText: event.target.value });
            }}
          />
        )}
        <Checkbox
          label="School name"
          checked={config.showSchool}
          onChange={(event) => {
            configure({ showSchool: event.target.checked });
          }}
        />
        <Checkbox
          label="QR code for verification"
          checked={config.showQrCode}
          onChange={(event) => {
            configure({ showQrCode: event.target.checked });
          }}
        />
      </fieldset>
      <fieldset className={styles.column}>
        <legend className={styles.name}>Signatories</legend>
        {signatories.map((signatory, index) => (
          <div className={styles.signatory} key={index}>
            <TextInput
              label={`Signatory ${String(index + 1)} name`}
              maxLength={80}
              value={signatory.name}
              onChange={(event) => {
                configure({
                  signatories: signatories.map((item, at) =>
                    at === index ? { ...item, name: event.target.value } : item,
                  ),
                });
              }}
            />
            <TextInput
              label="Designation"
              maxLength={80}
              value={signatory.designation}
              onChange={(event) => {
                configure({
                  signatories: signatories.map((item, at) =>
                    at === index ? { ...item, designation: event.target.value } : item,
                  ),
                });
              }}
            />
            <IconButton
              aria-label={`Remove signatory ${String(index + 1)}`}
              icon={<Trash2 aria-hidden="true" />}
              onClick={() => {
                configure({ signatories: signatories.filter((_, at) => at !== index) });
              }}
            />
          </div>
        ))}
        {errors.signatories && <p className={styles.error}>{errors.signatories}</p>}
        {signatories.length < MAX_SIGNATORIES && (
          <Button
            variant="secondary"
            leadingIcon={<Plus aria-hidden="true" />}
            onClick={() => {
              configure({ signatories: [...signatories, { name: '', designation: '' }] });
            }}
          >
            Add signatory
          </Button>
        )}
      </fieldset>
      <div className={styles.formGrid}>
        <Select
          label="Orientation"
          options={[
            { value: 'LANDSCAPE', label: 'Landscape' },
            { value: 'PORTRAIT', label: 'Portrait' },
          ]}
          value={config.orientation}
          onChange={(value) => {
            if (value === 'LANDSCAPE' || value === 'PORTRAIT') configure({ orientation: value });
          }}
        />
        <TextInput
          label="Accent colour"
          maxLength={7}
          placeholder="#1F3A8A"
          value={config.accentColor}
          error={errors.accentColor}
          onChange={(event) => {
            configure({ accentColor: event.target.value });
          }}
        />
      </div>
      <Textarea
        label="Footer / disclaimer"
        showCounter
        maxLength={300}
        value={config.footerText}
        error={errors.footerText}
        onChange={(event) => {
          configure({ footerText: event.target.value });
        }}
      />
    </div>
  );
}

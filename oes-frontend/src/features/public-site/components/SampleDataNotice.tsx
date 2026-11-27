import { Alert } from '@/components/alerts/Alert';

export interface SampleDataNoticeProps {
  /** What is sample, e.g. "exam schedules". */
  subject: string;
}

/**
 * Shown whenever a section is served from the sample configuration (VITE_PUBLIC_SAMPLE_DATA),
 * so preview data can never be mistaken for the official program schedule or rules.
 */
export function SampleDataNotice({ subject }: SampleDataNoticeProps) {
  return (
    <Alert status="info" title="Preview with sample data">
      These {subject} are sample values for demonstration only. They are not the official program
      details.
    </Alert>
  );
}

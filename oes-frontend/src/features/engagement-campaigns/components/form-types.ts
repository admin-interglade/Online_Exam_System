import { type useForm } from '@/hooks/use-form';
import { type CampaignOptions, type CodedOption } from '@/types/engagement';

import { type CampaignValues } from '../campaign-form-model';

export type CampaignFormApi = ReturnType<typeof useForm<CampaignValues>>;

export interface FormSectionProps {
  form: CampaignFormApi;
  options: CampaignOptions;
}

/** The server's list for a choice when it sent one, otherwise our own known codes. */
export function choices(
  served: readonly CodedOption[],
  known: readonly string[],
  labelOf: (code: string) => string,
): { value: string; label: string }[] {
  const items = served.length > 0 ? served : known.map((code) => ({ code, label: labelOf(code) }));
  return items.map((item) => ({ value: item.code, label: item.label }));
}

import { type FunnelStageId } from '@/types/organization-dashboard';

export const STAGE_LABELS: Record<FunnelStageId, string> = {
  REGISTERED: 'Registered',
  PAID: 'Paid',
  APPEARED: 'Appeared',
  QUALIFIED: 'Qualified',
};

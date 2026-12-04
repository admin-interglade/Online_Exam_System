import { TabLinks } from '@/components/common/TabLinks';

import { FEE_CONFIGURATION_PATHS } from '../access';

/** Switches between fee configurations and coupons. */
export function ConfigTabs() {
  return (
    <TabLinks
      aria-label="Fee settings"
      items={[
        { to: FEE_CONFIGURATION_PATHS.fees, label: 'Registration fees', end: true },
        { to: FEE_CONFIGURATION_PATHS.coupons, label: 'Coupons', end: true },
      ]}
    />
  );
}

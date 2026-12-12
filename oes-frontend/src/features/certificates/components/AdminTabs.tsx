import { TabLinks } from '@/components/common/TabLinks';

import { CERTIFICATE_PATHS } from '../paths';

/** Admin → Certificate Management: Issued Certificates and Templates. */
export function AdminTabs() {
  return (
    <TabLinks
      aria-label="Certificate management"
      items={[
        { to: CERTIFICATE_PATHS.issued, label: 'Issued certificates', end: true },
        { to: CERTIFICATE_PATHS.templates, label: 'Templates' },
      ]}
    />
  );
}

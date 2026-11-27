import { Link } from 'react-router';

import { env } from '@/app/configuration/env';
import { ROUTES } from '@/app/routes/paths';
import { PageHeader } from '@/components/common/PageHeader';

/** Placeholder public landing page that demonstrates PublicLayout. */
export function HomePage() {
  return (
    <PageHeader
      title={env.appName}
      description="Public landing page placeholder. Replace with approved content."
      actions={<Link to={ROUTES.LOGIN}>Sign in</Link>}
    />
  );
}

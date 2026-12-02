import { LayoutDashboard } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { type Role, ROLE_LABELS } from '@/constants/roles';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/slices/auth-slice';

import { DASHBOARDS } from '../dashboard-config';

/** A role's dashboard. Its modules arrive with their own tickets; this is the landing page. */
export function RoleDashboardPage({ role }: { role: Role }) {
  const user = useAppSelector(selectCurrentUser);
  const dashboard = DASHBOARDS[role];
  return (
    <>
      <PageHeader
        title={dashboard.title}
        description={user ? `Signed in as ${user.displayName} (${ROLE_LABELS[role]}).` : undefined}
      />
      <Card>
        <EmptyState
          icon={LayoutDashboard}
          title="Nothing here yet"
          description={dashboard.description}
        />
      </Card>
    </>
  );
}

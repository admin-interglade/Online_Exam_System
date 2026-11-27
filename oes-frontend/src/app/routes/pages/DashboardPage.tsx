import { LayoutDashboard } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/slices/auth-slice';

/** Dashboard PLACEHOLDER demonstrating AdminLayout. Role dashboards are out of scope. */
export function DashboardPage() {
  const user = useAppSelector(selectCurrentUser);
  return (
    <>
      <PageHeader
        title="Dashboard"
        description={user ? `Signed in as ${user.displayName}.` : undefined}
      />
      <Card>
        <EmptyState
          icon={LayoutDashboard}
          title="No modules yet"
          description="Feature modules registered in app/routes/feature-registry.ts appear in the sidebar."
        />
      </Card>
    </>
  );
}

import { useNavigate } from 'react-router';
import { ShieldAlert } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Button } from '@/components/buttons/Button';
import { EmptyState } from '@/components/feedback/EmptyState';

import styles from './PlaceholderPage.module.css';

/** 403 page shown when a signed-in user lacks access to a route. */
export function UnauthorizedPage() {
  const navigate = useNavigate();
  return (
    <div className={styles.centered}>
      <EmptyState
        icon={ShieldAlert}
        title="Access denied"
        description="You do not have permission to view this page. Contact your administrator if you think this is a mistake."
        action={<Button onClick={() => void navigate(ROUTES.HOME)}>Go to home page</Button>}
      />
    </div>
  );
}

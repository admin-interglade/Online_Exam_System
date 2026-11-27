import { useNavigate } from 'react-router';
import { FileQuestion } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Button } from '@/components/buttons/Button';
import { EmptyState } from '@/components/feedback/EmptyState';

import styles from './PlaceholderPage.module.css';

/** 404 page. */
export function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <div className={styles.centered}>
      <EmptyState
        icon={FileQuestion}
        title="Page not found"
        description="The page you are looking for does not exist or has moved."
        action={<Button onClick={() => void navigate(ROUTES.HOME)}>Go to home page</Button>}
      />
    </div>
  );
}

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { ROLES } from '@/constants/roles';
import { useAppDispatch } from '@/store/hooks';
import { sessionEstablished } from '@/store/slices/auth-slice';

/**
 * DEVELOPMENT ONLY. Starts a local, in-memory UI session so developers can see the admin
 * shell before the auth contract exists. It makes no API call, grants nothing on the
 * server, and is excluded from production builds by the caller's import.meta.env.DEV check.
 */
export function DevSessionPreview() {
  const dispatch = useAppDispatch();
  return (
    <Alert status="info" title="Development preview">
      <p>Open the admin layout with a local preview user. No request is sent to the backend.</p>
      <Button
        variant="secondary"
        size="sm"
        onClick={() =>
          dispatch(
            sessionEstablished({
              id: 'dev-preview',
              displayName: 'Preview User',
              roles: [ROLES.ORGANIZATION_ADMIN],
              permissions: [],
            }),
          )
        }
      >
        Preview admin layout
      </Button>
    </Alert>
  );
}

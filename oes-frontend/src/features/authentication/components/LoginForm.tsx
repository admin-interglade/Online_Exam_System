import { Link } from 'react-router';

import { FREE_QUIZ_ENTRY, ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Checkbox } from '@/components/inputs/Checkbox';
import { TextInput } from '@/components/inputs/TextInput';
import { useForm } from '@/hooks/use-form';
import { type LoginRequest } from '@/types/auth';

import {
  describeLoginFailure,
  EMPTY_LOGIN_FORM,
  LOGIN_LIMITS,
  LOGIN_VALIDATION,
  type LoginFormValues,
  toLoginRequest,
} from '../login-form-model';

import styles from '../Authentication.module.css';

export interface LoginFormProps {
  /** Resolves once signed in; rejects with an ApiError otherwise. */
  onLogin: (request: LoginRequest) => Promise<unknown>;
}

const FAILURE_TITLES = {
  invalid: 'Sign-in failed',
  locked: 'Account temporarily locked',
  verification: 'Verification required',
  disabled: 'Account unavailable',
  examActive: 'Exam in progress on another device',
  other: 'Sign-in failed',
} as const;

/**
 * Sign-in form (OES-35). It checks input shape only; whether the account exists, is active or
 * is locked is decided by the backend, and its answer is shown in our own words.
 */
export function LoginForm({ onLogin }: LoginFormProps) {
  const form = useForm<LoginFormValues>({
    initialValues: EMPTY_LOGIN_FORM,
    validate: LOGIN_VALIDATION,
    onSubmit: async (values) => {
      await onLogin(toLoginRequest(values));
    },
  });
  const failure = form.submitError === null ? null : describeLoginFailure(form.submitError);
  const rememberMe = form.getFieldProps('rememberMe');

  return (
    <form
      noValidate
      aria-label="Sign in"
      className={styles.form}
      onSubmit={(event) => void form.handleSubmit(event)}
    >
      <TextInput
        label="Email, mobile number or username"
        fieldSize="lg"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="name@example.com"
        maxLength={LOGIN_LIMITS.identifier}
        required
        {...form.getInputProps('identifier')}
      />
      <TextInput
        label="Password"
        type="password"
        fieldSize="lg"
        revealToggle="text"
        autoComplete="current-password"
        maxLength={LOGIN_LIMITS.password}
        required
        labelAddon={
          <Link to={ROUTES.FORGOT_PASSWORD} className={styles.labelLink}>
            Forgot password?
          </Link>
        }
        {...form.getInputProps('password')}
      />
      <div className={styles.options}>
        <Checkbox
          label="Remember me"
          description="Stay signed in on this device. Don't use on shared computers."
          name={rememberMe.name}
          checked={rememberMe.value}
          onChange={(event) => {
            rememberMe.onChange(event.target.checked);
          }}
        />
      </div>

      {failure && (
        <Alert
          status={failure.kind === 'verification' ? 'warning' : 'error'}
          title={FAILURE_TITLES[failure.kind]}
        >
          {failure.message}{' '}
          {failure.kind === 'verification' && (
            <Link to={ROUTES.REGISTER_VERIFY}>Verify your contact details</Link>
          )}
          {(failure.kind === 'locked' || failure.kind === 'disabled') && (
            <Link to={ROUTES.CONTACT}>Contact support</Link>
          )}
        </Alert>
      )}

      <p className={styles.inline}>
        Or <Link to={FREE_QUIZ_ENTRY}>play the free quiz</Link> without signing in
      </p>

      <Button
        type="submit"
        size="lg"
        fullWidth
        className={styles.submit}
        loading={form.isSubmitting}
      >
        {form.isSubmitting ? 'Signing in…' : 'Sign In'}
      </Button>
    </form>
  );
}

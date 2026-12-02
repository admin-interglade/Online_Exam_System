import { useState } from 'react';
import { Link } from 'react-router';
import { LockKeyhole, LogIn, UserRound } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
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
  other: 'Sign-in failed',
} as const;

/**
 * Sign-in form (OES-35). It checks input shape only; whether the account exists, is active or
 * is locked is decided by the backend, and its answer is shown in our own words.
 */
export function LoginForm({ onLogin }: LoginFormProps) {
  const [showPassword, setShowPassword] = useState(false);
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
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        prefix={<UserRound aria-hidden="true" />}
        maxLength={LOGIN_LIMITS.identifier}
        required
        {...form.getInputProps('identifier')}
      />
      <TextInput
        label="Password"
        type={showPassword ? 'text' : 'password'}
        autoComplete="current-password"
        prefix={<LockKeyhole aria-hidden="true" />}
        maxLength={LOGIN_LIMITS.password}
        required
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
        <Checkbox
          label="Show password"
          checked={showPassword}
          onChange={(event) => {
            setShowPassword(event.target.checked);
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

      <Button
        type="submit"
        size="lg"
        fullWidth
        loading={form.isSubmitting}
        leadingIcon={<LogIn aria-hidden="true" />}
      >
        {form.isSubmitting ? 'Signing in…' : 'Sign in'}
      </Button>
      <p className={styles.forgot}>
        {/* No password-reset workflow exists yet; support resets passwords until it does. */}
        <Link to={ROUTES.CONTACT}>Forgot your password?</Link>
      </p>
    </form>
  );
}

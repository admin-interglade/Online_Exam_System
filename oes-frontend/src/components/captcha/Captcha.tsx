import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';

import { Button } from '@/components/buttons/Button';
import { Fieldset } from '@/components/forms/Fieldset';
import { Spinner } from '@/components/loaders/Spinner';

import {
  type CaptchaApi,
  type CaptchaProvider,
  captchaSizeFor,
  type CaptchaWidgetId,
  loadCaptchaApi,
} from './captcha-providers';

import styles from './Captcha.module.css';

export interface CaptchaHandle {
  /** Clears the solved challenge and reports `null`. Tokens are single-use: call after a failed submit. */
  reset: () => void;
}

export interface CaptchaProps {
  provider: CaptchaProvider;
  /** Public site key. The secret key never reaches the browser. */
  siteKey: string;
  /**
   * Receives the token when the challenge is solved, and `null` when it expires, errors or is
   * reset. The token only proves anything once the backend has verified it.
   */
  onTokenChange: (token: string | null) => void;
  /** Form field name, so form-level validation can focus this group. */
  name?: string;
  legend?: string;
  error?: string | undefined;
  required?: boolean;
  theme?: 'light' | 'dark';
  ref?: Ref<CaptchaHandle>;
}

type LoadStatus = 'loading' | 'ready' | 'failed';

/**
 * CAPTCHA challenge from the configured provider, in a labelled group with linked error text.
 * The challenge itself (including its audio and keyboard alternatives) is the provider's.
 */
export function Captcha({
  provider,
  siteKey,
  onTokenChange,
  name,
  legend = 'Security check',
  error,
  required = false,
  theme = 'light',
  ref,
}: CaptchaProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<{ api: CaptchaApi; id: CaptchaWidgetId } | null>(null);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [attempt, setAttempt] = useState(0);

  // Provider callbacks outlive renders, so they always call the latest handler.
  const onTokenChangeRef = useRef(onTokenChange);
  useEffect(() => {
    onTokenChangeRef.current = onTokenChange;
  });

  useImperativeHandle(ref, () => ({
    reset: () => {
      const widget = widgetRef.current;
      if (widget) widget.api.reset(widget.id);
      onTokenChangeRef.current(null);
    },
  }));

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    const emit = (token: string | null) => {
      if (!cancelled) onTokenChangeRef.current(token);
    };

    loadCaptchaApi(provider)
      .then((api) => {
        if (cancelled) return;
        // A fresh slot each time: providers refuse to render twice into the same element.
        const slot = document.createElement('div');
        container.replaceChildren(slot);
        const id = api.render(slot, {
          sitekey: siteKey,
          theme,
          size: captchaSizeFor(provider, container.clientWidth),
          callback: (token: unknown) => {
            emit(typeof token === 'string' && token !== '' ? token : null);
          },
          'expired-callback': () => {
            emit(null);
          },
          'error-callback': () => {
            emit(null);
          },
        });
        widgetRef.current = { api, id };
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('failed');
      });

    return () => {
      cancelled = true;
      const widget = widgetRef.current;
      widgetRef.current = null;
      if (widget) {
        try {
          if (widget.api.remove) widget.api.remove(widget.id);
          else widget.api.reset(widget.id);
        } catch {
          // The provider already discarded the widget; nothing left to clean up.
        }
      }
      container.replaceChildren();
    };
  }, [provider, siteKey, theme, attempt]);

  return (
    <Fieldset
      legend={legend}
      variant="group"
      required={required}
      error={error}
      name={name}
      tabIndex={-1}
      className={styles.group}
    >
      <div ref={containerRef} className={styles.widget} />
      {status === 'loading' && (
        <p className={styles.status} role="status">
          <Spinner size="sm" label={null} />
          Loading the security check…
        </p>
      )}
      {status === 'failed' && (
        <div className={styles.failed} role="alert">
          <p>The security check could not be loaded. Check your connection and try again.</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setStatus('loading');
              setAttempt((count) => count + 1);
            }}
          >
            Reload security check
          </Button>
        </div>
      )}
    </Fieldset>
  );
}

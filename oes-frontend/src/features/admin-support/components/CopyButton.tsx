import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

import { Button } from '@/components/buttons/Button';

const RESET_MS = 2000;

/** Copies an id for a support ticket. The value is never stored or logged by the app. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );

  const copy = () => {
    const done = () => {
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        setCopied(false);
      }, RESET_MS);
    };
    try {
      void navigator.clipboard.writeText(value).then(done, () => {
        // Clipboard refused (insecure page, permission): the id stays visible to select by hand.
      });
    } catch {
      // No clipboard API: same.
    }
  };

  return (
    <Button
      variant="tertiary"
      size="sm"
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      leadingIcon={copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      onClick={copy}
    >
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

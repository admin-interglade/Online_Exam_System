import {
  cloneElement,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';

import { KEYS } from '@/constants/keyboard';
import { TOOLTIP_DELAY_MS } from '@/constants/ui';
import { cn } from '@/utils/class-names';

import styles from './Tooltip.module.css';

export type TooltipPlacement = 'top' | 'bottom' | 'start' | 'end';

interface TriggerProps {
  'aria-describedby'?: string;
}

export interface TooltipProps {
  content: ReactNode;
  /** A single focusable element (button, link, input). It receives aria-describedby. */
  children: ReactElement<TriggerProps>;
  placement?: TooltipPlacement;
  /** Hover delay in ms; focus shows immediately. */
  delayMs?: number;
  disabled?: boolean;
  className?: string;
}

/**
 * Supplementary description shown on hover and keyboard focus, dismissed with Escape.
 * Never put essential information or interactive content in a tooltip.
 */
export function Tooltip({
  content,
  children,
  placement = 'top',
  delayMs = TOOLTIP_DELAY_MS,
  disabled = false,
  className,
}: TooltipProps) {
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);

  const clearTimer = () => {
    window.clearTimeout(timerRef.current);
  };
  const show = (delay: number) => {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      setOpen(true);
    }, delay);
  };
  const hide = () => {
    clearTimer();
    setOpen(false);
  };

  useEffect(() => clearTimer, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === KEYS.ESCAPE) setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (disabled) return children;

  const existing = children.props['aria-describedby'];
  const trigger = cloneElement(children, {
    'aria-describedby': [existing, tooltipId].filter(Boolean).join(' '),
  });

  return (
    <span
      className={cn(styles.wrapper, className)}
      onMouseEnter={() => {
        show(delayMs);
      }}
      onMouseLeave={hide}
      onFocus={() => {
        show(0);
      }}
      onBlur={hide}
    >
      {trigger}
      <span
        id={tooltipId}
        role="tooltip"
        className={cn(styles.tooltip, styles[placement], open && styles.open)}
      >
        {content}
      </span>
    </span>
  );
}

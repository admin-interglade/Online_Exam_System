import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';

import { KEYS } from '@/constants/keyboard';
import { useClickOutside } from '@/hooks/use-click-outside';
import { cn } from '@/utils/class-names';

import { DropdownMenuItem } from './DropdownMenuItem';
import { type DropdownItem, type DropdownTriggerProps } from './types';

import styles from './DropdownMenu.module.css';

export interface DropdownMenuProps {
  items: DropdownItem[];
  /** Render the trigger (usually a Button or IconButton) and spread the given props onto it. */
  renderTrigger: (props: DropdownTriggerProps) => ReactNode;
  /** Accessible name for the menu; defaults to being labelled by the trigger. */
  label?: string;
  align?: 'start' | 'end';
  className?: string;
}

type FocusTarget = 'first' | 'last' | null;

const isFocusable = (item: DropdownItem): boolean => item.type !== 'separator' && !item.disabled;

/**
 * Fixed positioning lets the menu escape overflow containers (e.g. a scrolling table).
 * The gap below the trigger is applied in CSS via margin-top.
 */
function getMenuPosition(trigger: HTMLElement, align: 'start' | 'end'): CSSProperties {
  const rect = trigger.getBoundingClientRect();
  return align === 'end'
    ? { top: rect.bottom, right: document.documentElement.clientWidth - rect.right }
    : { top: rect.bottom, left: rect.left };
}

/** Accessible menu button (WAI-ARIA menu pattern) for actions and checkbox toggles. */
export function DropdownMenu({
  items,
  renderTrigger,
  label,
  align = 'start',
  className,
}: DropdownMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState<CSSProperties>({});
  // Where to move focus once the menu renders; a ref so setting it causes no extra render.
  const pendingFocusRef = useRef<FocusTarget>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const triggerId = useId();
  const menuId = useId();

  const focusableIndexes = useMemo(
    () => items.flatMap((item, index) => (isFocusable(item) ? [index] : [])),
    [items],
  );

  const open = (focus: FocusTarget) => {
    if (triggerRef.current) setPosition(getMenuPosition(triggerRef.current, align));
    pendingFocusRef.current = focus;
    setIsOpen(true);
  };

  const close = (returnFocus: boolean) => {
    setIsOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };

  // Move focus into the menu once it has rendered.
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!isOpen || target === null) return;
    pendingFocusRef.current = null;
    const index = target === 'first' ? focusableIndexes[0] : focusableIndexes.at(-1);
    if (index !== undefined) itemRefs.current[index]?.focus();
  }, [isOpen, focusableIndexes]);

  // A fixed menu would drift from its trigger on scroll/resize, so close instead.
  useEffect(() => {
    if (!isOpen) return undefined;
    const onViewportChange = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      setIsOpen(false);
    };
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);
    return () => {
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [isOpen]);

  const outsideRefs = useMemo(() => [triggerRef, menuRef], []);
  useClickOutside(
    outsideRefs,
    () => {
      setIsOpen(false);
    },
    isOpen,
  );

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === KEYS.ARROW_DOWN || event.key === KEYS.ENTER || event.key === KEYS.SPACE) {
      event.preventDefault();
      open('first');
    } else if (event.key === KEYS.ARROW_UP) {
      event.preventDefault();
      open('last');
    }
  };

  const moveFocus = (step: 1 | -1) => {
    const current = itemRefs.current.findIndex((el) => el === document.activeElement);
    const position = focusableIndexes.indexOf(current);
    const nextPosition = (position + step + focusableIndexes.length) % focusableIndexes.length;
    const next = focusableIndexes[nextPosition];
    if (next !== undefined) itemRefs.current[next]?.focus();
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case KEYS.ARROW_DOWN:
        event.preventDefault();
        moveFocus(1);
        break;
      case KEYS.ARROW_UP:
        event.preventDefault();
        moveFocus(-1);
        break;
      case KEYS.HOME:
        event.preventDefault();
        if (focusableIndexes[0] !== undefined) itemRefs.current[focusableIndexes[0]]?.focus();
        break;
      case KEYS.END: {
        event.preventDefault();
        const last = focusableIndexes.at(-1);
        if (last !== undefined) itemRefs.current[last]?.focus();
        break;
      }
      case KEYS.ESCAPE:
        event.preventDefault();
        event.stopPropagation();
        close(true);
        break;
      case KEYS.TAB:
        close(false);
        break;
      default:
        break;
    }
  };

  return (
    <div className={cn(styles.root, className)}>
      {renderTrigger({
        ref: triggerRef,
        id: triggerId,
        'aria-haspopup': 'menu',
        'aria-expanded': isOpen,
        'aria-controls': isOpen ? menuId : undefined,
        onClick: () => {
          if (isOpen) close(false);
          else open('first');
        },
        onKeyDown: onTriggerKeyDown,
      })}
      {isOpen && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          tabIndex={-1}
          aria-label={label}
          aria-labelledby={label ? undefined : triggerId}
          className={styles.menu}
          style={position}
          onKeyDown={onMenuKeyDown}
        >
          {items.map((item, index) => (
            <DropdownMenuItem
              key={item.id}
              item={item}
              ref={(element) => {
                itemRefs.current[index] = element;
              }}
              onActivate={() => {
                close(true);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

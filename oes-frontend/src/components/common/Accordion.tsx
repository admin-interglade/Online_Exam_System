import { type ReactNode, useId } from 'react';
import { ChevronDown } from 'lucide-react';

import { useControllableState } from '@/hooks/use-controllable-state';
import { useRovingNavigation } from '@/hooks/use-roving-navigation';
import { cn } from '@/utils/class-names';

import styles from './Accordion.module.css';

export interface AccordionItem {
  id: string;
  title: ReactNode;
  content: ReactNode;
  disabled?: boolean;
}

export interface AccordionProps {
  items: AccordionItem[];
  /** Allow more than one panel open at a time. */
  multiple?: boolean;
  /** Controlled list of expanded item ids. */
  expandedIds?: string[];
  defaultExpandedIds?: string[];
  onExpandedChange?: (ids: string[]) => void;
  /** Heading level wrapping each trigger, to fit the page outline. */
  headingLevel?: 2 | 3 | 4 | 5 | 6;
  className?: string;
}

/** WAI-ARIA accordion with Up/Down/Home/End navigation between headers. */
export function Accordion({
  items,
  multiple = false,
  expandedIds,
  defaultExpandedIds = [],
  onExpandedChange,
  headingLevel = 3,
  className,
}: AccordionProps) {
  const baseId = useId();
  const [expanded, setExpanded] = useControllableState(
    expandedIds,
    defaultExpandedIds,
    onExpandedChange,
  );
  const onKeyDown = useRovingNavigation({ orientation: 'vertical', loop: true });
  const Heading = `h${headingLevel}` as const;

  const toggle = (id: string) => {
    const isOpen = expanded.includes(id);
    if (isOpen) setExpanded(expanded.filter((value) => value !== id));
    else setExpanded(multiple ? [...expanded, id] : [id]);
  };

  return (
    // Keydown is delegated from the header buttons; the container itself is not interactive.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className={cn(styles.accordion, className)} onKeyDown={onKeyDown}>
      {items.map((item) => {
        const isOpen = expanded.includes(item.id);
        const triggerId = `${baseId}-${item.id}-trigger`;
        const panelId = `${baseId}-${item.id}-panel`;
        return (
          <div key={item.id} className={styles.item}>
            <Heading className={styles.heading}>
              <button
                type="button"
                id={triggerId}
                className={styles.trigger}
                aria-expanded={isOpen}
                aria-controls={panelId}
                disabled={item.disabled}
                onClick={() => {
                  toggle(item.id);
                }}
                data-roving-item=""
              >
                <span className={styles.title}>{item.title}</span>
                <ChevronDown
                  className={cn(styles.chevron, isOpen && styles.chevronOpen)}
                  aria-hidden="true"
                />
              </button>
            </Heading>
            <div
              id={panelId}
              role="region"
              aria-labelledby={triggerId}
              className={styles.panel}
              hidden={!isOpen}
            >
              {item.content}
            </div>
          </div>
        );
      })}
    </div>
  );
}

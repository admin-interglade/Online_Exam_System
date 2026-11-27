import { type KeyboardEvent, useCallback, useId, useMemo, useRef, useState } from 'react';

import { KEYS } from '@/constants/keyboard';
import { SELECT_SEARCH_THRESHOLD } from '@/constants/ui';
import { useClickOutside } from '@/hooks/use-click-outside';
import { type Option } from '@/types/ui';

interface UseListboxOptions {
  options: readonly Option[];
  isSelected: (value: string) => boolean;
  onSelect: (option: Option) => void;
  /** Forces search on/off; defaults to on when options exceed the threshold. */
  searchable?: boolean;
  /** Single select closes after a pick; multi select stays open. */
  closeOnSelect: boolean;
  disabled?: boolean;
}

/**
 * Shared combobox + listbox behaviour for Select and MultiSelect (ARIA 1.2 pattern):
 * open state, search filtering, active-descendant tracking and keyboard handling.
 */
export function useListbox({
  options,
  isSelected,
  onSelect,
  searchable,
  closeOnSelect,
  disabled = false,
}: UseListboxOptions) {
  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const containerRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);

  const isSearchable = searchable ?? options.length > SELECT_SEARCH_THRESHOLD;

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!isSearchable || term === '') return options;
    return options.filter((option) => option.label.toLowerCase().includes(term));
  }, [options, query, isSearchable]);

  const findEnabled = useCallback(
    (from: number, step: 1 | -1): number => {
      for (let index = from; index >= 0 && index < filtered.length; index += step) {
        if (!filtered[index]?.disabled) return index;
      }
      return -1;
    },
    [filtered],
  );

  const open = useCallback(() => {
    if (disabled) return;
    setIsOpen(true);
    const selectedIndex = filtered.findIndex((option) => isSelected(option.value));
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : findEnabled(0, 1));
  }, [disabled, filtered, isSelected, findEnabled]);

  const close = useCallback(() => {
    setIsOpen(false);
    setQuery('');
    setActiveIndex(-1);
  }, []);

  const clickOutsideRefs = useMemo(() => [containerRef], []);
  useClickOutside(clickOutsideRefs, close, isOpen);

  const select = useCallback(
    (option: Option) => {
      if (option.disabled) return;
      onSelect(option);
      if (closeOnSelect) close();
      else setQuery('');
    },
    [onSelect, closeOnSelect, close],
  );

  const updateQuery = useCallback((next: string) => {
    setQuery(next);
    setIsOpen(true);
    setActiveIndex(0);
  }, []);

  const move = (step: 1 | -1) => {
    const start = activeIndex < 0 ? (step === 1 ? 0 : filtered.length - 1) : activeIndex + step;
    const next = findEnabled(start, step);
    if (next >= 0) setActiveIndex(next);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    const activeOption = filtered[activeIndex];
    switch (event.key) {
      case KEYS.ARROW_DOWN:
      case KEYS.ARROW_UP:
        event.preventDefault();
        if (!isOpen) open();
        else move(event.key === KEYS.ARROW_DOWN ? 1 : -1);
        break;
      case KEYS.HOME:
      case KEYS.END:
        // Editable comboboxes keep Home/End for caret movement.
        if (!isOpen || isSearchable) break;
        event.preventDefault();
        setActiveIndex(
          event.key === KEYS.HOME ? findEnabled(0, 1) : findEnabled(filtered.length - 1, -1),
        );
        break;
      case KEYS.ENTER:
        event.preventDefault();
        if (isOpen && activeOption) select(activeOption);
        else if (!isOpen) open();
        break;
      case KEYS.SPACE:
        if (isSearchable) break;
        event.preventDefault();
        if (isOpen && activeOption) select(activeOption);
        else open();
        break;
      case KEYS.ESCAPE:
        if (isOpen) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
        break;
      case KEYS.TAB:
        if (isOpen) close();
        break;
      default:
        break;
    }
  };

  const activeOption = isOpen ? filtered[activeIndex] : undefined;
  const optionId = (index: number) => `${baseId}-option-${index}`;

  return {
    containerRef,
    listboxId,
    optionId,
    isOpen,
    isSearchable,
    query,
    filtered,
    activeIndex,
    activeDescendant: activeOption ? optionId(activeIndex) : undefined,
    setActiveIndex,
    open,
    close,
    select,
    setQuery: updateQuery,
    handleKeyDown,
  };
}

export type ListboxState = ReturnType<typeof useListbox>;

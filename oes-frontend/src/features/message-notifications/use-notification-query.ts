import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { type MessageNotificationListQuery } from '@/types/messaging';

import { DEFAULT_QUERY, readQuery, recipientProblem, TEXT_FILTERS, writeQuery } from './list-model';

type Texts = Pick<MessageNotificationListQuery, 'q' | 'recipient'>;
const textsOf = (query: MessageNotificationListQuery): Texts => ({
  q: query.q,
  recipient: query.recipient,
});

/**
 * The filters, sort and page of the dashboard and the history, kept in the URL. Free text is
 * typed locally and applied after a pause; a recipient that cannot match is never sent.
 */
export function useNotificationQuery() {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const [texts, setTexts] = useState(() => textsOf(query));
  const debounced = useDebouncedValue(texts);
  const recipientError = recipientProblem(texts.recipient);

  const update = (changes: Partial<MessageNotificationListQuery>, resetPage = true) => {
    setSearchParams(writeQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }), {
      replace: true,
    });
  };
  useEffect(() => {
    const next: Texts = {
      q: debounced.q,
      recipient: recipientProblem(debounced.recipient) ? query.recipient : debounced.recipient,
    };
    if (TEXT_FILTERS.some((key) => next[key] !== query[key])) update(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debounced]);

  const clear = () => {
    setTexts(textsOf(DEFAULT_QUERY));
    setSearchParams(writeQuery({ ...DEFAULT_QUERY, sort: query.sort }), { replace: true });
  };
  const setText = (key: keyof Texts, value: string) => {
    setTexts((current) => ({ ...current, [key]: value }));
  };

  return { query, update, clear, texts, setText, recipientError, search: searchParams.toString() };
}

export type NotificationQueryState = ReturnType<typeof useNotificationQuery>;

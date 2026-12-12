import { Search } from 'lucide-react';

import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import {
  type MessageNotificationListQuery,
  type MessageNotificationOptions,
} from '@/types/messaging';

import { CHANNELS, STATUSES, TEXT_LIMITS } from '../list-model';
import { CHANNEL_LABEL, STATUS_LABEL } from '../notification-labels';
import { type NotificationQueryState } from '../use-notification-query';

import styles from '../MessageNotifications.module.css';

const STATUS_OPTIONS = STATUSES.map((status) => ({ value: status, label: STATUS_LABEL[status] }));
const CHANNEL_OPTIONS = CHANNELS.map((channel) => ({
  value: channel,
  label: CHANNEL_LABEL[channel],
}));

/** Date range, event type, channel, status, provider and recipient; shared by both pages. */
export function NotificationFilters({
  state,
  options,
  showSearch = false,
}: {
  state: NotificationQueryState;
  options: MessageNotificationOptions | undefined;
  /** The free-text search applies to the list only, not to the metrics. */
  showSearch?: boolean;
}) {
  const { query, update, texts, setText, recipientError } = state;
  return (
    <div className={styles.toolbar} role="group" aria-label="Filters">
      {showSearch && (
        <TextInput
          label="Search"
          type="search"
          placeholder="ID, template or provider message ID"
          prefix={<Search aria-hidden="true" />}
          maxLength={TEXT_LIMITS.q}
          value={texts.q}
          onChange={(event) => {
            setText('q', event.target.value);
          }}
        />
      )}
      <DatePicker
        label="Created from"
        value={query.from}
        max={query.to ?? undefined}
        onChange={(value) => {
          update({ from: value });
        }}
      />
      <DatePicker
        label="Created to"
        value={query.to}
        min={query.from ?? undefined}
        onChange={(value) => {
          update({ to: value });
        }}
      />
      <Select
        label="Event type"
        options={(options?.eventTypes ?? []).map((event) => ({
          value: event.code,
          label: event.label,
        }))}
        value={query.eventType}
        placeholder="All event types"
        clearable
        onChange={(value) => {
          update({ eventType: value });
        }}
      />
      <Select
        label="Channel"
        options={CHANNEL_OPTIONS}
        value={query.channel}
        placeholder="All channels"
        clearable
        onChange={(value) => {
          update({ channel: value as MessageNotificationListQuery['channel'] });
        }}
      />
      <Select
        label="Delivery status"
        options={STATUS_OPTIONS}
        value={query.status}
        placeholder="All statuses"
        clearable
        onChange={(value) => {
          update({ status: value as MessageNotificationListQuery['status'] });
        }}
      />
      <Select
        label="Provider"
        options={(options?.providers ?? []).map((provider) => ({
          value: provider,
          label: provider,
        }))}
        value={query.provider}
        placeholder="All providers"
        emptyText="No provider has sent a message yet"
        clearable
        onChange={(value) => {
          update({ provider: value });
        }}
      />
      <TextInput
        label="Recipient phone or user ID"
        type="search"
        placeholder="Digits of the number, or a user ID"
        helperText="Numbers are shown masked; the search still matches the digits you type."
        maxLength={TEXT_LIMITS.recipient}
        value={texts.recipient}
        error={recipientError}
        onChange={(event) => {
          setText('recipient', event.target.value);
        }}
      />
    </div>
  );
}

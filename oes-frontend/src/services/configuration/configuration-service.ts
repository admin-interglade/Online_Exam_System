import { http } from '@/services/api/api-client';
import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import { CONFIGURATION_ENDPOINTS } from '@/services/endpoints';
import {
  type Configuration,
  type ConfigurationSetting,
  type HistoryPage,
  type HistoryQuery,
  type MaintenanceBanner,
  type SettingCategory,
  type SettingChange,
  type SettingValue,
  type UpdateConfigurationResult,
} from '@/types/configuration';

const CATEGORIES: readonly SettingCategory[] = [
  'REGISTRATION',
  'PRACTICE',
  'QUESTIONS',
  'AUTHENTICATION',
  'REATTEMPT',
  'PROCTORING',
  'NOTIFICATIONS',
  'MAINTENANCE',
];

function value(raw: unknown): SettingValue {
  if (typeof raw === 'number' || typeof raw === 'boolean' || typeof raw === 'string') return raw;
  throw new ShapeError();
}
const nullableValue = (raw: unknown) => (raw === null || raw === undefined ? null : value(raw));
const nullableNumber = (raw: unknown) => {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'number') throw new ShapeError();
  return raw;
};

function setting(raw: unknown): ConfigurationSetting {
  const item = record(raw);
  const updatedBy = item.updatedBy === null ? null : record(item.updatedBy);
  return {
    key: text(item.key),
    category: oneOf(item.category, CATEGORIES),
    label: text(item.label),
    description: text(item.description),
    dataType: oneOf(item.dataType, ['NUMBER', 'BOOLEAN', 'ENUM', 'TEXT', 'DATE'] as const),
    // A missing value is an error, never a silent default: the section shows its error state.
    value: value(item.value),
    isDefault: bool(item.isDefault),
    defaultValue: value(item.defaultValue),
    min: nullableNumber(item.min),
    max: nullableNumber(item.max),
    unit: nullableText(item.unit),
    options:
      item.options === null
        ? null
        : list(item.options).map((option) => {
            const entry = record(option);
            return { value: text(entry.value), label: text(entry.label) };
          }),
    maxLength: item.maxLength === null ? null : count(item.maxLength),
    sensitive: bool(item.sensitive),
    restricted: bool(item.restricted),
    editable: bool(item.editable),
    lockedReason: nullableText(item.lockedReason),
    inEffect: bool(item.inEffect),
    effectNote: nullableText(item.effectNote),
    updatedAt: nullableText(item.updatedAt),
    updatedBy: updatedBy
      ? { id: nullableText(updatedBy.id), name: nullableText(updatedBy.name) }
      : null,
  };
}

function configuration(raw: unknown): Configuration {
  const data = record(raw);
  return {
    categories: list(data.categories).map((entry) => {
      const item = record(entry);
      return { category: oneOf(item.category, CATEGORIES), label: text(item.label) };
    }),
    settings: list(data.settings).map(setting),
  };
}

export const CONFIGURATION_QUERY_KEYS = {
  all: ['configuration'] as const,
  settings: () => [...CONFIGURATION_QUERY_KEYS.all, 'settings'] as const,
  histories: () => [...CONFIGURATION_QUERY_KEYS.all, 'history'] as const,
  history: (query: HistoryQuery) => [...CONFIGURATION_QUERY_KEYS.histories(), query] as const,
  banner: () => [...CONFIGURATION_QUERY_KEYS.all, 'banner'] as const,
};

/** Configuration service calls. Every call throws ApiError on failure. */
export const configurationService = {
  async fetchConfiguration(signal?: AbortSignal): Promise<Configuration> {
    return parseEnvelope(
      await http.get<unknown>(CONFIGURATION_ENDPOINTS.settings, { signal }),
      'configuration',
      configuration,
    );
  },

  async updateSettings(
    settings: SettingChange[],
    acknowledgeSensitive: boolean,
  ): Promise<UpdateConfigurationResult> {
    const payload = await http.put<unknown>(CONFIGURATION_ENDPOINTS.settings, {
      settings,
      acknowledgeSensitive,
    });
    return parseEnvelope(payload, 'configuration update', (data) => {
      const raw = record(data);
      return {
        changeSetId: nullableText(raw.changeSetId),
        updatedCount: count(raw.updatedCount),
        updatedAt: nullableText(raw.updatedAt),
        configuration: configuration(raw.configuration),
      };
    });
  },

  async fetchHistory(query: HistoryQuery, signal?: AbortSignal): Promise<HistoryPage> {
    const params: Record<string, string> = {
      page: String(query.page),
      pageSize: String(query.pageSize),
    };
    if (query.key) params.key = query.key;
    if (query.administratorId) params.administratorId = query.administratorId;
    if (query.from) params.from = query.from;
    if (query.to) params.to = query.to;
    if (query.outcome) params.outcome = query.outcome;
    const payload = await http.get<unknown>(CONFIGURATION_ENDPOINTS.history, { signal, params });
    return parseEnvelope(payload, 'configuration history', (data) => {
      const raw = record(data);
      return {
        items: list(raw.items).map((entry) => {
          const item = record(entry);
          const admin = record(item.administrator);
          return {
            id: text(item.id),
            changeSetId: text(item.changeSetId),
            key: text(item.key),
            label: text(item.label),
            previousValue: nullableValue(item.previousValue),
            newValue: nullableValue(item.newValue),
            restricted: bool(item.restricted),
            outcome: oneOf(item.outcome, ['SUCCESS', 'FAILURE'] as const),
            failureReason: nullableText(item.failureReason),
            administrator: { id: nullableText(admin.id), name: nullableText(admin.name) },
            changedAt: text(item.changedAt),
          };
        }),
        page: pageMeta(raw.page),
        administrators: list(raw.administrators).map((entry) => {
          const item = record(entry);
          return { id: text(item.id), name: nullableText(item.name) };
        }),
      };
    });
  },

  async fetchMaintenanceBanner(signal?: AbortSignal): Promise<MaintenanceBanner> {
    const payload = await http.get<unknown>(CONFIGURATION_ENDPOINTS.maintenanceBanner, {
      signal,
      skipAuthHandling: true,
    });
    return parseEnvelope(payload, 'maintenance banner', (data) => {
      const raw = record(data);
      return { enabled: bool(raw.enabled), message: nullableText(raw.message) };
    });
  },
};
